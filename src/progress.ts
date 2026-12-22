import { useSyncExternalStore } from 'react';
import { allConcepts, type Concept, type Course } from '../shared/course.ts';

/** 学习进度和课程文件分开，所以分享课程不会带上进度。存在浏览器里；云端版还会同步到学习者自己的私有数据。 */
type Mark = { state: 'done' | 'skipped'; accuracy?: number };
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

/** 合并两份进度：学会的优先于跳过的，不丢任何一边。 */
export function merge(a: Store, b: Store): Store {
  const marks: Store['marks'] = { ...a.marks };
  for (const [course, theirs] of Object.entries(b.marks)) {
    const mine = { ...marks[course] };
    for (const [id, m] of Object.entries(theirs)) {
      if (mine[id]?.state !== 'done') mine[id] = m;
      else if (m.state === 'done') mine[id] = { state: 'done', accuracy: Math.max(mine[id].accuracy ?? 0, m.accuracy ?? 0) };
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

export function finish(courseId: string, conceptId: string, accuracy: number, xp: number) {
  const today = dayKey(new Date());
  setMarks(courseId, m => void (m[conceptId] = { state: 'done', accuracy: Math.max(accuracy, m[conceptId]?.accuracy ?? 0) }), {
    xp: store.xp + xp,
    days: store.days.includes(today) ? store.days : [...store.days, today],
  });
}

export const skip = (courseId: string, ids: string[]) =>
  setMarks(courseId, m => ids.forEach(id => (m[id] ??= { state: 'skipped' })));

export const unskip = (courseId: string, ids: string[]) =>
  setMarks(courseId, m => ids.forEach(id => m[id]?.state === 'skipped' && delete m[id]));

/** 连续学习天数；今天还没学时，从昨天算起，不算断。 */
export function streak(days: string[], now = new Date()): number {
  const d = new Date(now);
  if (!days.includes(dayKey(d))) d.setDate(d.getDate() - 1);
  let n = 0;
  for (; days.includes(dayKey(d)); d.setDate(d.getDate() - 1)) n++;
  return n;
}

export type FruitState = 'done' | 'skipped' | 'open' | 'far';

export const STATE_NAME: Record<FruitState, string> = { done: '已学会', skipped: '已跳过', open: '可以学', far: '前置未学' };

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
  return { letter: gradeOf(accuracy)!, accuracy, complete: all.every(c => marks[c.id]) };
}

/** open：先修都已掌握或跳过；far：还有先修没学（仍然可以直接学）。 */
export function fruitState(p: Store, course: Course, c: Concept): FruitState {
  const marks = p.marks[course.id] ?? {};
  return marks[c.id]?.state ?? (c.prereqs.every(id => marks[id]) ? 'open' : 'far');
}

export const nextConcept = (p: Store, course: Course) =>
  allConcepts(course).find(c => fruitState(p, course, c) === 'open');

export const counts = (p: Store, course: Course) => {
  const all = allConcepts(course).map(c => fruitState(p, course, c));
  return {
    total: all.length,
    done: all.filter(s => s === 'done').length,
    skipped: all.filter(s => s === 'skipped').length,
  };
};
