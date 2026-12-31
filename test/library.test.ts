import assert from 'node:assert/strict';
import { test } from 'node:test';
import { allConcepts, Course, masterOf, outlineOf, stampOf, type Concept, type Learned } from '../shared/course.ts';
import { byCourse, coursesOf, entries, recall, search, sourceOf, terms, twins, type Shelf } from '../shared/library.ts';
import { createTutor, importCopy } from '../shared/tutor.ts';
import { connect, daysLeft, echo, finish } from '../src/progress.ts';

const point = (id: string, name = id, summary = `${name}的说明`, learned?: Learned): Concept => ({ id, name, type: 'concept', summary, prereqs: [], keywords: [{ term: `${name}术语`, def: '解释' }], ...(learned && { learned }) });
const course = (id: string, concepts: Concept[], createdAt = '2026-01-01'): Course => ({
  format: 'shixue-course@1', id, title: `课程${id}`, subtitle: '', topic: id, audience: '', createdAt, outlineBy: 'agent',
  modules: [{ id: 'm', name: '章', objective: '', concepts }], build: { phase: 'draft', message: '' },
});
const link = (c: Course, concept: Concept, off?: Learned['off']): Learned => ({ course: c.id, concept: concept.id, of: stampOf(concept), ...(off && { off }) });
const done = { levels: [90] };

test('知识库：只收学过的，同一件事合成一条；原课删了、改了就断开', () => {
  const x = point('x', '节拍');
  const a = course('aaa', [x, point('y'), point('z')]);
  const b = course('bbb', [point('x2', '拍子', '另一种说法', link(a, x)), point('x3', '节拍二', '同课同源', link(a, x)), point('w')]);
  const shelf: Shelf = { courses: [b, a], marks: { aaa: { x: done, z: {} }, bbb: { x2: { levels: [80, 85] }, x3: done, w: done } } };
  const all = entries(shelf);
  assert.deepEqual(all.map(e => [e.main.concept.id, e.places.map(p => `${p.course.id}/${p.level}`)]), [['x', ['aaa/1', 'bbb/2', 'bbb/1']], ['w', ['bbb/1']]], '没学的、跳过的不收');
  assert.deepEqual(twins(shelf, 'aaa', 'x').map(p => p.concept.id), ['x2', 'x3'], '两边都认得对方');
  assert.deepEqual(twins(shelf, 'bbb', 'x2').map(p => p.concept.id), ['x'], '同课里的不互相算 twin');

  const linked = allConcepts(b)[0];
  assert.equal(sourceOf(shelf, linked)?.concept.id, 'x');
  assert.equal(sourceOf({ ...shelf, courses: [b] }, linked), undefined, '原课删了');
  assert.deepEqual(entries({ ...shelf, courses: [b] }).map(e => e.main.concept.id), ['x2', 'x3', 'w'], '在这门课学过的还在');
  assert.equal(sourceOf({ ...shelf, marks: {} }, linked), undefined, '没学过');
  assert.equal(sourceOf({ ...shelf, courses: [course('aaa', [point('x', '节拍', '改成讲别的了')])] }, linked), undefined, '原知识点改了');
  assert.equal(sourceOf(shelf, { ...linked, learned: { ...linked.learned!, off: 'no' } }), undefined, '取消过标记');
});

test('词条：只收学过的；几门课里的同一个词合成一条，各处的解释都留着；能搜索', () => {
  const words = (id: string, ...keywords: [string, string][]): Concept => ({ ...point(id), keywords: keywords.map(([term, def]) => ({ term, def })) });
  const a = course('aaa', [words('x', ['ISO 感光度', '感光能力'], ['噪点', '画面里的颗粒']), words('y', ['快门', '开合的帘子'])]);
  const b = course('bbb', [words('z', ['iso感光度', '数字越大越亮'], ['光圈', '进光的孔'], ['光圈', '重复的'])]);
  const all = terms({ courses: [a, b], marks: { aaa: { x: done, y: {} }, bbb: { z: { levels: [80, 85] } } } });
  assert.deepEqual(all.map(t => [t.term, t.at.map(p => `${p.course.id}/${p.level}`), t.related]), [
    ['ISO 感光度', ['aaa/1', 'bbb/2'], ['噪点', '光圈']],
    ['噪点', ['aaa/1'], ['iso感光度']],
    ['光圈', ['bbb/2'], ['iso感光度']],
  ]);
  assert.deepEqual(all[0].at.map(p => p.def), ['感光能力', '数字越大越亮']);
  assert.deepEqual(byCourse(all).map(g => [g.course.id, g.terms.map(t => t.term)]), [['aaa', ['ISO 感光度', '噪点']], ['bbb', ['ISO 感光度', '光圈']]], '讲过的课里都有');
  assert.deepEqual(all.map(coursesOf), [2, 1, 1]);
  assert.deepEqual(search(all, '越亮 课程AAA').map(t => t.term), ['ISO 感光度'], '每一处的内容都能搜到');
  assert.equal(search(all, '越亮 没有的词').length, 0);
});

test('知识库：互相指的对应关系不会卡住，也只算一条', () => {
  const x = point('x'), y = point('y');
  const a = course('aaa', [{ ...x, learned: { course: 'bbb', concept: 'y', of: stampOf(y) } }]);
  const b = course('bbb', [{ ...y, learned: { course: 'aaa', concept: 'x', of: stampOf(x) } }]);
  const shelf = { courses: [a, b], marks: { aaa: { x: done }, bbb: { y: done } } };
  assert.equal(entries(shelf).length, 1);
  assert.deepEqual(twins(shelf, 'aaa', 'x').map(p => p.concept.id), ['y']);
});

test('认出学过的：编造的、没学过的、拿不准的都不收；取消过的不再标；比对失败不影响课程', async () => {
  const old = course('aaa', [point('x'), point('y')]);
  const marks = { aaa: { x: done, y: {} } };
  let pairs: unknown[] = [];
  const prompts: string[] = [];
  const host = { shelf: async () => ({ courses: [old], marks }), generate: async (o: any) => { prompts.push(o.prompt); return o.schema.parse({ pairs }); } };
  const pair = (concept: string, learned: number, same = true) => ({ concept, learned, gap: '无', same });

  const fresh = course('new', [point('p'), point('q'), point('r')]);
  pairs = [pair('p', 1), pair('q', 1, false), pair('r', 2), pair('r', 0), pair('没有', 1)];
  assert.equal(await recall(host, fresh, []), true);
  assert.deepEqual(allConcepts(fresh).map(c => c.learned), [link(old, allConcepts(old)[0]), undefined, undefined]);
  assert.ok(!prompts[0].includes('y的说明'), '没学过的不给模型看');

  // 改了图：没变的沿用，不再问；取消过的即使说法变了也不重新标
  const was = structuredClone(allConcepts(fresh));
  was[1].learned = link(old, allConcepts(old)[0], 'no');
  was[2].learned = link(old, allConcepts(old)[0], 'no');
  const next = course('new', [point('p'), point('q'), point('r', 'r', '换了说法')]);
  pairs = [pair('r', 1), pair('p', 1)];
  await recall(host, next, was);
  assert.deepEqual(allConcepts(next).map(c => c.learned?.off), [undefined, 'no', 'no']);
  assert.ok(!prompts[1].includes('id：p。') && prompts[1].includes('id：r。'));

  const again = course('new', [point('p'), point('s')]);
  assert.equal(await recall({ ...host, generate: async () => { throw new Error('连不上'); } }, again, was), true, '沿用的照样留着');
  assert.ok(allConcepts(again)[0].learned && !allConcepts(again)[1].learned);
  const count = prompts.length;
  assert.equal(await recall({ ...host, shelf: async () => ({ courses: [old], marks: {} }) }, course('new', [point('p')]), []), false);
  assert.equal(prompts.length, count, '什么都没学过就不问模型');
});

test('跨课程复习：建课时标上；出题避开原课的题；取消标记存得住；分享和导入都不带', async () => {
  const x = { ...point('x'), lesson: [{ kind: 'judge' as const, statement: '原课考过这句', answer: true, explain: '' }] };
  const store = new Map([['aaa', course('aaa', [x])], ['new', { ...course('new', []), modules: [] }]]);
  let paper = '';
  const t = createTutor({
    generate: async (o: any) => {
      if (o.instructions.includes('决定 action')) return { action: 'outline', reply: '', topic: 't', audience: '' };
      if (o.instructions.includes('你是课程顾问')) return { pairs: [{ concept: 'p', learned: 1, gap: '无', same: true }] };
      if (o.instructions.includes('你是出题老师')) { paper = o.prompt; return { parts: [{ concept: 'p', steps: [1, 2, 3].map(n => ({ kind: 'judge', statement: `新题 ${n}`, answer: true, explain: '' })) }] }; }
      return { title: 't', subtitle: '', modules: [{ name: 'm', objective: '', concepts: [point('p')] }] };
    },
    load: async (id: string) => structuredClone(store.get(id) ?? null), save: async (c: Course) => void store.set(c.id, structuredClone(c)),
    loadChat: async () => [], appendChat: async () => {}, loadLevels: async () => null, saveLevels: async () => {}, concurrency: 1,
    shelf: async () => ({ courses: [...store.values()], marks: { aaa: { x: done } } }),
  } as any);
  t.startTurn('new', { role: 'user', text: 'x' });
  while (t.thinking('new')) await new Promise(r => setTimeout(r, 2));
  const made = Course.parse(store.get('new'));
  assert.deepEqual(allConcepts(made)[0].learned, link(store.get('aaa')!, x));

  await t.exam(made, ['p']);
  assert.ok(paper.includes('原课考过这句'));

  for (const out of [outlineOf(made, 'x'), masterOf(made, {}), importCopy(made), await t.forOthers(made, {})]) assert.ok(!JSON.stringify(out).includes('"learned"'));

  await t.unlearn('new', 'p', 'no');
  assert.equal(allConcepts(store.get('new')!)[0].learned?.off, 'no');
  await assert.rejects(t.unlearn('aaa', 'x', 'no'));
});

test('跨课程复习：别的课里的复习时间一起改，等级和经验不动', () => {
  let p: any;
  connect({}, s => { p = s; });
  finish('echo', 'x', 1, 100, 5);
  const now = Date.now();
  p.memory.echo.x = { at: now - 4 * 86_400_000, h: 4 };
  connect(p, s => { p = s; });
  const before = JSON.stringify([p.marks, p.xp]);
  echo([{ course: 'echo', id: 'x', good: true }]);
  assert.equal(p.memory.echo.x.h, 8);
  assert.equal(daysLeft(p, 'echo', 'x', now), 8);
  echo([{ course: 'echo', id: 'x', good: false }]);
  assert.equal(p.memory.echo.x.h, 4);
  assert.equal(JSON.stringify([p.marks, p.xp]), before);
});
