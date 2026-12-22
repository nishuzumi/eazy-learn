import { useSyncExternalStore } from 'react';
import { allConcepts, LEVELS, type Concept, type Course } from '../shared/course.ts';

/** 学习进度和课程文件分开，所以分享课程不会带上进度。浏览器里留一份，再同步到本机文件（本地版）或学习者自己的私有数据（云端版）。 */
/** levels：每一级最好的首次答对率，学到第几级就有几项；accuracy 是它们的平均。没有 levels 的旧记录算学完第 1 级。
 * done 只表示做过题；三级全过才算通关。没通关但主动跳过的，pass 为真。 */
type Mark = { state: 'done' | 'skipped'; accuracy?: number; levels?: number[]; pass?: boolean };
export type Store = { marks: Record<string, Record<string, Mark>>; xp: number; days: string[] };

const KEY = 'shixue:progress:v1';
const EMPTY: Store = { marks: {}, xp: 0, days: [] };

function read(): Store {
  try {
    return { ...EMPTY, ...JSON.parse(localStorage.getItem(KEY) ?? '{}') };
  } catch {
    return EMPTY;
  }
}

let store = read();
const listeners = new Set<() => void>();

function update(next: Store) {
  store = next;
  try {
    localStorage.setItem(KEY, JSON.stringify(store));
  } catch {
    // 隐私模式下写不进去：本次会话内仍然有效。
  }
  listeners.forEach(f => f());
  push?.(store);
}

let push: ((s: Store) => void) | undefined;

export const levelsOf = (m?: Mark): number[] => (m?.state === 'done' ? m.levels ?? [m.accuracy ?? 0] : []);
/** 主动跳过了：不用通关也放行。 */
const released = (m?: Mark) => m?.state === 'skipped' || !!m?.pass;
/** 两组成绩逐级取最好的，合成一条「学会了」的记录。 */
function passed(a: number[], b: number[], pass: boolean): Mark {
  const levels = Array.from({ length: Math.max(a.length, b.length) }, (_, i) => Math.max(a[i] ?? 0, b[i] ?? 0));
  return { state: 'done', levels, accuracy: Math.round(levels.reduce((x, y) => x + y, 0) / levels.length), ...(pass && { pass }) };
}

/** 合并两份进度：学会的优先于跳过的，不丢任何一边。 */
export function merge(a: Store, b: Store): Store {
  const marks: Store['marks'] = { ...a.marks };
  for (const [course, theirs] of Object.entries(b.marks)) {
    const mine = { ...marks[course] };
    for (const [id, m] of Object.entries(theirs)) {
      if (mine[id]?.state !== 'done') mine[id] = m.state === 'done' && released(mine[id]) ? { ...m, pass: true } : m;
      else if (m.state === 'done') mine[id] = passed(levelsOf(mine[id]), levelsOf(m), released(mine[id]) || released(m));
    }
    marks[course] = mine;
  }
  return { marks, xp: Math.max(a.xp, b.xp), days: [...new Set([...a.days, ...b.days])] };
}

/** 接上远端：先合并已有进度，之后每次变化都推过去。 */
export function connect(remote: Partial<Store> | undefined, send: (s: Store) => void) {
  push = send;
  update(merge(store, { ...EMPTY, ...remote }));
}

const subscribe = (f: () => void) => {
  listeners.add(f);
  return () => void listeners.delete(f);
};
export const useProgress = () => useSyncExternalStore(subscribe, () => store);

function setMarks(courseId: string, change: (m: Record<string, Mark>) => void, extra: Partial<Store> = {}) {
  const marks = { ...store.marks[courseId] };
  change(marks);
  update({ ...store, ...extra, marks: { ...store.marks, [courseId]: marks } });
}

const dayKey = (d: Date) => `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;

export function finish(courseId: string, conceptId: string, level: number, accuracy: number, xp: number) {
  const today = dayKey(new Date());
  setMarks(courseId, m => void (m[conceptId] = passed(levelsOf(m[conceptId]), Object.assign(Array(level).fill(0), { [level - 1]: accuracy }), released(m[conceptId]))), {
    xp: store.xp + xp,
    days: store.days.includes(today) ? store.days : [...store.days, today],
  });
}

export const skip = (courseId: string, ids: string[]) =>
  setMarks(courseId, m => ids.forEach(id => (m[id] = m[id] ? { ...m[id], pass: true } : { state: 'skipped' })));

export const unskip = (courseId: string, ids: string[]) =>
  setMarks(courseId, m => ids.forEach(id => {
    if (m[id]?.state === 'skipped') delete m[id];
    else if (m[id]) m[id] = { ...m[id], pass: undefined };
  }));

/** 连续学习天数；今天还没学时，从昨天算起，不算断。 */
export function streak(days: string[], now = new Date()): number {
  const d = new Date(now);
  if (!days.includes(dayKey(d))) d.setDate(d.getDate() - 1);
  let n = 0;
  for (; days.includes(dayKey(d)); d.setDate(d.getDate() - 1)) n++;
  return n;
}

export type FruitState = 'done' | 'skipped' | 'open' | 'far';

export const STATE_NAME: Record<FruitState, string> = { done: '已通关', skipped: '已跳过', open: '正在闯', far: '未解锁' };

/** 评级和它的最低首次答对率。 */
export const GRADES = [['S', 95], ['A', 80], ['B', 60], ['C', 0]] as const;
export const gradeOf = (accuracy?: number) => (accuracy === undefined ? null : GRADES.find(([, min]) => accuracy >= min)![0]);

/** 整门课的评级：已学会的知识点首次答对率的平均。还有没学也没跳过的，就只是暂评。 */
export function courseGrade(p: Store, course: Course) {
  const marks = p.marks[course.id] ?? {};
  const all = allConcepts(course);
  const scores = all.flatMap(c => (marks[c.id]?.state === 'done' ? [marks[c.id].accuracy ?? 0] : []));
  if (!scores.length) return null;
  const accuracy = Math.round(scores.reduce((a, b) => a + b, 0) / scores.length);
  return { letter: gradeOf(accuracy)!, accuracy, complete: all.every(c => ['done', 'skipped'].includes(fruitState(p, course, c))) };
}

/** 要过几级才算通关。没有 Claude 可用时出不了后两级，过第 1 级就算。 */
let need: number = LEVELS.length;
export function setNeed(n: number) {
  if (n === need) return;
  need = n;
  store = { ...store };
  listeners.forEach(f => f());
}
export const levelsNeeded = () => need;

const cleared = (m?: Mark) => levelsOf(m).length >= need;

/** 学习是一条直线：正在闯的是第一个没通关也没跳过的，它后面的都锁着。 */
export const nextConcept = (p: Store, course: Course) =>
  allConcepts(course).find(c => { const m = p.marks[course.id]?.[c.id]; return !cleared(m) && !released(m); });

export function fruitState(p: Store, course: Course, c: Concept): FruitState {
  const m = p.marks[course.id]?.[c.id];
  if (cleared(m)) return 'done';
  if (released(m)) return 'skipped';
  return nextConcept(p, course)?.id === c.id ? 'open' : 'far';
}

/** 接下来该做哪一关的第几级。from 是刚做完的那关：没通关就接着升级，通关了才往前走。 */
export function nextStep(p: Store, course: Course, from?: Concept): { concept: Concept; level: number } | null {
  const done = (c: Concept) => levelsOf(p.marks[course.id]?.[c.id]).length;
  const own = from && done(from) < need && fruitState(p, course, from) !== 'far' ? from : undefined;
  const concept = own ?? nextConcept(p, course) ?? nextUpgrade(p, course);
  return concept ? { concept, level: done(concept) + 1 } : null;
}

/** id 这一关通关之后，会轮到哪一关。 */
export const conceptAfter = (p: Store, course: Course, id: string) =>
  nextConcept({ ...p, marks: { ...p.marks, [course.id]: { ...p.marks[course.id], [id]: { state: 'skipped' } } } }, course);

/** 整条路走完后，跳过的关里做过一部分、还能升级的：先补等级最低的。 */
export function nextUpgrade(p: Store, course: Course) {
  const at = (c: Concept) => levelsOf(p.marks[course.id]?.[c.id]).length;
  return allConcepts(course).filter(c => at(c) > 0 && at(c) < need).sort((a, b) => at(a) - at(b))[0];
}

export const counts = (p: Store, course: Course) => {
  const all = allConcepts(course).map(c => fruitState(p, course, c));
  return {
    total: all.length,
    levels: allConcepts(course).reduce((n, c) => n + levelsOf(p.marks[course.id]?.[c.id]).length, 0),
    done: all.filter(s => s === 'done').length,
    skipped: all.filter(s => s === 'skipped').length,
  };
};
