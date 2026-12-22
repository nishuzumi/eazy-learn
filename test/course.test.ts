import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { allConcepts, cleanPrereqs, Course, stepProblem, type Module, type Step } from '../shared/course.ts';
import { layoutTree } from '../src/layout.ts';
import { streak } from '../src/progress.ts';

const explain = '';
const concept = (id: string, prereqs: string[] = []) => ({ id, name: id, type: 'concept' as const, summary: '', prereqs, keywords: [] });

test('内置课程都有效，每道题都有解', () => {
  for (const f of readdirSync('data/courses').filter(f => f.endsWith('.json'))) {
    const course = Course.parse(JSON.parse(readFileSync(`data/courses/${f}`, 'utf8')));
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

test('果子不会重叠或长出画面', () => {
  for (const width of [340, 820]) {
    for (const n of [1, 2, 3, 4]) {
      const modules: Module[] = [0, 1, 2].map(i => ({ id: `m${i}`, name: '', objective: '', concepts: Array.from({ length: n }, (_, k) => concept(`${i}-${k}`)) }));
      const pts = [...layoutTree(modules, width).fruits.values()];
      assert.equal(pts.length, n * 3);
      for (const [i, p] of pts.entries()) {
        assert.ok(p.x >= 26 && p.x <= width - 26);
        for (const q of pts.slice(i + 1)) assert.ok(Math.hypot(p.x - q.x, p.y - q.y) > 60, `${width}/${n}`);
      }
    }
  }
});

test('连续天数：今天没学不算断，昨天也没学才算断', () => {
  const now = new Date(2026, 2, 1, 9);
  assert.equal(streak(['2026-2-27', '2026-2-28'], now), 2);
  assert.equal(streak(['2026-2-28', '2026-3-1'], now), 2);
  assert.equal(streak(['2026-2-27'], now), 0);
});
