/**
 * 云端版的数据层：和 api.ts 导出同样的函数，但没有后端。
 * agent 用打开网页的人自己的 Claude 额度，数据存在网页自带的数据库里。
 *
 *   data/users/<我>/home/courses/<id>  我的课程，只有我能读
 *   data/users/<我>/home/chats/<id>    我和 agent 的对话，只有我能读
 *   data/users/<我>/home/levels/<id>   第 2、3 级的题，一个知识点一份，只有我能读
 *   data/users/<我>/progress           我的学习进度，只有我能读
 *   library/<id>                       课程库，能打开网页的人都能读
 */
import { z } from 'zod';
import example from '../examples/quantum-101.json';
import { allConcepts, Course, type Again, type Listed, type Message, type MoreLevels, type Session } from '../shared/course.ts';
import { coach, type Ask } from '../shared/coach.ts';
import { createTutor, importCopy, newCourse, StopError, type Host } from '../shared/tutor.ts';
import type { SettingsInput, SettingsView } from '../shared/settings.ts';
import type { Example, Status } from './api.ts';
import { draft } from './Chat.tsx';
import { mendTex } from './math.ts';
import { connect, type Store } from './progress.ts';

type Snap = { id: string; exists: boolean; data(): Record<string, unknown> | undefined; metadata: { fromCache: boolean } };
type Doc = { get(): Promise<Snap>; set(d: object): Promise<void>; delete(): Promise<void> };
type Db = { doc(path: string): Doc; collection(path: string): { get(): Promise<{ docs: Snap[] }> } };
type User = { id(): Promise<string | null>; canEdit(): Promise<boolean | null>; can(what: string): Promise<boolean | null> };
type Sample = { json(input: string, o: object): Promise<unknown> };
type Downloads = { save(f: { filename: string; data: string }): Promise<unknown> };
type Hot = { snapshot(f: () => object): void; ready?(f: (d: { draft?: string }) => void): void; data?: { draft?: string } };
declare global {
  interface Window { claude?: { use(name: string): Promise<unknown>; hot?: Hot } }
}

const use = async <T>(name: string) => ((await window.claude?.use(name).catch(() => null)) ?? null) as T | null;

const WHY: Record<string, string> = {
  not_granted: '你还没有允许这个网页使用 Claude。刷新页面后可以重新允许',
  sampling_disabled: '你的账号现在不能在网页里使用 Claude',
  session_expired: '登录过期了，重新登录 Claude 后再试',
  rate_limited: 'Claude 用得太频繁，或者额度到了上限，过一会儿再继续',
  refused: 'Claude 拒绝了这个请求，换个说法试试',
  prompt_too_large: '内容太长了',
  quota_exceeded: '存储空间满了，删掉一些课程再试',
  revoked: '和数据库的连接断开了，刷新页面再试',
};
const STOP = ['not_granted', 'sampling_disabled', 'session_expired', 'rate_limited', 'not_declared', 'capability_disabled'];

/** 平台抛出的是 {code, message}，不是 Error。换成能给人看的话。 */
function explain(e: unknown): Error {
  if (e instanceof Error) return e;
  const code = (e as { code?: string })?.code ?? '';
  const message = WHY[code] ?? '连接出了点问题，稍后再试';
  return STOP.includes(code) ? new StopError(message) : new Error(message);
}
const told = <T>(job: Promise<T>) => job.catch(e => { throw explain(e); });

type Env = { db: Db | null; uid: string | null; sample: Sample | null; status: Status };
const env: Promise<Env> = (async () => {
  const [db, user, sample] = await Promise.all([use<Db>('db'), use<User>('user'), use<Sample>('sample')]);
  const [uid, writes, edits] = user ? await Promise.all([user.id(), user.can('data.write'), user.canEdit()]) : [null, null, null];
  const canCreate = !!(db && uid && sample) && writes !== false;
  return { db, uid, sample, status: { canCreate, canAsk: !!sample, canPublish: canCreate && edits === true } };
})();

const home = async () => {
  const { db, uid } = await env;
  if (!db || !uid) throw new Error('登录 Claude 后才能保存课程');
  return { db, at: `data/users/${uid}/home` };
};

// 本次打开期间以内存为准，每次变化都写进数据库。
const mine = new Map<string, Course>();
const chats = new Map<string, Message[]>();
const library = new Map<string, Course>();
const levels = new Map<string, MoreLevels>();
/** 数据库的 id 只用字母、数字、连字符和下划线。 */
const levelId = (id: string, concept: string) => `${id}--${concept.replace(/[^A-Za-z0-9-]/g, c => `_${c.charCodeAt(0).toString(16)}`)}`;

/** 同一份文档一次只写一个版本；排队时只留最新的。 */
const queue = new Map<string, { next: object | null; done: Promise<void> }>();
function write(db: Db, path: string, value: object): Promise<void> {
  const copy = JSON.parse(JSON.stringify(value));
  const q = queue.get(path);
  if (q) {
    q.next = copy;
    return q.done;
  }
  const slot: { next: object | null; done: Promise<void> } = { next: copy, done: Promise.resolve() };
  queue.set(path, slot);
  slot.done = (async () => {
    try {
      while (slot.next) {
        const now = slot.next;
        slot.next = null;
        await told(db.doc(path).set(now));
      }
    } finally {
      queue.delete(path);
    }
  })();
  return slot.done;
}

const parse = (snap: Snap): Course | null => {
  const c = Course.safeParse(snap.data()?.course);
  if (!c.success) console.warn(`跳过无法读取的课程 ${snap.id}`);
  return c.success ? c.data : null;
};

/** 打开网页时读一次。读失败时下次再试，不把失败当成「没有课程」。 */
let loading: Promise<void> | null = null;
const ready = () => (loading ??= readAll().catch(e => { loading = null; throw e; }));
async function readAll() {
  const { db, uid } = await env;
  if (!db) return;
  const [own, shared, progress] = await told(Promise.all([
    uid ? db.collection(`data/users/${uid}/home/courses`).get() : { docs: [] },
    db.collection('library').get(),
    uid ? db.doc(`data/users/${uid}/progress`).get() : null,
  ]));
  for (const [into, { docs }] of [[mine, own], [library, shared]] as const)
    for (const d of docs) {
      const c = parse(d);
      if (c && !into.has(c.id)) into.set(c.id, c);
    }
  const saved = progress?.data() as Partial<Store> | undefined;
  let last = JSON.stringify(saved);
  if (uid) connect(saved, s => {
    if (JSON.stringify(s) === last) return;
    last = JSON.stringify(s);
    void write(db, `data/users/${uid}/progress`, s).catch(e => console.warn('进度没有同步:', e.message));
  });
}

const host: Host = {
  async generate({ schema, instructions, prompt, onText }) {
    const { sample } = await env;
    if (!sample) throw new StopError('这里用不了 Claude，登录后再试');
    const format = JSON.stringify(z.toJSONSchema(schema));
    const raw = await told(sample.json(
      `${instructions}\n\n---\n${prompt}\n\n---\n只回复一个 JSON 对象，不要任何其他文字。它必须符合这个 JSON Schema：\n${format}`,
      { cache: false, effort: 'low', ...(onText && { onText: ({ text }: { text: string }) => onText(text) }) },
    ));
    const parsed = schema.safeParse(mendTex(raw));
    if (!parsed.success) {
      console.warn('Claude 的回复不合格式:', parsed.error.message, raw);
      throw new Error('Claude 的回复格式不对');
    }
    return parsed.data;
  },
  // 给副本，和从数据库重新读一份的效果一样。
  load: async id => (mine.has(id) ? structuredClone(mine.get(id)!) : null),
  async save(course) {
    const { db, at } = await home();
    mine.set(course.id, structuredClone(course));
    await write(db, `${at}/courses/${course.id}`, { course });
  },
  async loadChat(id) {
    if (!chats.has(id)) {
      const { db, at } = await home();
      const saved = (await told(db.doc(`${at}/chats/${id}`).get())).data()?.messages as Message[] | undefined;
      if (!chats.has(id)) chats.set(id, saved ?? []);
    }
    return chats.get(id)!;
  },
  async appendChat(id, message) {
    const messages = [...(await host.loadChat(id)), message];
    chats.set(id, messages);
    const { db, at } = await home();
    await write(db, `${at}/chats/${id}`, { messages });
  },
  async loadLevels(id, concept) {
    const key = levelId(id, concept);
    const { db, uid } = await env;
    if (!levels.has(key) && db && uid) {
      const saved = (await told(db.doc(`data/users/${uid}/home/levels/${key}`).get())).data() as MoreLevels | undefined;
      if (saved) levels.set(key, saved);
    }
    return levels.get(key) ?? null;
  },
  async saveLevels(id, concept, value) {
    const key = levelId(id, concept);
    levels.set(key, value);
    const { db, at } = await home();
    await write(db, `${at}/levels/${key}`, value);
  },
  concurrency: 2,
};
const { thinking, isBuilding, startTurn, startBuild, view, level, exam, levelProgress } = createTutor(host);

const quantum = Course.parse(example);
const own = (id: string) => {
  const c = mine.get(id);
  if (!c) throw new Error('没有找到这门课');
  return c;
};

export const getStatus = async (): Promise<Status> => (await env).status;

export async function listCourses(): Promise<Listed[]> {
  await ready();
  const newest = (a: Course, b: Course) => b.createdAt.localeCompare(a.createdAt);
  return [
    ...[...mine.values()].sort(newest).map(c => ({ ...view(c), mine: true })),
    ...[...library.values()].filter(c => !mine.has(c.id)).sort(newest).map(c => ({ ...c, mine: false })),
  ];
}

export const listExamples = async (): Promise<Example[]> => [quantum].map(({ id, title, audience }) => ({ id, title, audience }));

const others = (id: string) => {
  const c = library.get(id) ?? (id === quantum.id ? quantum : null);
  if (!c) throw new Error('没有找到这门课，它可能还没放进课程库');
  return c;
};

export async function getSession(id: string): Promise<Session> {
  await ready();
  const course = mine.get(id);
  if (course) return { course: view(course), mine: true, published: library.has(id), chat: await host.loadChat(id), thinking: thinking(id) };
  const shared = others(id);
  return { course: shared, mine: false, chat: [], thinking: null };
}

export async function startSession(text: string) {
  await ready();
  const course = newCourse(text);
  await host.save(course);
  startTurn(course.id, { role: 'user', text });
  return { id: course.id };
}

export async function say(id: string, text: string, focus?: string) {
  own(id);
  if (thinking(id)) throw new Error('等 agent 说完再发');
  startTurn(id, { role: 'user', text, focus });
  return { id };
}

/** 上课时问助教。别人的课也能问，用的是打开网页的人自己的额度。 */
export async function ask(id: string, q: Ask) {
  await ready();
  const course = mine.get(id) ?? others(id);
  return coach(host.generate, course, q, q.level > 1 || q.again ? await level(course, q.concept, q.level, q.again ? { n: q.again, missed: [] } : undefined) : undefined);
}

export async function getLevel(id: string, concept: string, n: number, again?: Again) {
  await ready();
  const course = mine.get(id) ?? others(id);
  // 别人课程里缺的第 1 级，这里没有地方存
  if (n === 1 && !mine.has(id) && !allConcepts(course).find(c => c.id === concept)?.lesson) throw new Error('这一关还没有题，先把课程存为你的副本');
  return level(course, concept, n, again);
}

export async function getExam(id: string, concepts: string[], review?: number[]) {
  await ready();
  return exam(mine.get(id) ?? others(id), concepts, review);
}

export const getMaking = async (id: string, concept: string, n: number, again = 0) => levelProgress(id, concept, n, again);

export async function build(id: string) {
  const course = structuredClone(own(id));
  if (thinking(id)) throw new Error('等 agent 改完知识图再开始');
  if (allConcepts(course).some(k => !k.lesson)) await startBuild(course);
  return { id };
}

export async function removeCourse(id: string) {
  own(id);
  if (thinking(id) || isBuilding(id)) throw new Error('agent 正在处理这门课，稍后再删');
  if (library.has(id)) throw new Error('这门课还在课程库里，先在「分享」里撤下');
  const { db, at } = await home();
  await told(Promise.all([db.doc(`${at}/courses/${id}`).delete(), db.doc(`${at}/chats/${id}`).delete()]));
  mine.delete(id);
  // 题目另存在别处，删不掉也不影响使用，不用告诉用户
  void db.collection(`${at}/levels`).get()
    .then(({ docs }) => Promise.all(docs.map(d => d.id.split('/').pop()!).filter(k => k.startsWith(`${id}--`)).map(k => { levels.delete(k); return db.doc(`${at}/levels/${k}`).delete(); })))
    .catch(e => console.warn('有些题目没有删掉:', explain(e).message));
  chats.delete(id);
  return { id };
}

export async function openExample(id: string) {
  await ready();
  if ((await env).status.canCreate && !mine.has(id)) await host.save({ ...quantum, createdAt: new Date().toISOString() });
  return { id };
}

export async function importCourse(raw: unknown) {
  const copy = importCopy(raw);
  await host.save(copy);
  return { id: copy.id };
}

export async function publish(id: string, on: boolean) {
  const { db } = await home();
  if (on) {
    const course = own(id);
    await write(db, `library/${id}`, { course });
    library.set(id, structuredClone(course));
  } else {
    await told(db.doc(`library/${id}`).delete());
    library.delete(id);
  }
}

export async function saveFile(filename: string, data: string) {
  const downloads = await use<Downloads>('downloads');
  if (!downloads) throw new Error('这里不能保存文件');
  await downloads.save({ filename, data }).catch(e => {
    throw new Error(e?.code === 'declined' ? '没有保存' : '文件没有保存成功');
  });
}

/** 云端只能用打开网页的人自己的 Claude，没有可选的；status 里没有 engine，界面也不会显示设置。 */
const fixed = async (): Promise<never> => { throw new Error('云端版不能换 agent'); };
export const getSettings = (): Promise<SettingsView> => fixed();
export const saveSettings = (_: SettingsInput): Promise<SettingsView> => fixed();
export const testSettings = (_: SettingsInput): Promise<{ ms: number }> => fixed();

/** 网页更新会重新加载：把没发出去的话放回输入框。 */
export function boot(start: () => void) {
  const hot = window.claude?.hot;
  hot?.snapshot(() => ({ draft: draft.text }));
  const go = (d: { draft?: string } = {}) => { draft.text = d.draft ?? ''; start(); };
  if (hot?.ready) hot.ready(go);
  else go(hot?.data);
}
