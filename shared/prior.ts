import { allConcepts, EXAM_MAX, PASS, type Concept, type Course } from './course.ts';

/**
 * 前置摸底：从较难的前置测起，答对了，它依赖的更基础的前置就当作会了，不再测。
 * 题目、及格线和放行都用跳关测试的，这里只决定测哪些、按什么顺序、下一题是哪道。
 */

/** 要测的前置，难的在前。课程里先修总排在前面，倒过来就是从难到易。todo 判断还需不需要测。 */
export const toProbe = (course: Course, todo: (c: Concept) => boolean): string[] =>
  allConcepts(course).filter(c => c.prior && todo(c)).map(c => c.id).reverse();

/** 一份测试考不下时分成几份，每份差不多多。 */
export function split(ids: string[]): string[][] {
  const n = Math.ceil(ids.length / EXAM_MAX);
  return Array.from({ length: n }, (_, i) => ids.slice(Math.round((i * ids.length) / n), Math.round(((i + 1) * ids.length) / n)));
}

/** 学会它要先会的所有知识点，包括间接的。 */
function basesOf(course: Course, id: string): Set<string> {
  const all = new Map(allConcepts(course).map(c => [c.id, c.prereqs]));
  const found = new Set<string>();
  const walk = (x: string) => { for (const p of all.get(x) ?? []) if (!found.has(p)) { found.add(p); walk(p); } };
  walk(id);
  return found;
}

/** 答到第 at 题（从 0 数，-1 是还没开始）时的结果。owners 是各题考的知识点，难的在前；missed 是答错的题号。
 * passed 是考过的，known 是由此推断会的，failed 是没过的；next 是下一题，考完了就是题目总数。
 * 一个知识点只要不可能及格了，剩下的题就不考。 */
export function probe(course: Course, owners: string[], missed: number[], at: number) {
  const passed: string[] = [], failed: string[] = [];
  const known = new Set<string>();
  const right = new Map<string, number>(), wrong = new Map<string, number>();
  const total = (id: string) => owners.filter(o => o === id).length;
  let next = owners.length;
  for (const [i, id] of owners.entries()) {
    if (known.has(id) || failed.includes(id)) continue;
    if (i > at) { next = i; break; }
    const tally = missed.includes(i) ? wrong : right;
    tally.set(id, (tally.get(id) ?? 0) + 1);
    const n = total(id);
    if ((1 - (wrong.get(id) ?? 0) / n) * 100 < PASS) failed.push(id);
    else if ((right.get(id) ?? 0) + (wrong.get(id) ?? 0) === n) {
      passed.push(id);
      for (const b of basesOf(course, id)) known.add(b);
    }
  }
  const score = (id: string) => ({ id, accuracy: Math.round(((right.get(id) ?? 0) / total(id)) * 100) });
  return { next, passed: passed.map(score), known: [...known].filter(id => !passed.includes(id)), failed: failed.map(score) };
}
