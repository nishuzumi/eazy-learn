import { retry } from '../src/retry.ts';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { levelName, finished, masterOf, splitBlanks, allConcepts, cleanPrereqs, Course, outlineOf, promptOf, stepProblem, Step, type Module, type Exercise } from '../shared/course.ts';
import { coach, leaks, toMessages } from '../shared/coach.ts';
import type { Message } from '../shared/course.ts';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { applyOutline, createTutor as makeTutor, importCopy, importNote } from '../shared/tutor.ts';
import { figureFlaws, figureProblem, parseFigure } from '../shared/figure.ts';
import { agrees, CHECK, createCrew, DRAW, MEND, PROOF, puzzle, REDRAW } from '../shared/crew.ts';
import { draw, moduleDeps, place } from '../src/layout.ts';
import { hasBadMath, hasBlankInMath, mendTex, normalizeRich, renderTex, tokenizeRich } from '../src/math.ts';
import { againOf, connect, courseGrade, daysLeft, due, finish, gradeOf, fruitState, levelsOf, merge, nextStep, nextUpgrade, passExam, practiced, retakeOf, reviewed, streak } from '../src/progress.ts';

const explain = '';
const concept = (id: string, prereqs: string[] = []) => ({ id, name: id, type: 'concept' as const, summary: '', prereqs, keywords: [] });

/** 这次调用是哪个角色。 */
const roleOf = (instructions: string) => Object.entries({ 画图: DRAW, 重画: REDRAW, 核对: CHECK, 审题: PROOF, 改题: MEND }).find(([, rule]) => instructions.startsWith(rule))?.[0] ?? '出题';
/** 只模拟出题的那个模型；画图和审校都说没有意见。 */
const author = (generate: any) => async (o: any) => {
  const role = roleOf(o.instructions);
  return role === '出题' ? generate(o) : role === '审题' ? { answers: [], cards: [] } : role === '改题' ? { steps: [] } : { figures: [] };
};
const createTutor: typeof makeTutor = host => makeTutor({ ...host, generate: author(host.generate) });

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
    { kind: 'slider', prompt: '', min: 0, max: 10, step: 2, unit: '', answer: 5, tolerance: 0.5, explain },
    { kind: 'slider', prompt: '', min: 0, max: 10, step: 3, unit: '', answer: 10, tolerance: 0.5, explain },
    { kind: 'slider', prompt: '', min: 0, max: 10, step: 20, unit: '', answer: 0, tolerance: 0, explain },
    { kind: 'slider', prompt: '', min: 0, max: 10, step: Number.NaN, unit: '', answer: 5, tolerance: 1, explain },
  ];
  for (const s of bad) assert.ok(stepProblem(s), JSON.stringify(s));
  const goodSliders: Step[] = [
    { kind: 'slider', prompt: '', min: 0, max: 10, step: 2, unit: '', answer: 5, tolerance: 1, explain },
    { kind: 'slider', prompt: '', min: 0, max: 0.3, step: 0.1, unit: '', answer: 0.3, tolerance: 0, explain },
    { kind: 'slider', prompt: '', min: 0, max: 10, step: 3, unit: '', answer: 9, tolerance: 0, explain },
  ];
  for (const s of goodSliders) assert.equal(stepProblem(s), null, JSON.stringify(s));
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
    [judge, 'The statement is **false**.', 'Is it false? Look again.'], [judge, 'It’s false.', 'Decide whether it’s false.'], [judge, 'The answer is: False', 'What would make it false?'], [judge, 'So you should pick False.', 'Pick True or False.'],
    [judge, 'Yes, the statement is actually false.', 'Think about whether this statement is true after a measurement.'], [match, 'Easy. 猫 goes with 喵. Next one?', 'Start with 猫. Then compare 喵 and 汪.'],
    [order, '先加热，再搅拌，最后冷却', '最后冷却之前要做什么？'], [match, '猫对应喵', '先从狗想起'],
  ] as const) {
    assert.equal(leaks(s, bad), true, bad);
    assert.equal(leaks(s, ok), false, ok);
  }
  assert.equal(leaks(cloze, '纠缠是指…', '什么是纠缠？'), false);
  const ion = { ...cloze, text: 'An atom that loses an electron is an ___.', answers: ['ion'] } as typeof cloze;
  assert.deepEqual(['Think about the question.', 'It becomes an **ion**.', '它叫ion。'].map(r => leaks(ion, r)), [false, true, true], '英文按整个词找');

  const c = course([{ id: 'm', name: '', objective: '', concepts: [{ ...concept('a'), lesson: [choice] }] }]);
  const run = async (state: 'open' | 'right', ...replies: string[]) => {
    let n = 0;
    const { reply: text } = await coach(async () => ({ reply: replies[n++] }) as never, c, { concept: 'a', level: 1, step: 0, state, chat: [{ role: 'user', text: '答案是什么' }] });
    return [text, n];
  };
  assert.deepEqual(await run('open', '想想下标从几开始'), ['想想下标从几开始', 1]);
  assert.deepEqual(await run('open', '是 xs[0]', '从零数起'), ['从零数起', 2]);
  const [blocked] = await run('open', '是 xs[0]', '就是 **xs[0]**');
  assert.ok(!String(blocked).includes('xs[0]'));
  assert.deepEqual(await run('right', '因为 xs[0] 是第一项'), ['因为 xs[0] 是第一项', 1]);
});

test('助教：觉得太难时给出难点；难点说漏答案就只写知识点，做铺垫题时不再给', async () => {
  const main: Exercise = { kind: 'choice', prompt: '取第一个元素', options: ['xs[0]', 'xs[1]'], answer: 0, explain: '' };
  const lead: Exercise = { kind: 'judge', statement: '下标从零数起', answer: true, explain: '' };
  const c = course([{ id: 'm', name: '', objective: '', concepts: [{ ...concept('a'), name: '列表', lesson: [main] }] }]);
  const run = (hard: string | undefined, more = {}) => {
    let prompt = '';
    return coach(async (o: any) => { prompt = o.prompt; return { reply: '先看下标', hard } as never; }, c, { concept: 'a', level: 1, step: 0, state: 'open', chat: [{ role: 'user', text: '太难了' }], ...more }).then(r => ({ ...r, prompt }));
  };
  assert.equal((await run('不熟悉下标')).hard, '不熟悉下标');
  assert.equal((await run('不知道是 xs[0]')).hard, '列表');
  assert.ok(!('hard' in (await run(' '))) && !('hard' in (await run(undefined))));
  const onLead = await run('不熟悉下标', { lead });
  assert.equal((await coach(async () => ({ reply: '好', remake: ' 面向美术生 ' }) as never, c, { concept: 'a', level: 1, step: 0, state: 'open', chat: [{ role: 'user', text: '我不会编程' }] })).remake, '面向美术生');
  assert.ok(!('hard' in onLead) && onLead.prompt.includes('下标从零数起') && !onLead.prompt.includes('取第一个元素'));
});

test('助教：上下文带入当前整章完整内容（含前面卡片的配图、代码与同章前置知识点），不带其他章和本节未做题', async () => {
  const q: Course = Course.parse(JSON.parse(readFileSync('examples/quantum-101.json', 'utf8')));
  let prompt = '';
  await coach(async (o: any) => { prompt = o.prompt; return { reply: '看图' } as never; }, q, {
    concept: 'hgate',
    level: 1,
    step: 3,
    state: 'open',
    chat: [{ role: 'user', text: '和前面那个图有什么直观联系？' }],
  });
  // 包含本章名、同章前面知识点的配图 SVG，以及当前知识点前面卡片的配图 SVG、代码与比方
  assert.ok(prompt.includes('本章：单量子比特'));
  assert.ok(prompt.includes('X 门让横纵坐标互换，沿对角线翻过去'));
  assert.ok(prompt.includes('H 门把 |0⟩ 转到 45°，测得 0 和 1 各一半'));
  assert.ok(prompt.includes('ket0 = [1, 0]'));
  assert.ok(prompt.includes('像把一个布尔值送进抛硬币函数'));
  // 不包含其他章内容，也不包含本节尚未做到的后面题目
  assert.ok(!prompt.includes('0.6i 的概率是长度的平方'));
  assert.ok(!prompt.includes('从 $|0\\rangle$ 出发做两次 H 再测量'));
});

test('助教：按需直接画图，校验格式、防泄题并支持重画与历史回看', async () => {
  const main: Exercise = { kind: 'choice', prompt: '取第一个元素', options: ['xs[0]', 'xs[1]'], answer: 0, explain: '从零开始' };
  const c = course([{ id: 'm', name: '列表', objective: '掌握下标', concepts: [{ ...concept('a'), name: '索引', lesson: [{ kind: 'card', title: '下标', body: '从 0 开始' }, main] }] }]);
  const goodSvg = `<svg viewBox='0 0 320 160'><title>从 0 开始编号</title><rect x='40' y='40' width='80' height='60' rx='12' fill='blue'/><text x='80' y='76' font-size='16' text-anchor='middle' fill='on'>0</text></svg>`;
  const badSvg = `<svg viewBox='0 0 320 160'><rect x='0' y='0' width='10' height='10'/></svg>`;
  const leakSvg = `<svg viewBox='0 0 320 160'><title>答案是 xs[0]</title><rect x='40' y='40' width='80' height='60' rx='12' fill='blue'/></svg>`;

  // 1) 首画非法时重画一次并成功返回，toMessages 保留 figure
  const calls: any[] = [];
  const draws = [badSvg, goodSvg];
  const res = await coach(async (o: any) => {
    calls.push(o);
    if (o.role === 'draw') return { svg: draws.shift() } as never;
    return { reply: '看示意图理解下标位置。', draw: '画一排方格标出 0、1、2 编号' } as never;
  }, c, { concept: 'a', level: 1, step: 0, state: 'open', visit: 'v1', chat: [{ role: 'user', text: '能画个图吗' }] });
  assert.equal(res.figure, goodSvg);
  assert.deepEqual(calls.map(x => x.role), [undefined, 'draw', 'draw']);
  const saved = toMessages(c, { concept: 'a', level: 1, step: 0, state: 'open', visit: 'v1', chat: [{ role: 'user', text: '能画个图吗' }] }, res.reply, undefined, res.figure);
  assert.equal(saved[1].figure, goodSvg);

  // 2) 下一轮对话能看到上一轮自己画的图
  let nextPrompt = '';
  await coach(async (o: any) => { nextPrompt = o.prompt; return { reply: '蓝格表示第 0 位' } as never; }, c, {
    concept: 'a', level: 1, step: 0, state: 'open',
    chat: [{ role: 'user', text: '能画个图吗' }, { role: 'agent', text: res.reply, figure: goodSvg }, { role: 'user', text: '蓝格是什么' }],
  });
  assert.ok(nextPrompt.includes('[配图（SVG）：') && nextPrompt.includes('从 0 开始编号'));

  // 3) 未提交答案时：draw 自身泄题则不画；画出的 SVG 泄题则重画，仍泄题则丢弃配图但保留文字回复
  let drawCalled = 0;
  const leakedPlan = await coach(async (o: any) => {
    if (o.role === 'draw') { drawCalled++; return { svg: goodSvg } as never; }
    return { reply: '想想下标从几开始', draw: '标出 xs[0] 是第一项' } as never;
  }, c, { concept: 'a', level: 1, step: 1, state: 'open', chat: [{ role: 'user', text: '画图讲讲' }] });
  assert.equal(drawCalled, 0);
  assert.equal(leakedPlan.figure, undefined);

  const leakedTwice = await coach(async (o: any) => {
    if (o.role === 'draw') return { svg: leakSvg } as never;
    return { reply: '想想下标从几开始', draw: '画一个通用编号示意图' } as never;
  }, c, { concept: 'a', level: 1, step: 1, state: 'open', chat: [{ role: 'user', text: '画图讲讲' }] });
  assert.equal(leakedTwice.reply, '想想下标从几开始');
  assert.equal(leakedTwice.figure, undefined);

  // 4) 画图出错时不拦着回复
  const drawFailed = await coach(async (o: any) => {
    if (o.role === 'draw') throw new Error('boom');
    return { reply: '先把规则记住', draw: '画一个方格' } as never;
  }, c, { concept: 'a', level: 1, step: 0, state: 'open', chat: [{ role: 'user', text: '画图' }] });
  assert.equal(drawFailed.reply, '先把规则记住');
  assert.equal(drawFailed.figure, undefined);
});

test('铺垫题：只收有效的题，带出原题答案的不要，重出还不行就报错，不存盘', async () => {
  const q = (statement: string): Exercise => ({ kind: 'judge', statement, answer: true, explain: '' });
  const main: Exercise = { kind: 'choice', prompt: '取第一个元素', options: ['xs[0]', 'xs[1]'], answer: 0, explain: '' };
  const c = course([{ id: 'm', name: '', objective: '', concepts: [{ ...concept('a'), lesson: [{ kind: 'card', title: '列表', body: '有顺序' }, main] }] }]);
  const run = async (...sets: Step[][]) => {
    let n = 0;
    const t = createTutor({ generate: async () => ({ steps: sets[n++] }), loadLevels: async () => null, saveLevels: async () => assert.fail('不该存'), save: async () => assert.fail('不该存'), concurrency: 1 } as any);
    const steps = await t.lead(c, { concept: 'a', level: 1, step: 1, hard: '下标' });
    return [steps.map(s => (s.kind === 'judge' ? s.statement : s.kind)), n];
  };
  const card: Step = { kind: 'card', title: 'x', body: 'y' };
  assert.deepEqual(await run([card, q('要写 xs[0]'), q('一'), q('二'), q('三')]), [['一', '二'], 1]);
  assert.deepEqual(await run([q('要写 xs[0]')], [q('一')]), [['一'], 2]);
  await assert.rejects(run([card], [q('要写 xs[0]')]), /铺垫题生成失败/);
  const t = createTutor({ concurrency: 1 } as any);
  await assert.rejects(t.lead(c, { concept: 'a', level: 1, step: 0, hard: '下标' }), /题目不存在/);
});

test('调整后续题目：正在做的不换，没开始的重出一次，考过的不换，失败就用原来的', async () => {
  const q = (statement: string) => ({ kind: 'judge' as const, statement, answer: true, explain: '' });
  const set = (name: string) => [q(`${name}一`), q(`${name}二`), q(`${name}三`)];
  let c = course([{ id: 'm', name: '', objective: '', concepts: [{ ...concept('a'), lesson: set('甲') }, { ...concept('b'), lesson: set('乙') }] }]);
  const docs = new Map<string, any>();
  const asked: { instructions: string; prompt: string }[] = [];
  let broken = false, mine = true;
  const t = createTutor({
    generate: async (o: any) => {
      const i = asked.push(o);
      await new Promise(r => setTimeout(r, 5));
      if (broken) throw new Error('断了');
      return { steps: set(`新${i}`) };
    },
    load: async () => (mine ? structuredClone(c) : null), save: async (x: Course) => { c = structuredClone(x); },
    loadLevels: async (_: string, k: string) => structuredClone(docs.get(k) ?? null), saveLevels: async (_: string, k: string, v: any) => { docs.set(k, structuredClone(v)); }, concurrency: 2,
  } as any);
  const name = (s: Step[]) => (s[0].kind === 'judge' ? s[0].statement : '');
  const get = (k: string, n: number) => t.level(c, k, n, undefined, true).then(name);

  // 没提过难点：什么都不重出
  assert.equal(await get('b', 1), '乙一');
  assert.equal(await get('a', 2), '新1一');
  assert.ok(!asked[0].prompt.includes('难点'));

  // 第 3 级正在出的时候提了难点：等它出完再换
  const early = t.level(c, 'a', 3);
  await t.adjust(c, { concept: 'a', level: 2, hard: '不熟悉复数' });
  await early;
  assert.equal(await get('a', 2), '新1一', '正在做的不换');
  const before = asked.length;
  const [x, y, b] = await Promise.all([get('a', 3), get('a', 3), get('b', 1)]);
  assert.equal(x, y);
  assert.equal(asked.length, before + 2);
  assert.ok(asked.at(-1)!.prompt.includes('不熟悉复数') && asked.at(-1)!.instructions.includes('考核标准不变'));
  assert.equal(name(allConcepts(c)[1].lesson!), b);
  assert.deepEqual([await get('a', 3), await get('b', 1), asked.length], [x, b, before + 2], '换过就不再换');

  // 又提一条：重出失败沿用原来的；重考过的、别人课的第 1 级不换
  await t.adjust(c, { concept: 'a', level: 2, hard: '不熟悉矩阵' });
  broken = true;
  assert.equal(await get('b', 1), b);
  broken = false;
  mine = false;
  const n = asked.length;
  assert.equal(await get('b', 1), b);
  mine = true;
  docs.get('a').steps['3.1'] = set('重考');
  assert.equal(await get('a', 3), x);
  assert.equal(asked.length, n);
  await assert.rejects(t.adjust(c, { concept: '没有', level: 1, hard: 'x' }), /关卡不存在/);
});

test('公式：示例课程里的式子都写成 LaTeX 而且排得出来，写错的显示原文', () => {
  for (const f of readdirSync('examples').filter(f => f.endsWith('.json'))) {
    JSON.parse(readFileSync(`examples/${f}`, 'utf8'), (k, v) => {
      if (typeof v !== 'string' || k === 'code' || k === 'title' || k === 'figure') return v;
      for (const [, tex] of v.matchAll(/\$([^$]+)\$/g)) assert.ok(renderTex(tex), tex);
      assert.doesNotMatch(v.replace(/\$[^$]+\$|`[^`]+`/g, ''), /[√⟩⟨]/);
      return v;
    });
  }
  assert.equal(renderTex('5 和 6'), null);
  assert.equal(renderTex(String.raw`\frac{1`), null);
  assert.deepEqual(mendTex({ a: ['$\frac{1}{2} \times \neq$'.replace('\\f', '\f').replace('\\t', '\t').replace('\\n', '\n')] }), { a: [String.raw`$\frac{1}{2} \times \neq$`] });
  // 反引号包裹公式、$$...$$、\(...\)、首尾带空格的公式都应自动规整为可渲染的 $...$，同时保留真实代码和货币
  const screenshot = '把处于 `$\\frac{2}{\\sqrt{5}}|0\\rangle - \\frac{1}{\\sqrt{5}}|1\\rangle$` 的量子比特测一次并得到 `1`，之后不做任何操作立刻再测一次，这次仍有 20% 的概率得到 `1`。';
  assert.equal(normalizeRich(screenshot), '把处于 $\\frac{2}{\\sqrt{5}}|0\\rangle - \\frac{1}{\\sqrt{5}}|1\\rangle$ 的量子比特测一次并得到 `1`，之后不做任何操作立刻再测一次，这次仍有 20% 的概率得到 `1`。');
  const toks = tokenizeRich(screenshot);
  assert.equal(toks.filter(t => t.kind === 'tex').length, 1);
  assert.deepEqual(toks.filter(t => t.kind === 'code').map(t => t.value), ['1', '1']);
  assert.ok(renderTex(toks.find(t => t.kind === 'tex')!.tex));
  assert.equal(normalizeRich('``$\\frac{1}{2}$``、`$ \\frac{1}{2} $`、`$$x^2 + 1$$`、`\\(\\frac{1}{2}\\)`、`\\[x^2\\]`'), '$\\frac{1}{2}$、$\\frac{1}{2}$、$x^2 + 1$、$\\frac{1}{2}$、$x^2$');
  assert.equal(normalizeRich('$$\\frac{1}{2}$$ 和 \\(\\sqrt{2}\\) 以及 $ \\alpha + \\beta $'), '$\\frac{1}{2}$ 和 $\\sqrt{2}$ 以及 $\\alpha + \\beta$');
  assert.equal(normalizeRich('`$\\frac{1}{2}$`'.replace('\\f', '\f')), '$\\frac{1}{2}$');
  // 真实代码、正则和货币不能误伤
  for (const keep of ['`$PATH`', '`echo "$HOME"`', '`${a} + ${b}`', '`$\\d+$`', '`\\(foo\\)`', '`\\[a-z\\]`', '`\\[a-z_0-9\\]`', '`\\(user_id\\)`', '`\\(^abc\\)`', '`$$ + $$`', '价格 $5 和 $10', 'Price is $5 to $10', 'In Excel, $A1 and $B1', 'In bash, $HOME/$USER is path', 'Use $a and $b', 'Cost is $5-$x']) {
    assert.equal(normalizeRich(keep), keep, keep);
  }
  assert.equal(normalizeRich('Price is $50, $x + 1$'), 'Price is $50, $x + 1$');
  // 多行块公式、转义 \$、货币后紧跟公式
  assert.equal(normalizeRich('$$\nu + v\n$$'), '$u + v$');
  assert.equal(normalizeRich('$$\n\\frac{a}{b}\n+1\n$$'), '$\\frac{a}{b} +1$');
  assert.equal(hasBadMath('$$\n\\frac{a}{b}\n+1\n$$'), false);
  assert.deepEqual(tokenizeRich('Cost is $\\text{price} = \\$5$').map(t => t.kind), ['text', 'tex']);
  assert.equal(hasBadMath('Cost is $\\text{price} = \\$5$'), false);
  assert.deepEqual(tokenizeRich('Each pen costs $2. If $n$ pens cost ___').filter(t => t.kind === 'tex').map(t => t.tex), ['n']);
  assert.deepEqual(tokenizeRich('含税价为 $10 + $x$。').filter(t => t.kind === 'tex').map(t => t.tex), ['x']);
  assert.deepEqual(tokenizeRich('含税价为 $10 + $\\frac{1}{2}$。').filter(t => t.kind === 'tex').map(t => t.tex), ['\\frac{1}{2}']);
  assert.deepEqual(tokenizeRich('\\$5 + $x$').filter(t => t.kind === 'tex').map(t => t.tex), ['x']);
  // mendTex 不碰 code / figure 等原始字段
  assert.deepEqual(mendTex({ code: 'echo $a\necho $b', figure: '<svg>$a\nb$</svg>', statement: '`$\\frac{1}{2}$`' }), {
    code: 'echo $a\necho $b', figure: '<svg>$a\nb$</svg>', statement: '$\\frac{1}{2}$',
  });
  // 非法或未闭合公式被识别
  assert.equal(hasBadMath('$\\frac{1$'), true);
  assert.equal(hasBadMath('把 $\\frac{1}{2} 平方'), true);
  assert.equal(hasBadMath('$$\\frac{1}{2}$'), true);
  assert.equal(hasBadMath('$\\frac{1}{2}$$'), true);
  assert.equal(hasBadMath('价格 $5 和 $10，方程 $x + 1 = 2$'), false);
  assert.equal(hasBadMath('价格 $5，路径 C:\\Users\\name'), false);
  assert.equal(hasBadMath('正则 `$\\d+$` 匹配数字'), false);
  assert.equal(hasBadMath('正则 \\(foo\\bar\\)'), false);
});

test('示意图：示例课程的图都画得出来；脚本、外链、任意颜色和坏掉的图不收，读到的属性都在白名单里', () => {
  let figures = 0;
  for (const f of readdirSync('examples').filter(f => f.endsWith('.json'))) for (const c of allConcepts(Course.parse(JSON.parse(readFileSync(`examples/${f}`, 'utf8'))))) for (const s of c.lesson!) if (s.kind === 'card' && s.figure) { figures++; assert.equal(figureProblem(s.figure), null, s.title); }
  assert.ok(figures > 0);

  const wrap = (inner: string) => `<svg viewBox='0 0 320 200'><title>图</title>${inner}</svg>`;
  assert.equal(figureProblem(wrap(`<defs><marker id='a'><path d='M0 0'/></marker></defs><g stroke='main'><line x1='0' y1='0' x2='9' y2='9' marker-end='url(#a)'/></g><text x='1' y='2'>a &lt; b</text>`)), null);
  for (const bad of [
    `<script>alert(1)</script>`, `<image href='https://a.b/c.png'/>`, `<foreignObject><p>x</p></foreignObject>`, `<a href='javascript:alert(1)'><text>x</text></a>`,
    `<rect fill='#fff'/>`, `<rect fill='url(https://a.b)'/>`, `<path d='url(https://a.b)'/>`, `<line x1='NaN'/>`, `<g><line x1='0'/>`, `<line x1=0/>`, `文字`, ``,
  ]) assert.ok(figureProblem(wrap(bad)), bad);
  for (const bad of ['', '你好', `<svg><title>图</title><line x1='0'/></svg>`, `<svg viewBox='0 0 9 9'><line x1='0'/></svg>`, wrap(`<line x1='0'/>`) + wrap(`<line x1='0'/>`), wrap(`<line x1='0'/>`).slice(0, -3)]) assert.ok(figureProblem(bad), bad);
  assert.deepEqual(figureFlaws(wrap(`<line x1='0' y1='100' x2='320' y2='100' stroke='line'/><text x='20' y='60' font-size='14'>向量</text>`)), []);
  assert.equal(figureFlaws(wrap(`<line x1='0' y1='100' x2='320' y2='100' stroke='line'/><text x='20' y='105' font-size='14'>压线</text><text x='310' y='60' font-size='14'>出界了</text><text x='20' y='30' font-size='14'>重叠</text><text x='30' y='32' font-size='14'>重叠</text>`)).length, 3);
  assert.equal(figureFlaws(wrap(`<line x1='100' y1='150' x2='100' y2='80' stroke='main' stroke-width='10' marker-end='arrow'/><text x='108' y='90' font-size='14'>箭头盖住</text>`)).length, 1);
  // 字色和底色
  const label = (ground: string, tone: string) => figureFlaws(wrap(`<rect x='20' y='54' width='96' height='50' fill='${ground}-deep'/><rect x='20' y='50' width='96' height='50' fill='${ground}'/><text x='68' y='80' font-size='16' text-anchor='middle' fill='${tone}'>私钥</text>`));
  assert.match(label('gold', 'on')[0], /看不清.*dark/);
  for (const [ground, tone] of [['gold', 'dark'], ['blue', 'on'], ['main', 'on']]) assert.deepEqual(label(ground, tone), [], ground);
  assert.equal(figureFlaws(wrap(`<text x='20' y='60' font-size='14' fill='on'>白底白字</text>`)).length, 1);
  const [shape] = parseFigure(wrap(`<rect x='1' onclick='alert(1)' style='fill:red' id='x' class='y' width='2'/>`)).shapes;
  assert.deepEqual(typeof shape === 'object' && shape.attrs, { x: '1', width: '2' });
});

test('三个角色：画图只拿讲解；和正文对不上就重画，还不对就去掉；画图或核对失败不拦出题', async () => {
  const svg = (label: string) => `<svg viewBox='0 0 320 140'><title>${label}</title><text x='40' y='60' font-size='16' fill='ink'>${label}</text></svg>`;
  const run = async (redrawn: string, broken = '') => {
    const calls: string[] = [];
    const course = Course.parse(JSON.parse(readFileSync('examples/quantum-101.json', 'utf8')));
    const c = allConcepts(course)[0];
    delete c.lesson;
    const t = makeTutor({ load: async () => course, save: async () => {}, loadLevels: async () => null, saveLevels: async () => {}, concurrency: 1, generate: async ({ instructions, prompt, role: as }: any) => {
      const role = roleOf(instructions);
      // 每次都标明是哪个角色，好按角色选模型
      assert.equal(as, { 出题: 'write', 改题: 'write', 画图: 'draw', 重画: 'draw', 审题: 'proof', 核对: 'check' }[role], role);
      if (role !== '审题') calls.push(role);
      if (role === broken) throw new Error('忙');
      if (role === '出题') {
        assert.ok(!instructions.includes('viewBox'));
        return { steps: [{ kind: 'card', title: '一', body: '讲甲' }, { kind: 'card', title: '二', body: '讲甲' }, ...[1, 2, 3].map(n => ({ kind: 'judge', statement: `第${n}句`, answer: true, explain: '' }))] };
      }
      if (role === '画图') { assert.ok(!prompt.includes('第1句')); return { figures: [{ index: 0, svg: svg('甲') }, { index: 1, svg: svg('乙') }, { index: 2, svg: svg('题') }] }; }
      if (role === '核对') return { figures: JSON.parse(prompt).map((f: any) => ({ index: f.index, shows: '', problems: f.svg?.includes('甲') ? [] : ['图里不是甲'] })) };
      if (role === '重画') { assert.match(prompt, /图里不是甲/); return { figures: [{ index: 1, svg: svg(redrawn) }] }; }
      return { answers: [], cards: [] };
    } } as any);
    const steps = await t.level(course, c.id, 1);
    assert.equal(steps.length, 5);
    return { calls, figures: steps.slice(0, 2).map(s => (s.kind === 'card' ? s.figure : null)) };
  };
  assert.deepEqual(await run('甲甲'), { calls: ['出题', '画图', '核对', '重画', '核对'], figures: [svg('甲'), svg('甲甲')] });
  assert.deepEqual(await run('丙'), { calls: ['出题', '画图', '核对', '重画', '核对'], figures: [svg('甲'), undefined] });
  assert.deepEqual(await run('', '核对'), { calls: ['出题', '画图', '核对'], figures: [svg('甲'), svg('乙')] });
  // 一张都没画成：当成漏画，再画一次
  assert.deepEqual(await run('甲甲', '画图'), { calls: ['出题', '画图', '核对', '重画', '核对'], figures: [undefined, svg('甲甲')] });
});

test('漏画：没画的卡由审核判断，该画的补画，补得不对就不要；不该画的不动', async () => {
  const svg = (label: string) => `<svg viewBox='0 0 320 140'><title>${label}</title><text x='40' y='60' font-size='16' fill='ink'>${label}</text></svg>`;
  const run = async (missed: number[], drawn: string) => {
    const asked: any[][] = [], drew: any[][] = [];
    const { fixFigures } = createCrew(async ({ instructions, prompt }: any) => {
      const cards = JSON.parse(prompt);
      if (roleOf(instructions) === '重画') { drew.push(cards); return { figures: cards.map((c: any) => ({ index: c.index, svg: svg(drawn) })) } as any; }
      asked.push(cards);
      return { figures: cards.map((c: any) => ({ index: c.index, shows: '', problems: (c.svg ? c.svg.includes('错') : missed.includes(c.index)) ? ['该看见变化'] : [] })) };
    });
    const steps: Step[] = [{ kind: 'card', title: '一', body: '甲', figure: svg('甲') }, { kind: 'judge', statement: '句', answer: true, explain: '' }, { kind: 'card', title: '二', body: '乙' }, { kind: 'card', title: '三', body: '丙' }];
    await fixFigures(steps, new Map([[2, '不用画']]), '');
    return { asked, drew, figures: steps.map(s => (s.kind === 'card' ? s.figure : null)) };
  };
  const { asked, drew, figures } = await run([2], '补');
  assert.deepEqual(asked[0].map(c => [c.index, !!c.svg, c.skipped]), [[0, true, undefined], [2, false, '不用画'], [3, false, '没有说明']]);
  assert.deepEqual(drew.map(cs => cs.map(c => [c.index, c.problems])), [[[2, ['该看见变化']]]]);
  assert.deepEqual(figures, [svg('甲'), null, svg('补'), undefined]);
  assert.deepEqual((await run([2], '错')).figures, [svg('甲'), null, undefined, undefined]);
  assert.deepEqual((await run([], '补')).drew, []);
});

test('盲做：审校看不到答案；做出来不一样就改题，改后还不一样就丢掉；审校出故障不丢题', async () => {
  const all: Exercise[] = [
    { kind: 'choice', prompt: '选', options: ['甲', '乙', '丙'], answer: 1, explain: '解析' },
    { kind: 'judge', statement: '句', answer: false, explain: '解析' },
    { kind: 'cloze', prompt: '', text: '___ 和 ___', answers: ['子', '丑'], distractors: ['寅'], explain: '解析' },
    { kind: 'match', prompt: '', pairs: [{ left: '1', right: '一' }, { left: '2', right: '二' }], explain: '解析' },
    { kind: 'order', prompt: '', items: ['先', '中', '后'], explain: '解析' },
    { kind: 'slider', prompt: '几', min: 0, max: 10, step: 1, unit: '', answer: 5, tolerance: 1, explain: '解析' },
  ];
  for (const s of all) {
    const { ask, key } = puzzle(s);
    assert.ok(!/解析|"answers?"|distractors|tolerance/.test(JSON.stringify(ask)), s.kind);
    assert.ok(agrees(s, key, key), s.kind);
    assert.ok(!agrees(s, key, s.kind === 'slider' ? ['8'] : [...key].reverse().map(k => (key.length > 1 ? k : k === '对' ? '错' : 'Z'))), s.kind);
  }
  assert.ok(agrees(all[5], ['5'], ['6']));
  const [choice] = all;
  const reversed = puzzle(choice, xs => [...xs].reverse());
  assert.deepEqual([(reversed.ask as any).options, reversed.key], [{ A: '丙', B: '乙', C: '甲' }, ['B']]);

  const j = (statement: string, answer = true) => ({ kind: 'judge' as const, statement, answer, explain: '' });
  const run = async (truth: Record<string, boolean>, broken = '') => {
    const roles: string[] = [];
    const steps = [j('一'), j('二'), j('三'), j('四')];
    const { proofread } = createCrew(async ({ instructions, prompt }: any) => {
      const role = roleOf(instructions);
      roles.push(role);
      if (role === broken) throw new Error('忙');
      if (role === '改题') return { steps: JSON.parse(prompt.slice(prompt.indexOf('[{'))).map((o: any) => ({ index: o.index, step: j(`${o.step.statement}改`, false) })) } as any;
      return { cards: [], answers: JSON.parse(prompt.slice(prompt.indexOf('题目：') + 3)).map((q: any) => ({ index: q.index, think: '', answer: [truth[q.question] ? '对' : '错'], doubt: '' })) };
    });
    return [(await proofread(steps, '', [], '', '')).map(s => (s?.kind === 'judge' ? s.statement : s)), roles];
  };
  const ok = { 一: true, 二: true, 三: true, 四: true };
  assert.deepEqual(await run(ok), [['一', '二', '三', '四'], ['审题']]);
  assert.deepEqual(await run({ ...ok, 二: false }), [['一', '二改', '三', '四'], ['审题', '改题', '审题']]);
  assert.deepEqual(await run({ ...ok, 二: false, 二改: true }), [['一', null, '三', '四'], ['审题', '改题', '审题']]);
  assert.deepEqual(await run(ok, '审题'), [['一', '二', '三', '四'], ['审题']]);
  assert.deepEqual(await run({ ...ok, 二: false }, '改题'), [['一', '二', '三', '四'], ['审题', '改题']]);
});

test('等级：两台设备逐级取最好，先升等级低的', () => {
  assert.deepEqual(levelsOf({ state: 'done', levels: [80], accuracy: 80 }), [80]);
  assert.deepEqual(levelsOf({ state: 'skipped' }), []);
  const p = (x: object) => ({ marks: { c: x }, xp: 0, days: [] }) as Parameters<typeof merge>[0];
  const both = merge(p({ a: { state: 'done', levels: [90], accuracy: 90 } }), p({ a: { state: 'done', levels: [70, 60], accuracy: 65 } }));
  assert.deepEqual(both.marks.c.a, { state: 'done', levels: [90, 60], accuracy: 75 });
  const c = course([{ id: 'm', name: '', objective: '', concepts: [concept('a'), concept('b'), concept('x')] }]);
  assert.equal(nextUpgrade(p({ a: { state: 'done', levels: [1, 1] }, b: { state: 'done', levels: [50] }, x: { state: 'skipped' } }), c)?.id, 'b');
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
    load: async () => structuredClone(stored), save: async (c: typeof stored) => { stored = structuredClone(c); }, loadLevels: async () => null, concurrency: 1,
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
  assert.equal(step({ a: lv(90), b: lv(90) }, 1), 'a2', '前面没通关，先回到前面');
  assert.equal(step({ a: lv(9, 9, 9), b: lv(9, 9, 9), x: lv(9, 9, 9) }, 2), null);
  const both = merge(p({ a: { state: 'skipped' } }), p({ a: lv(70) }));
  assert.deepEqual([both.marks.c.a.pass, both.marks.c.a.levels], [true, [70]]);
});

test('读取失败会自动再试，读到就停；停下后不再试', async () => {
  let calls = 0, fails = 0;
  const got = await new Promise(done => retry(async () => { if (++calls < 4) throw new Error('还没启动'); return '好'; }, done, () => fails++, 1));
  assert.deepEqual([got, calls, fails], ['好', 4, 3]);
  let more = 0;
  const stop = retry(async () => { more++; throw new Error('一直不通'); }, () => {}, () => stop(), 1);
  await new Promise(r => setTimeout(r, 40));
  assert.equal(more, 1);
});

test('等级名：初级、中级、高级，重考前面空一格', () => {
  assert.deepEqual([1, 2, 3].map(n => levelName(n)), ['初级', '中级', '高级']);
  assert.equal(levelName(2, { n: 1 }), '中级 重考');
});

test('及格线：没到 80% 不升级，记下错题等重考；过了就清掉；重练不掉级', () => {
  let p: any;
  connect({}, s => { p = s; });
  const levels = () => levelsOf(p.marks.pc?.a);
  assert.equal(finish('pc', 'a', 1, 79, 6, [2, 4]), false);
  assert.deepEqual([levels(), againOf(p, 'pc', 'a', 1)], [[], { level: 1, n: 1, missed: [2, 4] }]);
  // 做到一半就提前出的，和做完后要考的是同一套
  const early = retakeOf(p, 'pc', 'a', 1, [1]);
  finish('pc', 'a', 1, 0, 0, [1]);
  assert.deepEqual(againOf(p, 'pc', 'a', 1), { level: 1, n: 2, missed: [1] });
  assert.deepEqual(againOf(p, 'pc', 'a', 1), early);
  assert.equal(finish('pc', 'a', 1, 80, 18), true);
  assert.deepEqual([levels(), againOf(p, 'pc', 'a', 1)], [[80], undefined]);
  // 第 2 级没过时重练第 1 级：不掉级，也不丢第 2 级的重考
  finish('pc', 'a', 2, 50, 0, [0]);
  assert.equal(finish('pc', 'a', 1, 20, 0, [3]), true);
  assert.deepEqual([levels(), againOf(p, 'pc', 'a', 2)?.n], [[80], 1]);

  const side = (marks: object, n: number, level = 2) => ({ marks: { c: marks }, again: { c: { a: { level, n, missed: [] } } }, xp: 0, days: [] }) as any;
  assert.equal(merge(side({}, 1), side({}, 3)).again?.c.a.n, 3);
  assert.equal(merge(side({}, 3), side({}, 1, 3)).again?.c.a.level, 3);
  assert.equal(merge(side({}, 3), side({ a: { state: 'done', levels: [90, 90] } }, 1)).again?.c, undefined);
});

test('重考：带着错题出新题，只出一次，和同时在出的下一级互不覆盖', async () => {
  const q = (statement: string) => ({ kind: 'judge' as const, statement, answer: true, explain: '' });
  const c: Course = Course.parse(JSON.parse(readFileSync('examples/quantum-101.json', 'utf8')));
  const k = allConcepts(c)[0];
  k.lesson = [q('原题甲'), q('原题乙'), q('原题丙')];
  let saved: any = null;
  const asked: { instructions: string; prompt: string }[] = [];
  const t = createTutor({
    generate: async (o: any) => {
      const i = asked.push(o);
      await new Promise(r => setTimeout(r, 5));
      return { steps: [{ kind: 'card', title: '换个讲法', body: 'x' }, q(`新${i}一`), q(`新${i}二`), q(`新${i}三`)] };
    },
    load: async () => c, save: async () => {}, loadChat: async () => [], appendChat: async () => {},
    loadLevels: async () => structuredClone(saved), saveLevels: async (_: string, __: string, v: any) => { saved = structuredClone(v); }, concurrency: 1,
  } as any);
  const again = { n: 1, missed: [1, 99] };
  const [x, y] = await Promise.all([t.level(c, k.id, 1, again), t.level(c, k.id, 1, again), t.level(c, k.id, 2)]);
  assert.equal(x, y);
  assert.equal(x[0].kind, 'card');
  assert.deepEqual(Object.keys(saved.steps).sort(), ['1.1', '2']);
  const first = asked.find(a => a.instructions.includes('重考'))!;
  const wrong = first.prompt.split('他上次答错的题')[1];
  assert.ok(wrong.includes('原题乙') && !wrong.includes('原题甲'));
  assert.equal((await t.level(c, k.id, 1)).length, 3);
  // 第二次重考：错题来自上一套重考，出过的都不再出
  await t.level(c, k.id, 1, { n: 2, missed: [2] });
  const second = asked.at(-1)!.prompt.split('他上次答错的题');
  assert.ok(second[0].includes('原题甲') && second[0].includes(x[1].kind === 'judge' ? x[1].statement : '?'));
  assert.ok(second[1].includes(x[2].kind === 'judge' ? x[2].statement : '?'));
  assert.equal(asked.length, 3);
});

test('跳关测试：只收有效的题，题不够的关不算；考过的放行并给第 1 级，没过的留着', async () => {
  const c: Course = Course.parse(JSON.parse(readFileSync('examples/quantum-101.json', 'utf8')));
  const [a, b, d] = allConcepts(c);
  const q = (statement: string) => ({ kind: 'judge' as const, statement, answer: true, explain: '' });
  const card = { kind: 'card' as const, title: 't', body: 'x' };
  let calls = 0;
  let said = '';
  const t = createTutor({
    generate: async (o: any) => { calls++; said = o.prompt; await new Promise(r => setTimeout(r, 5)); return { parts: [
      { concept: b.id, steps: [q('b1'), q('b2'), q('b3'), q('b4')] }, { concept: a.id, steps: [card, q('a1'), q('a2'), q('a3')] },
      { concept: d.id, steps: [q('d1'), q('')] }, { concept: '不存在', steps: [q('z')] }] }; },
    load: async () => c, save: async () => {}, loadChat: async () => [], appendChat: async () => {}, loadLevels: async () => null, saveLevels: async () => {}, concurrency: 1,
  } as any);
  const ids = [b.id, a.id, d.id];
  const [x, y] = await Promise.all([t.exam(c, ids), t.exam(c, ids)]);
  assert.equal(x, y);
  assert.equal(calls, 1);
  assert.deepEqual(x.owners, [b.id, b.id, b.id, a.id, a.id, a.id]);
  assert.ok(x.steps.every(s => stepProblem(s) === null));
  assert.ok(said.includes('每个知识点出 3 道题'));
  await t.exam(c, ids);
  assert.equal(calls, 2, '再测是新题');
  await assert.rejects(t.exam(c, ['没有这关']));

  let p: any;
  connect({}, s => { p = s; });
  finish(c.id, a.id, 1, 0, 0, [0]);
  passExam(c.id, [{ id: a.id, accuracy: 100 }, { id: b.id, accuracy: 67 }], [], 16);
  assert.equal(fruitState(p, c, a), 'skipped');
  assert.deepEqual([levelsOf(p.marks[c.id][a.id]), againOf(p, c.id, a.id, 1)], [[100], undefined]);
  assert.equal(p.marks[c.id][b.id], undefined);
  assert.equal(fruitState(p, c, b), 'open');
});

const DAY = 86_400_000;

test('记忆间隔：按日历隔天算，快忘时答得出就拉长，当天反复练不拉长，答错减半', () => {
  const night = new Date(2026, 0, 1, 23, 0).getTime();
  const m = practiced(undefined, true, night);
  assert.equal(m.h, 1);
  assert.equal(practiced(m, true, night + 60_000).h, 1);
  assert.equal(practiced(m, true, night + 9 * 3_600_000).h, 2, '第二天早上就算隔了一天');
  assert.equal(practiced({ at: night, h: 4 }, true, night + 4 * DAY).h, 8);
  assert.equal(practiced({ at: night, h: 4 }, true, night + 40 * DAY).h, 12, '最多三倍');
  assert.equal(practiced({ at: night, h: 4 }, false, night + 4 * DAY).h, 2);
  assert.equal(practiced({ at: night, h: 1 }, false, night + DAY).h, 1);
});

test('复习：当天学的不催，隔天才到期，最容易忘的在前；复习不动等级；合并取最近一次', () => {
  const c: Course = Course.parse(JSON.parse(readFileSync('examples/quantum-101.json', 'utf8')));
  c.id = 'rev';
  const [a, b, d] = allConcepts(c);
  let p: any;
  connect({}, s => { p = s; });
  finish('rev', a.id, 1, 100, 0);
  finish('rev', b.id, 1, 50, 0, [1]);
  passExam('rev', [{ id: d.id, accuracy: 100 }], [], 0);
  const now = Date.now();
  assert.deepEqual(due(p, c, now), []);
  assert.deepEqual(due(p, c, now + DAY).map(x => x.id), [a.id], '没过的不用复习，考过跳关的晚一点');
  assert.deepEqual(due(p, c, now + 3 * DAY).map(x => x.id), [a.id, d.id]);
  assert.equal(daysLeft(p, 'rev', d.id, now), 3);

  const before = JSON.stringify(p.marks.rev);
  p.memory.rev[a.id] = { at: now - 2 * DAY, h: 2 };
  connect(p, s => { p = s; });
  finish('rev', a.id, 1, 0, 0);
  assert.equal(p.memory.rev[a.id].h, 1, '重练答得差，早点再复习');
  reviewed('rev', [{ id: d.id, accuracy: 0 }], 4);
  assert.equal(p.memory.rev[d.id].h, 1.5);
  assert.equal(JSON.stringify(p.marks.rev), before);

  const past = { marks: {}, xp: 0, days: [], memory: { rev: { [a.id]: { at: 5, h: 9 } } } };
  assert.deepEqual(merge(past, { ...past, memory: { rev: { [a.id]: { at: 6, h: 1 } } } }).memory?.rev[a.id], { at: 6, h: 1 });
});

test('复习出题：按学到的等级、打散混着出，考过的题下次避开，不影响其他级的题', async () => {
  const c: Course = Course.parse(JSON.parse(readFileSync('examples/quantum-101.json', 'utf8')));
  const [a, b, d] = allConcepts(c);
  const saved: Record<string, any> = { [a.id]: { of: `${a.name}|${a.summary}`, steps: { 2: [] } } };
  const prompts: string[] = [];
  const t = createTutor({
    generate: async (o: any) => { const n = prompts.push(o.prompt + o.instructions); return { parts: [a, b, d].map(x => ({ concept: x.id, steps: [1, 2, 3].map(i => ({ kind: 'judge', statement: `${x.id}-${n}-${i}`, answer: true, explain: '' })) })) }; },
    load: async () => c, save: async () => {}, loadChat: async () => [], appendChat: async () => {},
    loadLevels: async (_: string, id: string) => structuredClone(saved[id] ?? null), saveLevels: async (_: string, id: string, v: any) => { saved[id] = structuredClone(v); }, concurrency: 1,
  } as any);
  const x = await t.exam(c, [d.id, a.id, b.id], [3, 1, 2]);
  assert.deepEqual(x.owners, [d.id, a.id, b.id, d.id, a.id, b.id]);
  assert.match(prompts[0], /快忘/);
  assert.match(prompts[0].split(`id：${d.id}`)[1].split('id：')[0], /第 3 级/);
  assert.deepEqual(Object.keys(saved[a.id].steps).sort(), ['2', 'asked']);
  await t.exam(c, [a.id], [1]);
  assert.ok(prompts[1].includes(`${a.id}-1-1`) && !prompts[1].includes(`${b.id}-1-1`));
});

test('复习出题：不管一次复习几个，每个都是 2 题；不足 2 题的跳过，全不足才算失败', async () => {
  const c: Course = Course.parse(JSON.parse(readFileSync('examples/quantum-101.json', 'utf8')));
  const [a, b, d, e] = allConcepts(c);
  let valid: Record<string, number> = {};
  let prompt = '';
  const saved: Record<string, any> = {};
  const t = createTutor({
    generate: async (o: any) => { prompt = o.prompt; return { parts: [a, b, d, e].map(x => ({ concept: x.id, steps: [1, 2, 3, 4, 5].slice(0, Number(/每个知识点出 (\d)/.exec(prompt)![1])).map(i => ({ kind: 'judge', statement: i <= (valid[x.id] ?? 9) ? `${x.id}-${i}` : '', answer: true, explain: '' })) })) }; },
    load: async () => c, save: async () => {}, loadChat: async () => [], appendChat: async () => {},
    loadLevels: async (_: string, id: string) => structuredClone(saved[id] ?? null), saveLevels: async (_: string, id: string, v: any) => { saved[id] = structuredClone(v); }, concurrency: 1,
  } as any);
  const count = async (ids: string[], review?: number[]) => { const { owners } = await t.exam(c, ids, review); return ids.map(id => owners.filter(o => o === id).length); };
  for (const ids of [[a.id], [a.id, b.id], [a.id, b.id, d.id], [a.id, b.id, d.id, e.id]]) {
    assert.deepEqual(await count(ids, ids.map(() => 1)), ids.map(() => 2));
    assert.ok(prompt.includes('每个知识点出 2 道题'));
  }

  for (const k of Object.keys(saved)) delete saved[k];
  valid = { [a.id]: 1, [b.id]: 0 };
  const partial = await t.exam(c, [a.id, b.id, d.id], [1, 1, 1]);
  assert.deepEqual(partial.owners, [d.id, d.id]);
  assert.deepEqual(Object.keys(saved), [d.id]);
  await assert.rejects(count([a.id], [1]), /有效题目太少/);
  await assert.rejects(count([b.id], [1]), /有效题目太少/);

  // 跳关测试要能说明问题，题数和要求不变
  valid = { [a.id]: 5, [b.id]: 2 };
  assert.deepEqual(await count([a.id]), [5]);
  assert.ok(prompt.includes('每个知识点出 5 道题'));
  await assert.rejects(count([b.id]), /有效题目太少/);
  assert.deepEqual(await count([a.id, b.id]), [3, 0]);
  valid = { [a.id]: 1 };
  assert.deepEqual(await count([a.id, b.id, d.id, e.id]), [0, 2, 2, 2]);
});

test('插件：大纲能建议，选了才告诉模型用，云端版不建议', async () => {
  let stored = course([]);
  const seen: string[] = [];
  let installed: string[] = [];
  const host = (cloud: boolean) => createTutor({
    generate: async ({ instructions, prompt }: { instructions: string; prompt: string }) => {
      seen.push(instructions);
      if (prompt.includes('本节知识点')) return { steps: [1, 2, 3].map(n => ({ kind: 'judge', statement: `第 ${n} 句`, answer: true, explain })) } as never;
      if (instructions.includes('决定 action')) return { action: 'outline', reply: '', topic: 't', audience: '' } as never;
      return { title: 't', subtitle: '', modules: [{ name: 'm', objective: '', concepts: [concept('a')] }], plugins: ['numpy', '别的'] } as never;
    },
    load: async () => structuredClone(stored), save: async (c: Course) => { stored = structuredClone(c); },
    loadChat: async () => [], appendChat: async () => {}, loadLevels: async () => null, concurrency: 1, ...(!cloud && { installedPlugins: () => installed }),
  } as unknown as Parameters<typeof createTutor>[0]);
  const draw = async (t: ReturnType<typeof host>, now: string[]) => { installed = now; t.startTurn('c', { role: 'user', text: 'x' }); while (t.thinking('c')) await new Promise(r => setTimeout(r, 2)); };

  await draw(host(true), ['numpy']);
  assert.equal(stored.plugins, undefined);
  assert.ok(!seen.at(-1)!.includes('numpy'));

  stored = course([]);
  const t = host(false);
  await draw(t, ['别的']);
  assert.ok(!seen.at(-1)!.includes('已安装'));
  await draw(t, ['numpy', '别的']);
  assert.ok(seen.at(-1)!.includes('已安装：numpy。'));
  assert.deepEqual(stored.plugins, [{ id: 'numpy' }]);
  for (const [use, has, says] of [[false, ['numpy'], '不用 numpy'], [true, ['numpy'], 'import numpy as np'], [true, [], '不用 numpy']] as [boolean, string[], string][]) {
    installed = has;
    await t.choosePlugins('c', { numpy: use, 别的: true });
    assert.deepEqual(Course.parse({ ...stored, id: 'abc' }).plugins, [{ id: 'numpy', use }]);
    delete allConcepts(stored)[0].lesson;
    await t.level(structuredClone(stored), 'a', 1);
    assert.ok(seen.at(-1)!.includes(says), says);
  }
  assert.deepEqual(importCopy(outlineOf({ ...stored, id: 'abc', plugins: [{ id: 'numpy', use: true }] }, 'x')).plugins, [{ id: 'numpy' }], '分享后由对方自己选');
});

test('分享：只带创建提示词和大纲，导入后等着出题', () => {
  const course = Course.parse(JSON.parse(readFileSync('examples/quantum-101.json', 'utf8')));
  assert.equal(promptOf(course, []), course.topic);
  assert.equal(promptOf(course, [{ role: 'user', text: '我想学量子' }, { role: 'user', text: '再加一章' }]), '我想学量子');
  const mine = { ...course, topic: '原话里的主题', audience: '个人情况' };
  const file = JSON.stringify(outlineOf(mine, ' 我想学量子 '));
  assert.ok(!/原话里的主题|个人情况/.test(file), '不带从对话里总结的内容');
  assert.ok(!file.includes('"lesson"') && !file.includes('"explain"'));
  assert.ok(allConcepts(course).every(k => k.lesson), '自己的课不受影响');

  const copy = importCopy(JSON.parse(file));
  assert.notEqual(copy.id, course.id);
  assert.equal(copy.build.phase, 'draft');
  assert.equal(copy.prompt, '我想学量子');
  assert.deepEqual(allConcepts(copy).map(k => [k.id, k.name, k.prereqs]), allConcepts(course).map(k => [k.id, k.name, k.prereqs]));
  assert.match(importNote(copy)!.text, /我想学量子/);
  assert.equal(promptOf(copy, [importNote(copy)!]), '我想学量子', '再分享时提示词还在');
});

test('母本：三级全过才算学完，跳过的不算；带上三级题目，收到的人不用再出题，改动后成为子本', async () => {
  const q = (s: string) => [1, 2, 3].map(n => ({ kind: 'judge' as const, statement: `${s}${n}`, answer: true, explain }));
  const mine = { ...course([{ id: 'm', name: '', objective: '', concepts: [{ ...concept('a'), lesson: q('甲'), basis: { 1: q('原课') } }, { ...concept('b'), lesson: q('乙') }] }]), id: 'abc', title: '量子', topic: '原话', audience: '个人情况' };
  const ok = { state: 'done', levels: [80, 80, 80] };
  assert.deepEqual([{ a: ok, b: ok }, { a: ok }, { a: ok, b: { state: 'skipped' } }, { a: ok, b: { state: 'done', levels: [80, 80] } }, { a: ok, b: { state: 'done' } }, undefined].map(m => finished(mine, m as Parameters<typeof finished>[1])), [true, false, false, false, false, false]);
  assert.equal(finished(course([]), {}), false);

  const docs: Record<string, any> = { a: { of: 'a|', steps: { 2: q('甲二'), 3: q('甲三'), '2.1': q('重考') } }, b: { of: '旧名字|', steps: { 2: q('过时') } } };
  const host = (stored: Course, generate: any = async () => assert.fail('不该出题')) => {
    const all = new Map([[stored.id, stored]]), chats: any[] = [];
    return { all, chats, t: createTutor({ generate, load: async (id: string) => structuredClone(all.get(id) ?? null), save: async (c: Course) => { all.set(c.id, structuredClone(c)); },
      loadChat: async () => chats, appendChat: async (_: string, m: any) => { chats.push(m); }, loadLevels: async (id: string, k: string) => (id === 'abc' ? docs[k] ?? null : null), saveLevels: async () => {}, concurrency: 1 } as any) };
  };
  const { t } = host(mine);
  assert.ok(!JSON.stringify(await t.forOthers(mine, { a: ok })).includes('statement'));
  const full = await t.forOthers(mine, { a: ok, b: ok }, '学量子');
  assert.ok(!/原话|个人情况|重考|过时|原课/.test(JSON.stringify(full)));
  assert.deepEqual([full.master, full.prompt, allConcepts(full).map(k => Object.keys(k.more ?? {}))], [true, '学量子', [['2', '3'], []]]);
  assert.ok(!('master' in outlineOf(full, 'x')) || !outlineOf(full, 'x').master);
  assert.throws(() => importCopy({ ...full, modules: full.modules.map(m => ({ ...m, concepts: m.concepts.map(k => ({ ...k, more: { 2: [{ ...q('')[0], statement: '' }] } })) })) }), /无效题目/);

  // 收到的人：第 2、3 级直接用母本的
  const copy = importCopy(JSON.parse(JSON.stringify(full)));
  assert.equal(copy.build.phase, 'ready');
  const got = host(copy, async ({ instructions }: any) => instructions.includes('决定 action')
    ? { action: 'outline', reply: '', topic: '', audience: '' }
    : { title: '量子新', subtitle: '', modules: [{ name: 'm', objective: '', concepts: [concept('a'), { ...concept('b'), name: '改过' }] }] });
  assert.deepEqual(await got.t.level(copy, 'a', 3), q('甲三'));
  // 改了大纲：没动的知识点保留题目，不再是母本，记下来源
  got.t.startTurn(copy.id, { role: 'user', text: '改一下' });
  while (got.t.thinking(copy.id)) await new Promise(r => setTimeout(r, 2));
  const changed = got.all.get(copy.id)!;
  assert.deepEqual([changed.master, changed.from, allConcepts(changed).map(k => [!!k.lesson, !!k.more])], [undefined, '量子', [[true, true], [false, false]]]);
});

test('改编：另存为子本，原课不动；先出大纲，再参考原课按新要求重新出题', async () => {
  const q = (s: string) => [1, 2, 3].map(n => ({ kind: 'judge' as const, statement: `${s}${n}`, answer: true, explain }));
  const base = course([{ id: 'm', name: '', objective: '', concepts: [{ ...concept('a'), lesson: q('程序员版'), more: { 2: q('程序员二') } }, { ...concept('b'), lesson: q('去掉的') }] }]);
  const mother: Course = { ...base, id: 's-abcdefgh', title: '量子', master: true, prompt: '写给程序员', plugins: [{ id: 'numpy', use: true }] };
  const before = JSON.stringify(mother);
  const all = new Map<string, Course>(), chat: any[] = [], asked: any[] = [], docs = new Map<string, any>();
  let broken = true;
  const t = createTutor({
    generate: async (o: any) => {
      asked.push(o);
      if (broken) throw new Error('断了');
      if (o.prompt.includes('本节知识点')) return { steps: q('美术版') };
      return { title: '写给美术生的量子', subtitle: '', modules: [{ name: 'm', objective: '', concepts: [{ ...concept('a'), name: '颜色叠加' }, concept('新')] }] };
    },
    load: async (id: string) => structuredClone(all.get(id) ?? null), save: async (c: Course) => { all.set(c.id, structuredClone(c)); },
    loadChat: async () => chat, appendChat: async (_: string, m: any) => { chat.push(m); }, loadLevels: async (i: string, k: string) => docs.get(i + k) ?? null, saveLevels: async (i: string, k: string, v: any) => { docs.set(i + k, v); }, concurrency: 1,
  } as any);
  const run = async () => { const { child: { id }, done } = await t.adapt(mother, '面向美术生，不用代码'); await done; return all.get(id)!; };

  const half = await run();
  assert.deepEqual([half.build.phase, allConcepts(half).some(k => k.lesson), chat.at(-1).text.includes('操作失败')], ['draft', false, true]);
  broken = false;
  chat.length = 0;
  const child = await run();
  assert.equal(JSON.stringify(mother), before);
  assert.ok(child.id !== mother.id && !child.master && !child.prompt);
  assert.deepEqual([child.from, child.title, child.audience, child.build.phase], ['量子', '写给美术生的量子', '面向美术生，不用代码', 'draft']);
  assert.equal(promptOf(child, chat), '把「量子」改编为：面向美术生，不用代码');
  assert.deepEqual(allConcepts(child).map(k => [k.id, !!k.lesson, Object.keys(k.basis ?? {})]), [['a', false, ['1', '2']], ['新', false, []]]);
  assert.ok(asked.at(-1).instructions.includes('改编给新的学习者'));

  assert.deepEqual(await t.level(child, 'a', 1), q('美术版'));
  assert.ok(asked.at(-1).prompt.includes('程序员版1') && !asked.at(-1).prompt.includes('程序员二1') && asked.at(-1).prompt.includes('面向美术生'));
  await t.level(all.get(child.id)!, 'a', 2);
  assert.ok(asked.at(-1).prompt.includes('程序员二1'));
  await t.level(all.get(child.id)!, '新', 1);
  assert.ok(!asked.at(-1).prompt.includes('原课这一节'));
  assert.ok(!JSON.stringify(masterOf(all.get(child.id)!, {})).includes('程序员版'), '学完再分享时不带原课的题');
  assert.ok(!JSON.stringify(outlineOf(all.get(child.id)!, '')).includes('程序员版'));
});

test('改编：在课程对话里说不适合就直接改；原课只多一条带子本的回复，刚改出的子本接着改', async () => {
  const q = (s: string) => [1, 2, 3].map(n => ({ kind: 'judge' as const, statement: `${s}${n}`, answer: true, explain }));
  const mother: Course = { ...course([{ id: 'm', name: '', objective: '', concepts: [{ ...concept('a'), lesson: q('原') }] }]), id: 'mum', title: '量子', build: { phase: 'ready', message: '' } };
  const all = new Map([['mum', mother]]), chats = new Map<string, any[]>();
  const t = createTutor({
    generate: async ({ instructions }: any) => (instructions.includes('决定 action') ? { action: 'remake', wish: '面向美术生', reply: '改用颜色来讲', topic: '', audience: '' }
      : { title: '美术版', subtitle: '', changes: '用颜色讲叠加', modules: [{ name: 'm', objective: '', concepts: [{ ...concept('a'), name: '颜色' }] }] }),
    load: async (id: string) => structuredClone(all.get(id) ?? null), save: async (c: Course) => { all.set(c.id, structuredClone(c)); },
    loadChat: async (id: string) => chats.get(id) ?? [], appendChat: async (id: string, m: any) => { chats.set(id, [...(chats.get(id) ?? []), m]); }, loadLevels: async () => null, concurrency: 1,
  } as any);
  const tell = async (id: string) => { t.startTurn(id, { role: 'user', text: '我不会编程' }); while ([...all.keys()].some(k => t.thinking(k))) await new Promise(r => setTimeout(r, 2)); };
  await tell('mum');
  const last = chats.get('mum')!.at(-1);
  assert.deepEqual(chats.get('mum')!.map(m => m.role), ['user', 'agent', 'agent']);
  assert.ok(last.text.includes('用颜色讲叠加') && chats.get(last.course)!.at(-1).text.includes('用颜色讲叠加'));
  assert.deepEqual([all.get('mum'), all.size, all.get(last.course)!.from, all.get(last.course)!.audience], [mother, 2, '量子', '面向美术生']);
  await tell(last.course);
  assert.deepEqual([all.size, all.get(last.course)!.title, all.get(last.course)!.from], [2, '美术版', '量子']);
});

test('上课时的提问记进课程的对话：标明出处，不当成创建提示词，也不挤掉关于课程的要求', async () => {
  const c: Course = Course.parse(JSON.parse(readFileSync('examples/quantum-101.json', 'utf8')));
  delete c.prompt;
  const k = allConcepts(c)[0];
  const step = k.lesson!.findIndex(s => s.kind !== 'card');
  const q = (text: string, visit = 'v1') => ({ concept: k.id, level: 1, step, visit, state: 'open' as const, chat: [{ role: 'user' as const, text }] });
  const pair = toMessages(c, q('给出提示'), '先想想');
  assert.deepEqual(pair.map(m => [m.role, m.text, m.focus, m.lesson!.label, m.lesson!.visit]), [['user', '给出提示', k.id, '第 1 题', 'v1'], ['agent', '先想想', k.id, '第 1 题', 'v1']]);
  assert.equal(promptOf(c, pair), c.topic);

  // 助教知道以前问过什么；这一次的已经在对话里，不重复
  let said = '';
  const generate = async (o: any) => { said = o.prompt; return { reply: '好', action: 'reply', topic: '', audience: '' } as never; };
  await coach(generate, c, q('再说说', 'v2'), undefined, pair);
  assert.ok(said.includes('以前在这个知识点上问过：给出提示'));
  await coach(generate, c, q('再说说', 'v1'), undefined, pair);
  assert.ok(!said.includes('以前在这个知识点上问过'));

  const chat: Message[] = [{ role: 'user', text: '我想要多一些实战' }, ...Array.from({ length: 30 }, () => pair).flat()];
  const t = createTutor({ generate, load: async () => c, save: async () => {}, loadChat: async () => chat, appendChat: async (_: string, ...m: Message[]) => { chat.push(...m); }, concurrency: 1 } as any);
  t.startTurn(c.id, { role: 'user', text: '这两节有什么联系' });
  while (t.thinking(c.id)) await new Promise(r => setTimeout(r, 2));
  assert.ok(said.includes('我想要多一些实战') && said.includes(`（上「${k.name}」第 1 题时）`));
});

test('同时往一份对话里写，谁也不丢', async () => {
  process.env.DATA_DIR = await mkdtemp(join(tmpdir(), 'shixue-chat-'));
  const { appendChat, loadChat } = await import('../server/store.ts');
  await Promise.all(Array.from({ length: 20 }, (_, i) => appendChat('x', { role: 'user', text: `${i}` }, { role: 'agent', text: `${i}` })));
  const all = await loadChat('x');
  assert.equal(all.length, 40);
  assert.ok(all.every((m, i) => m.text === all[i - (i % 2)].text));
});

test('填空：空挖在代码或强调中间时，两边各自成段，不影响后面的标记', () => {
  assert.deepEqual(splitBlanks('检查式是 `abs(sum(___ for a in s) - 1) < 1e-9`。当 `s = [0.6, 0.8j]` 时（Python 中 `j` 是虚数单位），结果是 ___。'),
    ['检查式是 `abs(sum(`', '` for a in s) - 1) < 1e-9`。当 `s = [0.6, 0.8j]` 时（Python 中 `j` 是虚数单位），结果是 ', '。']);
  assert.deepEqual(splitBlanks('`___`、`f(___, ___)`、`a**2 + b**___`'), ['', '、`f(`', '`, `', '`)`、`a**2 + b**`', '']);
  assert.deepEqual(splitBlanks('**先 `x = ___` 再说** 落单的 ` 不管 ___'), ['**先 `x = `**', '** 再说** 落单的 ` 不管 ', '']);
  // 反引号混着公式和填空：剥离误套的反引号，两端公式都能正常渲染
  assert.deepEqual(splitBlanks('`$|0\\rangle$ 经过 ___ 变成 $|1\\rangle$`'), ['$|0\\rangle$ 经过 ', ' 变成 $|1\\rangle$']);
  assert.deepEqual(splitBlanks('`$x^2$ + ___ = $y$`'), ['$x^2$ + ', ' = $y$']);
  assert.deepEqual(splitBlanks('`$\\frac{1}{\\sqrt{2}}$` 的平方是 ___。'), ['$\\frac{1}{\\sqrt{2}}$ 的平方是 ', '。']);
  // 相邻下划线（如 Python 双下划线）旁挖空不粘连错位
  assert.deepEqual(splitBlanks('a__`___`_b ___'), ['a__', '_b ', '']);
  assert.deepEqual(splitBlanks('__`___`__'), ['__', '__']);
  assert.deepEqual(splitBlanks('a__**___**_b'), ['a__', '_b']);
  // 真实代码里的 $ 不被当成公式
  assert.deepEqual(splitBlanks('运行 `echo $HOST ___ $PORT` 会输出地址。'), ['运行 `echo $HOST `', '` $PORT` 会输出地址。']);
  // 历史/导入数据里若把空挖在线性公式里，两端都能单独渲染时各自闭合
  assert.deepEqual(splitBlanks('状态 $H|0\\rangle = ___$，满足 $|\\alpha|^2 + ___ = 1$。'), ['状态 $H|0\\rangle =$', '，满足 $|\\alpha|^2 +$', '$= 1$。']);
  assert.deepEqual(splitBlanks('`$\\frac{1}{\\sqrt{2}} + ___ = 1$`'), ['$\\frac{1}{\\sqrt{2}} +$', '$= 1$']);
  // stepProblem：准确拦截空挖在公式里和非法公式，不误杀代码里的 $
  const cloze = (text: string, answers = ['a'], distractors = ['b']): Step => ({ kind: 'cloze', prompt: '', text, answers, distractors, explain });
  for (const badText of ['$a + ___ = b$', '$\\frac{___}{\\sqrt{2}}$', '`$\\frac{___}{2}$`', '预算 $50，方程 $x + ___ = 10$', 'Price $5 + $x + ___ = 10$', '`Find $x + ___ = y$.`', '$$\nx + ___ = 3\n$$', '**$a + ___ = b$**', '$$\\frac{___}{2}$$', '\\(\\frac{___}{2}\\)']) {
    assert.equal(hasBlankInMath(badText), true, badText);
    assert.equal(stepProblem(cloze(badText)), '空挖在公式里面', badText);
  }
  // 选项/干扰词按规整后判重，避免导入后渲染完全相同但判分不同
  assert.equal(stepProblem(cloze('___', ['$x$'], ['`$x$`'])), '干扰词与答案重复');
  assert.equal(stepProblem({ kind: 'choice', prompt: '', options: ['$x^2$', '`$x^2$`'], answer: 0, explain }), '选项过少或重复');
  assert.equal(stepProblem({ kind: 'match', prompt: '', pairs: [{ left: 'a', right: '$x$' }, { left: 'b', right: '$$x$$' }], explain }), '配对有歧义');
  assert.equal(stepProblem({ kind: 'order', prompt: '', items: ['$x$', '$ x $'], explain }), '步骤过少或重复');
  assert.equal(stepProblem(cloze('运行 `echo $HOST ___ $PORT` 会输出地址。')), null);
  assert.equal(stepProblem(cloze('`$|0\\rangle$ 经过 ___ 变成 $|1\\rangle$`', ['`$|1\\rangle$`'], ['`$H$`'])), null);
  assert.equal(stepProblem(cloze('预算 $50，算式 $x + 1$ 的结果是 ___。')), null);
  assert.equal(stepProblem({ kind: 'judge', statement: '状态 $\\frac{1$ 不合法', answer: false, explain }), '公式格式有误');
  assert.equal(stepProblem({ kind: 'judge', statement: '把 $\\frac{1}{2} 平方', answer: false, explain }), '公式格式有误');
  assert.equal(stepProblem({ kind: 'judge', statement: '把处于 `$\\frac{2}{\\sqrt{5}}|0\\rangle - \\frac{1}{\\sqrt{5}}|1\\rangle$` 的量子比特测一次并得到 `1`。', answer: false, explain }), null);
});

test('导入：重复知识点或章节 id 不能导入', () => {
  const valid = Course.parse(JSON.parse(readFileSync('examples/quantum-101.json', 'utf8')));
  const dupConcept = structuredClone(valid);
  dupConcept.modules[1].concepts[0].id = dupConcept.modules[0].concepts[0].id;
  assert.throws(() => importCopy(dupConcept), /重复/);
  const dupModule = structuredClone(valid);
  dupModule.modules[1].id = dupModule.modules[0].id;
  assert.throws(() => importCopy(dupModule), /无效/);
  const blankId = structuredClone(valid);
  blankId.modules[0].concepts[0].id = '   ';
  assert.throws(() => importCopy(blankId), /无效/);
});

test('改图与现出第 1 级并发：不覆盖新出的题，改图期间拒绝新发起第 1 级出题', async () => {
  const mod = (concepts: Module['concepts']): Module => ({ id: 'module-1', name: '一', objective: '', concepts });
  let stored: Course = {
    ...course([mod([concept('a'), concept('b')])]),
    id: 'race-course',
    build: { phase: 'draft', message: '' },
  };
  const chat: { role: 'user' | 'agent'; text: string }[] = [];
  let releaseLesson!: () => void;
  let releaseOutline!: () => void;
  const lessonReady = new Promise<void>(r => { releaseLesson = r; });
  const outlineReady = new Promise<void>(r => { releaseOutline = r; });
  let outlineStarted!: () => void;
  const waitOutline = new Promise<void>(r => { outlineStarted = r; });
  const steps: Step[] = [
    { kind: 'card', title: 't', body: 'b' },
    { kind: 'judge', statement: 's1', answer: true, explain },
    { kind: 'judge', statement: 's2', answer: false, explain },
    { kind: 'judge', statement: 's3', answer: true, explain },
  ];
  const t = makeTutor({
    concurrency: 1,
    load: async id => (id === stored.id ? structuredClone(stored) : null),
    save: async c => { stored = structuredClone(c); },
    loadChat: async () => [...chat],
    appendChat: async (_id, ...m) => { chat.push(...m); },
    loadLevels: async () => null,
    saveLevels: async () => {},
    generate: async ({ instructions, schema }) => {
      if (instructions.includes('互动微课设计师')) {
        await lessonReady;
        return schema.parse({ steps });
      }
      if (instructions.includes('审题老师')) return schema.parse({ answers: [true, false, true] });
      if (instructions.includes('画图') || instructions.includes('核对') || instructions.includes('配图')) return schema.parse({ figures: [], skipped: [] });
      if (instructions.includes('学习向导')) return schema.parse({ action: 'outline', reply: '好', topic: 't', audience: '' });
      if (instructions.includes('课程架构师')) {
        outlineStarted();
        await outlineReady;
        return schema.parse({
          title: '改后', subtitle: '',
          modules: [{
            name: '一', objective: '',
            concepts: [
              { id: 'a', name: 'a', type: 'concept', summary: '', prereqs: [], keywords: [] },
              { id: 'b', name: 'b', type: 'concept', summary: '', prereqs: [], keywords: [] },
              { id: 'c', name: 'c', type: 'concept', summary: '', prereqs: [], keywords: [] },
            ],
          }],
        });
      }
      throw new Error('unexpected prompt: ' + instructions.slice(0, 40));
    },
  });
  // 先启动第 1 级出题，再启动改图
  const making = t.level(structuredClone(stored), 'a', 1);
  t.startTurn(stored.id, { role: 'user', text: '加一个知识点 c' });
  await waitOutline;
  // 改图期间再触发未出题的第 1 级必须被拦截
  await assert.rejects(t.level(structuredClone(stored), 'b', 1), /知识图修改中/);
  // 让第 1 级先出完落盘，再让改图落盘
  releaseLesson();
  await making;
  assert.ok(allConcepts(stored).find(c => c.id === 'a')?.lesson?.length, '出题先落盘');
  releaseOutline();
  while (t.thinking(stored.id)) await new Promise(r => setTimeout(r, 5));
  assert.equal(allConcepts(stored).map(c => c.id).join(','), 'a,b,c');
  assert.ok(allConcepts(stored).find(c => c.id === 'a')?.lesson?.length, '改图完成后仍保留新出的第 1 级题目');
});
