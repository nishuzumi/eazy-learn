import { useSyncExternalStore } from 'react';
import { allConcepts, LEVELS, PASS, type Again, type Concept, type Course } from '../shared/course.ts';
import { t } from '../shared/i18n/index.ts';

/** 学习进度和课程文件分开，所以分享课程不会带上进度。浏览器里留一份，再同步到本机文件（本地版）或学习者自己的私有数据（云端版）。 */
/** levels：每一级最好的首次答对率，学到第几级就有几项；accuracy 是它们的平均。
 * done 只表示做过题；三级全过才算通关。没通关但主动跳过的，pass 为真。 */
type Mark = { state: 'done' | 'skipped'; accuracy?: number; levels?: number[]; pass?: boolean };
/** 记得有多牢：at 是上次练的时间，h 是大约过几天会快忘。 */
export type Memory = { at: number; h: number };
/** again：没过及格线、等着重考的，按课程和知识点记。 */
export type Store = { marks: Record<string, Record<string, Mark>>; again?: Record<string, Record<string, Again>>; memory?: Record<string, Record<string, Memory>>; xp: number; days: string[] };

const KEY = 'shixue:progress:v1';
const OWNER = `${KEY}-owner`;
const CARRY = 'shixue:carry';
const EMPTY: Store = { marks: {}, xp: 0, days: [] };

function readRaw(): string | null {
  try {
    return localStorage.getItem(KEY);
  } catch {
    return null;
  }
}

function read(): Store {
  try {
    return { ...EMPTY, ...JSON.parse(localStorage.getItem(KEY) ?? '{}') };
  } catch {
    return EMPTY;
  }
}

let lastRaw = readRaw();
let store = read();
const listeners = new Set<() => void>();
let push: ((s: Store) => void) | undefined;
let saving = true;
/** 网站版已登录时绑定当前页面的归属账号；本地版和未登录为 undefined。 */
let owner: string | undefined;
let reloading = false;

function parseStore(raw: string | null): Store | null {
  if (!raw) return null;
  try {
    return { ...EMPTY, ...JSON.parse(raw) };
  } catch {
    return null;
  }
}

/** 读浏览器里当前记录的账号归属；隐私模式等无法访问 localStorage 时返回 undefined。 */
function readOwner(): string | null | undefined {
  try {
    return localStorage.getItem(OWNER);
  } catch {
    return undefined;
  }
}

/** 网站版换号或退出后，旧标签页立即停写停推并刷新，防止旧账号进度混进新账号。 */
function stopStaleOwner() {
  saving = false;
  push = undefined;
  if (!reloading && typeof location === 'object' && typeof location.reload === 'function') {
    reloading = true;
    location.reload();
  }
}

function ownerMismatch(): boolean {
  if (owner === undefined) return false;
  const current = readOwner();
  if (current === undefined || current === owner) return false;
  stopStaleOwner();
  return true;
}

/** 同浏览器另一标签页取消跳过时（prev 里已跳过，incoming 里不再跳过），同步撤销本页内存里的跳过标记，其余成绩照常合并。 */
function applyLocalUnskip(base: Store, prev: Store | null, incoming: Store): Store {
  if (!prev) return base;
  let marks = base.marks;
  for (const [course, was] of Object.entries(prev.marks)) {
    const cur = marks[course];
    if (!cur) continue;
    let next: Record<string, Mark> | undefined;
    for (const [id, old] of Object.entries(was)) {
      if (!released(old) || released(incoming.marks[course]?.[id]) || !released(cur[id])) continue;
      next ??= { ...cur };
      if (next[id].state === 'skipped') delete next[id];
      else {
        const { pass: _, ...rest } = next[id];
        next[id] = rest;
      }
    }
    if (next) marks = { ...marks, [course]: next };
  }
  return marks === base.marks ? base : { ...base, marks };
}

function update(next: Store) {
  if (ownerMismatch()) return;
  store = next;
  if (saving) try {
    const raw = JSON.stringify(store);
    localStorage.setItem(KEY, raw);
    lastRaw = raw;
  } catch {
    // 隐私模式下写不进去：本次会话内仍然有效。
  }
  listeners.forEach(f => f());
  push?.(store);
}

/** 写之前如果别的标签页已经改过本地存储，先合并进来，避免覆盖对方的进度。 */
function syncLocal() {
  if (!saving || ownerMismatch()) return;
  const raw = readRaw();
  if (raw === null || raw === lastRaw) return;
  const prev = parseStore(lastRaw);
  lastRaw = raw;
  const incoming = parseStore(raw);
  if (!incoming) return;
  store = merge(applyLocalUnskip(store, prev, incoming), incoming);
}

if (typeof addEventListener === 'function') {
  addEventListener('storage', e => {
    if (e.key === OWNER) {
      if (owner !== undefined && e.newValue !== owner) stopStaleOwner();
      return;
    }
    if (e.key === null) {
      ownerMismatch();
      return;
    }
    if (!saving || e.key !== KEY) return;
    if (ownerMismatch()) return;
    const prev = parseStore(e.oldValue ?? lastRaw);
    lastRaw = e.newValue;
    const incoming = parseStore(e.newValue);
    if (!incoming) return;
    const merged = merge(applyLocalUnskip(store, prev, incoming), incoming);
    const mergedRaw = JSON.stringify(merged);
    if (mergedRaw === JSON.stringify(store)) return;
    if (mergedRaw === JSON.stringify(merge(incoming, incoming))) {
      store = merged;
      listeners.forEach(f => f());
    } else {
      update(merged);
    }
  });
}

/** 网站版没登录：进度从零开始，只在内存里，刷新就没了。浏览器里已存的不读也不动，可能是谁登录过期前还没同步的。 */
export function memoryOnly() {
  owner = undefined;
  saving = false;
  push = undefined;
  // 切换语言要重新加载页面，进度带过去；自己刷新的不留
  let kept: Store | undefined;
  try {
    kept = JSON.parse(sessionStorage.getItem(CARRY) ?? 'null') ?? undefined;
    sessionStorage.removeItem(CARRY);
    addEventListener('langswitch', () => sessionStorage.setItem(CARRY, JSON.stringify(store)));
  } catch { /* 浏览器不给存，就从零开始 */ }
  update(kept ?? EMPTY);
}

// 要用 function：文件一加载就会读进度，那时 const 还没有值
export function levelsOf(m?: Mark): number[] {
  return m?.levels ?? [];
}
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
  // 重考取考得更靠后的；另一边已经过了那一级，就不用再考
  const again: Record<string, Record<string, Again>> = {};
  for (const side of [a, b])
    for (const [course, items] of Object.entries(side.again ?? {}))
      for (const [id, x] of Object.entries(items)) {
        const old = again[course]?.[id];
        if (levelsOf(marks[course]?.[id]).length >= x.level || (old && (old.level - x.level || old.n - x.n) >= 0)) continue;
        (again[course] ??= {})[id] = x;
      }
  // 记忆取最近练过的那一次
  const memory: Record<string, Record<string, Memory>> = {};
  for (const side of [a, b])
    for (const [course, items] of Object.entries(side.memory ?? {}))
      for (const [id, x] of Object.entries(items)) {
        const old = memory[course]?.[id];
        if (!old || x.at > old.at || (x.at === old.at && x.h > old.h)) (memory[course] ??= {})[id] = x;
      }
  return { marks, again, memory, xp: Math.max(a.xp, b.xp), days: [...new Set([...a.days, ...b.days])] };
}

/** 接上远端：先合并已有进度，之后每次变化都推过去。 */
export function connect(remote: Partial<Store> | undefined, send: (s: Store) => void) {
  if (ownerMismatch()) return;
  push = send;
  update(merge(store, { ...EMPTY, ...remote }));
}

/** 并进另一份进度，比如别的设备刚存的，或导入的备份。 */
export const absorb = (other: Partial<Store>) => {
  if (ownerMismatch()) return;
  update(merge(store, { ...EMPTY, ...other }));
};

/** 网站版：这个浏览器里的进度属于谁。换了人就清空，免得并进别人的账号；传 null 是退出登录。 */
export function belongTo(uid: string | null) {
  owner = uid ?? undefined;
  try {
    if (uid) {
      saving = true;
      reloading = false;
      if (localStorage.getItem(OWNER) !== uid) {
        // 先更新归属再清旧进度，免得旧标签页先收到进度变更时看到的还是旧归属
        localStorage.setItem(OWNER, uid);
        push = undefined;
        update(EMPTY);
      }
    } else {
      saving = false;
      push = undefined;
      localStorage.removeItem(OWNER);
      localStorage.removeItem(KEY);
      lastRaw = null;
      store = EMPTY;
      listeners.forEach(f => f());
    }
  } catch {
    // 隐私模式下本来就没存
  }
}

const subscribe = (f: () => void) => {
  listeners.add(f);
  return () => void listeners.delete(f);
};
/** 一门课的成绩。 */
export const marksOf = (courseId: string) => store.marks[courseId] ?? {};
export const useProgress = () => useSyncExternalStore(subscribe, () => store);

function setMarks(courseId: string, change: (m: Record<string, Mark>) => void, extra: Partial<Store> = {}) {
  const marks = { ...store.marks[courseId] };
  change(marks);
  update({ ...store, ...extra, marks: { ...store.marks, [courseId]: marks } });
}

/** 第几天，按本地日历算：晚上学的，第二天早上就算隔了一天。 */
function dayNo(at: number) {
  const d = new Date(at);
  return Math.round(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86_400_000);
}

/** 跳关测试考过的，说明早就会，第一次复习晚一点。 */
const KNOWN = 3;
/** 练过一次之后记得有多牢。快忘的时候还答得出，间隔翻倍；隔得更久也答得出，最多三倍；当天反复练不会拉长。答错减半。 */
export function practiced(old: Memory | undefined, good: boolean, at = Date.now(), first = 1): Memory {
  if (!old) return { at, h: good ? first : 1 };
  const gap = Math.max(0, dayNo(at) - dayNo(old.at));
  return { at, h: good ? Math.min(180, old.h * (1 + Math.min(2, gap / old.h))) : Math.max(1, old.h / 2) };
}
const remember = (courseId: string, items: { id: string; good: boolean }[], first?: number) => {
  const mine = { ...store.memory?.[courseId] };
  for (const { id, good } of items) mine[id] = practiced(mine[id], good, Date.now(), first);
  return { ...store.memory, [courseId]: mine };
};

/** 还有几天该复习；0 或负数就是该复习了。没学过的是 null。 */
export function daysLeft(p: Store, courseId: string, conceptId: string, now = Date.now()): number | null {
  const m = p.memory?.[courseId]?.[conceptId];
  return m && levelsOf(p.marks[courseId]?.[conceptId]).length ? Math.ceil(m.h - (dayNo(now) - dayNo(m.at))) : null;
}

/** 今天该复习的，最容易忘的排前面。 */
export function due(p: Store, course: Course, now = Date.now()): Concept[] {
  const risk = (c: Concept) => { const m = p.memory![course.id][c.id]; return (dayNo(now) - dayNo(m.at)) / m.h; };
  return allConcepts(course).filter(c => (daysLeft(p, course.id, c.id, now) ?? 1) <= 0).sort((a, b) => risk(b) - risk(a));
}

/** 复习完：只改下次复习的时间，不动等级。 */
export function reviewed(courseId: string, scores: { id: string; accuracy: number }[], xp: number) {
  syncLocal();
  const today = dayKey(new Date());
  update({ ...store, memory: remember(courseId, scores.map(s => ({ id: s.id, good: s.accuracy >= PASS }))), xp: store.xp + xp, days: store.days.includes(today) ? store.days : [...store.days, today] });
}

/** 同一件事在别的课里也学过：这边练了，那边的复习时间一起改。经验和等级不动。 */
export function echo(items: { course: string; id: string; good: boolean }[]) {
  if (!items.length) return;
  syncLocal();
  const memory = { ...store.memory };
  for (const { course, id, good } of items) memory[course] = { ...memory[course], [id]: practiced(memory[course]?.[id], good) };
  update({ ...store, memory });
}

const dayKey = (d: Date) => `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;

/** 这一级要是没过、等着重考，给出该考哪套。 */
export const againOf = (p: Store, courseId: string, conceptId: string, level: number): Again | undefined => {
  const x = p.again?.[courseId]?.[conceptId];
  return x?.level === level ? x : undefined;
};

/** 这次没过的话，接下来该考哪套。 */
export const retakeOf = (p: Store, courseId: string, conceptId: string, level: number, missed: number[]): Again =>
  ({ level, n: Math.min(99, (againOf(p, courseId, conceptId, level)?.n ?? 0) + 1), missed });

/** 做完一套题，返回过没过。没到及格线就不升级，只记下要重考；重练已经过了的级不会掉级。 */
export function finish(courseId: string, conceptId: string, level: number, accuracy: number, xp: number, missed: number[] = []): boolean {
  syncLocal();
  const old = store.marks[courseId]?.[conceptId];
  const ok = accuracy >= PASS || levelsOf(old).length >= level;
  const again = { ...store.again?.[courseId] };
  if (!ok) again[conceptId] = retakeOf(store, courseId, conceptId, level, missed);
  else if (again[conceptId]?.level <= level) delete again[conceptId];

  const today = dayKey(new Date());
  setMarks(courseId, m => { if (ok) m[conceptId] = passed(levelsOf(old), Object.assign(Array(level).fill(0), { [level - 1]: accuracy }), released(old)); }, {
    again: { ...store.again, [courseId]: again },
    ...(ok && { memory: remember(courseId, [{ id: conceptId, good: accuracy >= PASS }]) }),
    xp: store.xp + xp,
    days: store.days.includes(today) ? store.days : [...store.days, today],
  });
  return ok;
}

/** 跳关测试交卷：考过的放行并给第 1 级，没考过的原样留着。proven 是本来就学过第 1 级的，一起放行。 */
export function passExam(courseId: string, scores: { id: string; accuracy: number }[], proven: string[], xp: number) {
  syncLocal();
  const today = dayKey(new Date());
  const good = scores.filter(s => s.accuracy >= PASS);
  const again = { ...store.again?.[courseId] };
  for (const { id } of good) if (again[id]?.level === 1) delete again[id];
  setMarks(courseId, m => {
    for (const { id, accuracy } of good) m[id] = passed(levelsOf(m[id]), [accuracy], true);
    for (const id of proven) if (m[id]) m[id] = { ...m[id], pass: true };
  }, { again: { ...store.again, [courseId]: again }, memory: remember(courseId, good.map(s => ({ id: s.id, good: true })), KNOWN), xp: store.xp + xp, days: store.days.includes(today) ? store.days : [...store.days, today] });
}

export const skip = (courseId: string, ids: string[]) => {
  syncLocal();
  setMarks(courseId, m => ids.forEach(id => (m[id] = m[id] ? { ...m[id], pass: true } : { state: 'skipped' })));
};

export const unskip = (courseId: string, ids: string[]) => {
  syncLocal();
  setMarks(courseId, m => ids.forEach(id => {
    if (m[id]?.state === 'skipped') delete m[id];
    else if (m[id]) {
      const { pass: _, ...rest } = m[id];
      m[id] = rest;
    }
  }));
};

export const studiedToday = (days: string[]) => days.includes(dayKey(new Date()));

/** 连续学习天数；今天还没学时，从昨天算起，不算断。 */
export function streak(days: string[], now = new Date()): number {
  const d = new Date(now);
  if (!days.includes(dayKey(d))) d.setDate(d.getDate() - 1);
  let n = 0;
  for (; days.includes(dayKey(d)); d.setDate(d.getDate() - 1)) n++;
  return n;
}

export type FruitState = 'done' | 'skipped' | 'open' | 'far';

export const STATE_NAME: Record<FruitState, string> = { done: t`已通关`, skipped: t`已跳过`, open: t`进行中`, far: t`未解锁` };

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
