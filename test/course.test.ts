import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { allConcepts, cleanPrereqs, Course, stepProblem, Step, type Module, type Exercise } from '../shared/course.ts';
import { coach, leaks } from '../shared/coach.ts';
import { applyOutline, createTutor } from '../shared/tutor.ts';
import { draw, moduleDeps, place } from '../src/layout.ts';
import { findMath, mendTex, renderTex } from '../src/math.ts';
import { courseGrade, gradeOf, fruitState, levelsOf, merge, nextStep, nextUpgrade, streak } from '../src/progress.ts';

const explain = '';
const concept = (id: string, prereqs: string[] = []) => ({ id, name: id, type: 'concept' as const, summary: '', prereqs, keywords: [] });

test('示例课程都有效，每道题都有解', () => {
  for (const f of readdirSync('examples').filter(f => f.endsWith('.json'))) {
    const course = Course.parse(JSON.parse(readFileSync(`examples/${f}`, 'utf8')));
    for (const c of allConcepts(course)) {
      assert.ok(c.lesson?.length, `${f} / ${c.name} 没有题`);
      for (const s of c.lesson) assert.equal(stepProblem(s), null, `${f} / ${c.name}`);
    }
    assert.deepEqual(cleanPrereqs(course.modules), course.modules, `${f} 的先修关系有环或悬空`);
  }
});

test('识别无解的题', () => {
  const bad: Step[] = [
    { kind: 'choice', prompt: '', options: ['a', 'b'], answer: 2, explain },
    { kind: 'choice', prompt: '', options: ['a', 'a'], answer: 0, explain },
    { kind: 'cloze', prompt: '', text: '___ 和 ___', answers: ['a'], distractors: [], explain },
    { kind: 'cloze', prompt: '', text: '___', answers: ['a'], distractors: ['a'], explain },
    { kind: 'match', prompt: '', pairs: [{ left: 'a', right: 'x' }, { left: 'b', right: 'x' }], explain },
    { kind: 'slider', prompt: '', min: 0, max: 10, step: 1, unit: '', answer: 11, tolerance: 0, explain },
  ];
  for (const s of bad) assert.ok(stepProblem(s), JSON.stringify(s));
});

test('先修关系只能指向更早的知识点', () => {
  const [m] = cleanPrereqs([{ id: 'm', name: '', objective: '', concepts: [concept('a', ['b', 'a']), concept('b', ['a', 'x'])] }]);
  assert.deepEqual(m.concepts.map(c => c.prereqs), [[], ['a']]);
});

const course = (modules: Module[]): Course => ({
  format: 'shixue-course@1', id: 'c', title: '', subtitle: '', topic: '', audience: '', createdAt: '', outlineBy: 'agent', modules, build: { phase: 'empty', message: '' },
});

test('知识图：节点不重叠，每条前置关系都有线且不穿过别的节点，结果可重复', () => {
  const quantum = Course.parse(JSON.parse(readFileSync('examples/quantum-101.json', 'utf8')));
  const mod = (id: string, concepts: Module['concepts']): Module => ({ id, name: '', objective: '', concepts });
  const fork = course([mod('a', [concept('a1'), concept('a2', ['a1'])]), mod('b', [concept('b1', ['a2'])]), mod('c', [concept('c1', ['a1']), concept('c2'), concept('c3', ['c1'])]), mod('d', [concept('d1', ['b1', 'c3', 'a1'])])]);
  const loose = course([0, 1, 2, 3, 4, 5].map(m => mod(`m${m}`, [0, 1, 2, 3].map(k => concept(`${m}-${k}`)))));
  assert.deepEqual(moduleDeps(fork).get('d'), ['b', 'c', 'a']);
  for (const c of [quantum, fork, loose, course([mod('only', [concept('x')])])]) for (const kw of [false, true]) {
    const nodes = place(c, kw);
    assert.deepEqual(place(c, kw), nodes);
    for (const [i, a] of nodes.entries()) for (const b of nodes.slice(i + 1)) {
      assert.ok(a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y, `${a.id} 和 ${b.id} 重叠`);
    }
    const { lines, shapes } = draw(c, nodes);
    assert.equal(lines.length, allConcepts(c).flatMap(k => k.prereqs).length);
    for (const l of lines) {
      const n = l.path.match(/-?\d+/g)!.map(Number);
      for (let t = 0; t <= 1; t += 0.02) {
        const at = (k: number) => (1 - t) ** 3 * n[k] + 3 * (1 - t) ** 2 * t * n[k + 2] + 3 * (1 - t) * t * t * n[k + 4] + t ** 3 * n[k + 6];
        const under = nodes.find(b => b.id !== l.source && b.id !== l.target && at(0) > b.x && at(0) < b.x + b.width && at(1) > b.y && at(1) < b.y + b.height);
        assert.equal(under?.id, undefined, `${l.id} 穿过了 ${under?.id}`);
      }
    }
    assert.ok([...lines, ...shapes].every(l => !/NaN|undefined|Infinity/.test(l.path)));
  }
});

test('评级：按首次答对率，跳过的不计，没学完是暂评', () => {
  assert.deepEqual([100, 80, 60, 40, undefined].map(a => gradeOf(a)), ['S', 'A', 'B', 'C', null]);
  const c = course([{ id: 'm', name: '', objective: '', concepts: [concept('a'), concept('b'), concept('x')] }]);
  const p = (marks: Record<string, { state: 'done' | 'skipped'; accuracy?: number; levels?: number[] }>) => ({ marks: { c: marks }, xp: 0, days: [] });
  assert.equal(courseGrade(p({ a: { state: 'skipped' } }), c), null);
  assert.deepEqual(courseGrade(p({ a: { state: 'done', accuracy: 100 }, b: { state: 'done', accuracy: 60 } }), c), { letter: 'A', accuracy: 80, complete: false });
  assert.equal(courseGrade(p({ a: { state: 'done', accuracy: 100, levels: [100, 100, 100] }, b: { state: 'skipped' }, x: { state: 'skipped' } }), c)!.complete, true);
});

test('改树时，没变的知识点保留题目，变了的重新出题', () => {
  const lesson: Step[] = [{ kind: 'judge', statement: '', answer: true, explain }];
  const c = course([{ id: 'module-1', name: '', objective: '', concepts: [{ ...concept('a'), lesson }, { ...concept('b'), lesson }] }]);
  applyOutline(c, { title: 't', subtitle: '', modules: [{ name: 'm', objective: '', concepts: [concept('a'), { ...concept('b'), summary: '换了讲法' }, concept('c', ['a'])] }] });
  assert.deepEqual(allConcepts(c).map(k => !!k.lesson), [true, false, false]);
  assert.equal(c.build.phase, 'draft');
  applyOutline(c, { title: 't', subtitle: '', modules: [{ name: 'm', objective: '', concepts: [concept('a')] }] });
  assert.equal(c.build.phase, 'ready');
  assert.throws(() => applyOutline(c, { title: '', subtitle: '', modules: [{ name: 'm', objective: '', concepts: [concept('a'), concept('a')] }] }));
});

test('连续天数：今天没学不算断，昨天也没学才算断', () => {
  const now = new Date(2026, 2, 1, 9);
  assert.equal(streak(['2026-2-27', '2026-2-28'], now), 2);
  assert.equal(streak(['2026-2-28', '2026-3-1'], now), 2);
  assert.equal(streak(['2026-2-27'], now), 0);
});

test('云端版和本地版的数据层接口一致', () => {
  type Local = typeof import('../src/api.ts');
  type Cloud = typeof import('../src/cloud.ts');
  const same: Cloud extends Local ? true : false = true; // 不一致时类型检查会失败
  assert.ok(same);
});

test('合并进度时，学会的不会被跳过的盖掉', () => {
  const a = { marks: { c: { x: { state: 'done' as const }, y: { state: 'skipped' as const } } }, xp: 5, days: ['1'] };
  const b = { marks: { c: { x: { state: 'skipped' as const }, y: { state: 'done' as const } }, d: {} }, xp: 9, days: ['1', '2'] };
  for (const m of [merge(a, b), merge(b, a)]) {
    assert.deepEqual([m.marks.c.x.state, m.marks.c.y.state, m.xp, m.days.length], ['done', 'done', 9, 2]);
  }
});

test('助教：没提交前说漏答案会重写，还漏就不给看；提交后可以讲', async () => {
  const L = (s: object) => Step.parse({ explain: '', ...s }) as Exercise;
  const choice = L({ kind: 'choice', prompt: '取列表第一项用什么？', options: ['xs[0]', 'xs[1]', 'xs.first', 'xs(0)'], answer: 0 });
  const judge = L({ kind: 'judge', statement: '测量不会改变状态', answer: false });
  const cloze = L({ kind: 'cloze', prompt: '', text: '两个比特会 ___', answers: ['纠缠'], distractors: ['旋转', '消失'] });
  const slider = L({ kind: 'slider', prompt: '概率是多少？', min: 0, max: 100, step: 1, unit: '%', answer: 50, tolerance: 2 });
  const order = L({ kind: 'order', prompt: '', items: ['先加热', '再搅拌', '最后冷却'] });
  const match = L({ kind: 'match', prompt: '', pairs: [{ left: '猫', right: '喵' }, { left: '狗', right: '汪' }, { left: '牛', right: '哞' }] });
  for (const [s, bad, ok] of [
    [choice, '应该写 `xs[0]`', '列表下标从几开始数？'], [judge, '这句话是错的', '这句话对不对，先想想测量之后还剩什么'],
    [cloze, '填「纠缠」', '想想测一个会影响另一个'], [slider, '所以是 50%', '两种结果一样多，各占多少？150 次里呢？'],
    [order, '先加热，再搅拌，最后冷却', '最后冷却之前要做什么？'], [match, '猫对应喵', '先从狗想起'],
  ] as const) {
    assert.equal(leaks(s, bad), true, bad);
    assert.equal(leaks(s, ok), false, ok);
  }
  assert.equal(leaks(cloze, '纠缠是指…', '什么是纠缠？'), false);

  const c = course([{ id: 'm', name: '', objective: '', concepts: [{ ...concept('a'), lesson: [choice] }] }]);
  const run = async (state: 'open' | 'right', ...replies: string[]) => {
    let n = 0;
    const text = await coach(async () => ({ reply: replies[n++] }) as never, c, { concept: 'a', level: 1, step: 0, state, chat: [{ role: 'user', text: '答案是什么' }] });
    return [text, n];
  };
  assert.deepEqual(await run('open', '想想下标从几开始'), ['想想下标从几开始', 1]);
  assert.deepEqual(await run('open', '是 xs[0]', '从零数起'), ['从零数起', 2]);
  const [blocked] = await run('open', '是 xs[0]', '就是 **xs[0]**');
  assert.ok(!String(blocked).includes('xs[0]'));
  assert.deepEqual(await run('right', '因为 xs[0] 是第一项'), ['因为 xs[0] 是第一项', 1]);
});

test('公式：旧课程里直接写的式子能认出来并排好，普通文字不动', () => {
  const tex = (t: string) => findMath(t).filter(p => p.tex).map(p => p.tex!.replace(/\s+/g, ''));
  assert.deepEqual(tex('某量子比特状态为 (1/√2)|0⟩ + (1/√2)|1⟩。测量它，得到 0 的概率是多少？'), [String.raw`\frac{1}{\sqrt{2}}|0\rangle+\frac{1}{\sqrt{2}}|1\rangle`]);
  assert.deepEqual(tex('得到 (|00⟩ + |11⟩)/√2。'), [String.raw`\frac{|00\rangle+|11\rangle}{\sqrt{2}}`]);
  assert.deepEqual(tex('因为 (−1/√2)² 仍是 1/2'), [String.raw`(-\frac{1}{\sqrt{2}})²`]);
  assert.deepEqual(tex('(1/√2 − 1/√2)/√2 = 0'), [String.raw`\frac{\frac{1}{\sqrt{2}}-\frac{1}{\sqrt{2}}}{\sqrt{2}}=0`]);
  assert.deepEqual(tex('（s = 1/√2，顺序 00、01）'), [String.raw`s=\frac{1}{\sqrt{2}}`]);
  assert.deepEqual(tex('学 Python (3.12) 要 1/2 天，A-B 测试'), []);
  for (const f of readdirSync('examples').filter(f => f.endsWith('.json'))) {
    const strings: string[] = [];
    JSON.parse(readFileSync(`examples/${f}`, 'utf8'), (_, v) => { if (typeof v === 'string') strings.push(v); return v; });
    for (const s of strings) {
      assert.equal(findMath(s).map(p => p.text).join(''), s);
      for (const p of findMath(s)) if (p.tex) assert.ok(renderTex(p.tex), `${p.text} → ${p.tex}`);
    }
  }
  assert.equal(renderTex('5 和 6'), null);
  assert.equal(renderTex(String.raw`\frac{1`), null);
  assert.deepEqual(mendTex({ a: ['$\frac{1}{2} \times \neq$'.replace('\\f', '\f').replace('\\t', '\t').replace('\\n', '\n')] }), { a: [String.raw`$\frac{1}{2} \times \neq$`] });
});

test('等级：旧进度算第 1 级，两台设备逐级取最好，先升等级低的', () => {
  assert.deepEqual(levelsOf({ state: 'done', accuracy: 80 }), [80]);
  assert.deepEqual(levelsOf({ state: 'skipped' }), []);
  const p = (x: object) => ({ marks: { c: x }, xp: 0, days: [] }) as Parameters<typeof merge>[0];
  const both = merge(p({ a: { state: 'done', accuracy: 90 } }), p({ a: { state: 'done', levels: [70, 60], accuracy: 65 } }));
  assert.deepEqual(both.marks.c.a, { state: 'done', levels: [90, 60], accuracy: 75 });
  const c = course([{ id: 'm', name: '', objective: '', concepts: [concept('a'), concept('b'), concept('x')] }]);
  assert.equal(nextUpgrade(p({ a: { state: 'done', levels: [1, 1] }, b: { state: 'done', accuracy: 50 }, x: { state: 'skipped' } }), c)?.id, 'b');
  assert.equal(nextUpgrade(p({ a: { state: 'done', levels: [1, 1, 1] } }), c), undefined);
});

test('等级：高等级点开才出题，只出一次并存下，知识点改了重出，没有讲解卡', async () => {
  const q = (n: number) => ({ kind: 'judge', statement: `第 ${n} 句`, answer: true, explain }) as const;
  const c = course([{ id: 'm', name: '', objective: '', concepts: [{ ...concept('a'), lesson: [q(0)] }] }]);
  let made = 0;
  let saved: never | null = null;
  const t = createTutor({
    generate: async () => { made++; return { steps: [{ kind: 'card', title: '', body: '讲' }, q(1), q(2), q(3)] } as never; },
    loadLevels: async () => saved, saveLevels: async (_a: string, _b: string, v: unknown) => { saved = v as never; }, concurrency: 1,
  } as unknown as Parameters<typeof createTutor>[0]);
  assert.equal((await t.level(c, 'a', 1)).length, 1);
  const [x, y] = await Promise.all([t.level(c, 'a', 2), t.level(c, 'a', 2)]);
  assert.deepEqual([made, x.length, x === y], [1, 3, true]);
  await t.level(c, 'a', 2);
  assert.equal(made, 1);
  c.modules[0].concepts[0].summary = '改了';
  await t.level(c, 'a', 2);
  assert.equal(made, 2);
});

test('出题：点开还在排队的关会插队，只出一次，并且存进课程', async () => {
  const q = (n: number) => ({ kind: 'judge', statement: `第 ${n} 句`, answer: true, explain }) as const;
  const ids = ['a', 'b', 'x', 'y'];
  let stored = course([{ id: 'm', name: '', objective: '', concepts: ids.map(id => concept(id)) }]);
  const started: string[] = [];
  const open = new Map<string, () => void>();
  let fail = '';
  const t = createTutor({
    generate: ({ prompt }: { prompt: string }) => {
      const id = /本节知识点：(\w+)/.exec(prompt)![1];
      started.push(id);
      return new Promise((ok, no) => open.set(id, () => (fail === id ? no(new Error('坏了')) : ok({ steps: [q(1), q(2), q(3)] }))));
    },
    load: async () => structuredClone(stored), save: async (c: typeof stored) => { stored = structuredClone(c); }, concurrency: 1,
  } as unknown as Parameters<typeof createTutor>[0]);
  const tick = () => new Promise(r => setTimeout(r, 5));
  const has = () => allConcepts(stored).filter(c => c.lesson).map(c => c.id).join('');

  // 没在批量出题：只出这一关，存进课程
  const alone = t.level(structuredClone(stored), 'b', 1);
  await tick(); open.get('b')!(); await alone;
  assert.equal(has(), 'b');

  await t.startBuild(structuredClone(stored)); await tick();
  assert.deepEqual(started, ['b', 'a']);
  const [p, same] = [t.level(stored, 'y', 1), t.level(stored, 'y', 1)];
  await tick();
  assert.deepEqual(started, ['b', 'a', 'y'], 'y 越过 x 先出，且只出一次');
  open.get('a')!(); await tick();
  open.get('x')!(); await tick();
  assert.equal(stored.build.phase, 'lessons', '插队的还没好，不能算完成');
  open.get('y')!();
  assert.equal((await p).length, (await same).length);
  await tick();
  assert.deepEqual([has(), stored.build.phase, started.length], ['abxy', 'ready', 4]);

  // 出错后，点开那一关能单独补上
  delete allConcepts(stored)[2].lesson; fail = 'x';
  await t.startBuild(structuredClone(stored)); await tick(); open.get('x')!(); await tick();
  assert.equal(stored.build.phase, 'error');
  fail = '';
  const again = t.level(structuredClone(stored), 'x', 1); await tick(); open.get('x')!(); await again;
  assert.deepEqual([has(), stored.build.phase], ['abxy', 'ready']);
});

test('通关：三级全过才解锁下一关，跳过只放行，做过的成绩不丢', () => {
  const c = course([{ id: 'm', name: '', objective: '', concepts: ['a', 'b', 'x'].map(id => concept(id)) }]);
  const all = allConcepts(c);
  const p = (x: object) => ({ marks: { c: x }, xp: 0, days: [] }) as Parameters<typeof merge>[0];
  const look = (x: object) => all.map(k => fruitState(p(x), c, k)).join();
  const step = (x: object, from?: number) => { const s = nextStep(p(x), c, from === undefined ? undefined : all[from]); return s && `${s.concept.id}${s.level}`; };
  const lv = (...levels: number[]) => ({ state: 'done', levels, accuracy: 90 });
  assert.equal(look({}), 'open,far,far');
  assert.equal(look({ a: lv(90, 90) }), 'open,far,far');
  assert.equal(step({ a: lv(90) }, 0), 'a2');
  assert.equal(look({ a: lv(9, 9, 9) }), 'done,open,far');
  assert.equal(step({ a: lv(9, 9, 9) }, 0), 'b1');
  assert.equal(look({ a: { ...lv(90), pass: true } }), 'skipped,open,far');
  assert.equal(step({ a: { ...lv(90), pass: true } }, 0), 'a2', '回来补跳过的关，接着升级');
  assert.equal(step({ a: lv(90), b: lv(90) }, 1), 'a2', '旧进度：前面没通关，先回到前面');
  assert.equal(step({ a: lv(9, 9, 9), b: lv(9, 9, 9), x: lv(9, 9, 9) }, 2), null);
  const both = merge(p({ a: { state: 'skipped' } }), p({ a: lv(70) }));
  assert.deepEqual([both.marks.c.a.pass, both.marks.c.a.levels], [true, [70]]);
});
