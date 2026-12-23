import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { loadPyodide } from 'pyodide';
import { allConcepts, codeBefore, Course, type Step } from '../shared/course.ts';
import { importedPlugins, mergePicks, pending } from '../shared/plugins.ts';
import { looksLikeStart, paint, stepsTo } from '../src/python/paint.ts';
import { isPython } from '../src/python/detect.ts';

const py = await loadPyodide();
py.runPython(readFileSync('src/python/steps.py', 'utf8'));
type Out = { printed: string; values: [string, string][]; error?: string; missing?: string };
function runAll(code: string, before: string[] = []) {
  const session = py.globals.get('Session')(code, py.toPy(before));
  const units: [number, number][] = session.lines().toJs();
  return { units, out: units.map((_, n): Out => session.step(n).toJs({ dict_converter: Object.fromEntries })) };
}

test('逐行运行：赋值显示变量，表达式显示结果，多行语句算一步', () => {
  const { units, out } = runAll('state = [0.6, 0.8]\nprobs = [a**2 for a in state]\n# 约为 [0.36, 0.64]');
  assert.deepEqual(units, [[1, 1], [2, 2]]);
  assert.deepEqual(out.map(o => o.values), [[['state', '[0.6, 0.8]']], [['probs', '[0.36, 0.6400000000000001]']]]);
  assert.deepEqual(runAll('M = [[0, 1],\n     [1, 0]]\n\n@staticmethod\ndef f():\n  y = 1\nM[0][1]; x = 2').units, [[1, 2], [4, 6], [7, 7]]);
  assert.deepEqual(runAll('x = 1; x + 1').out[0].values, [['x', '1'], ['', '2']]);
  assert.deepEqual(runAll('t = 0\nfor i in range(3):\n  t += i\n  print(i)').out[1], { printed: '0\n1\n2\n', values: [['t', '3']], error: undefined, missing: undefined });
});

test('逐行运行：能用前面代码的变量，出错不影响下一步，缺模块说得清', () => {
  assert.deepEqual(runAll('f(2)', ['boom', 'def f(x):\n  return x * 2', '语法 错误']).out[0].values, [['', '4']]);
  const { out } = runAll('a\nraise SystemExit(1)\nb = 1');
  assert.match(out[0].error!, /^NameError: name 'a'/);
  assert.match(out[1].error!, /^SystemExit/);
  assert.deepEqual(out[2].values, [['b', '1']]);
  assert.equal(runAll('import qiskit').out[0].missing, 'qiskit');
  assert.equal(runAll('QuantumCircuit(1)', ['from qiskit import QuantumCircuit']).out[0].missing, 'qiskit');
  // 前面有死循环也不卡住，它前后定义的变量都还能用
  assert.deepEqual(runAll('a + b', ['a = 1', 'while True:\n  try:\n    pass\n  except Exception:\n    pass\nb = 2']).out[0].values, [['', '3']]);
  assert.ok(runAll('"x" * 10**6').out[0].values[0][1].length < 5000);
});

test('认 Python：旧课程没写语言也认得出，别的语言不给运行', () => {
  for (const f of readdirSync('examples').filter(f => f.endsWith('.json'))) {
    for (const c of allConcepts(Course.parse(JSON.parse(readFileSync(`examples/${f}`, 'utf8'))))) {
      for (const s of c.lesson!) if ('code' in s && s.code) assert.ok(isPython(s.code), s.code);
    }
  }
  for (const code of ['const a = 1', 'let x = [1];\nx.map(a => a)', 'npm install', 'SELECT * FROM t', 'int main() {\n  return 0;\n}', 'name: ci\non: push', '<p>hi</p>', 'x := 1', 'docker run -p 80:80 nginx', 'console.log(1);']) assert.ok(!isPython(code), code);
  assert.ok(!isPython('x = 1', 'ruby') && isPython('x', 'Python'));
});

test('前面的代码：只取同一节里排在前面的', () => {
  const card = (code?: string): Step => ({ kind: 'card', title: '', body: '', code });
  const steps = [card('a'), card(), card('b'), card('c')];
  assert.deepEqual(codeBefore(steps, steps[2]), ['a']);
  assert.deepEqual(codeBefore(steps, card('x')), []);
});

test('插件：没装的库不下载，标准库不受限', () => {
  const needs = (code: string, modules: string[]) => py.globals.get('imports')(code, py.toPy(modules)).toJs();
  assert.deepEqual(needs('import numpy as np\nimport math\nimport pandas', []), ['math']);
  assert.deepEqual(needs('import numpy as np\nimport math\nimport pandas', ['numpy']).sort(), ['math', 'numpy']);
  const ids = (code: string) => importedPlugins([code]).map(p => p.id);
  for (const code of ['import numpy', 'import numpy as np', 'import math, numpy as np', 'from numpy.linalg import norm', 'x = 1\n  from numpy import array']) assert.deepEqual(ids(code), ['numpy'], code);
  for (const code of ['import numpy_financial', '# import numpy', 'numpy = 1', 'import math  # numpy']) assert.deepEqual(ids(code), [], code);
});

test('插件：只问没问过的，列表外的不要；后来装了就直接用', () => {
  assert.deepEqual(mergePicks(undefined, ['numpy', 'evil', 'numpy']), [{ id: 'numpy' }]);
  assert.deepEqual(mergePicks([{ id: 'numpy', use: false }], ['numpy']), [{ id: 'numpy', use: false }]);
  assert.deepEqual(mergePicks([{ id: 'numpy' }], []), []);
  const at = (use: boolean | undefined, installed: string[]) => { const p = pending([{ id: 'numpy', use }], installed); return [p.turnOn.length, p.ask.length]; };
  assert.deepEqual([at(undefined, []), at(undefined, ['numpy']), at(false, []), at(false, ['numpy']), at(true, [])], [[0, 1], [1, 0], [0, 0], [1, 0], [0, 0]]);
  assert.deepEqual(pending(undefined, ['numpy']), { turnOn: [], ask: [] });
});

test('高亮：不改动代码内容，跨行字符串逐行上色；运行到某一行要跑几步', () => {
  const tricky = 'def f(x):\n  """说明 # 不是注释\n  第二行"""\n  return f"{x}" + \'a\\\'b\'  # 注释 "x"\n\nks = [1.5e3, 0xFF, x1]\nprint(f(2))\ns = "没写完';
  for (const code of [tricky, '', '\n', 'a\n\nb', '变量 = 1']) assert.equal(paint(code).map(l => l.map(([t]) => t).join('')).join('\n'), code);
  const inks = paint(tricky).map(l => l.filter(([, ink]) => ink).map(([t, ink]) => `${ink}:${t}`));
  assert.deepEqual(inks[0], ['key:def', 'fn:f']);
  assert.deepEqual(inks[2], ['str:  第二行"""']);
  assert.deepEqual(inks[3].slice(1), ['str:f"{x}"', "str:'a\\'b'", 'com:# 注释 "x"']);
  assert.deepEqual(inks[5], ['num:1.5e3', 'num:0xFF']);
  assert.deepEqual(['x = 1', '  y', '# c', ')', 'else:', 'elsewhere = 1', '@d', ''].map(looksLikeStart), [true, false, false, false, false, true, true, false]);
  const units: [number, number][] = [[1, 1], [3, 5], [6, 6]];
  assert.deepEqual([1, 2, 3, 4, 6, 9].map(l => stepsTo(units, l)), [1, 1, 2, 2, 3, 3]);
});
