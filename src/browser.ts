/**
 * 不靠本机服务的两个版本（claude.ai 云端版、网站版）共用的数据层：agent 在浏览器里跑，数据写进远端数据库。
 * 谁来生成、数据库怎么连，由 platform 给。
 *
 *   data/users/<我>/home/courses/<id>  我的课程，只有我能读
 *   data/users/<我>/home/chats/<id>    我和 agent 的对话，只有我能读
 *   data/users/<我>/home/levels/<id>   第 2、3 级的题，一个知识点一份，只有我能读
 *   data/users/<我>/progress           我的学习进度，只有我能读
 *   library/<id>                       课程库，能打开网页的人都能读
 */
import { ownLangFirst, t } from '../shared/i18n/index.ts';
import { Backup } from '../shared/backup.ts';
import { allConcepts, levelId, Course, type Again, type Listed, type Message, type MoreLevels, type Session } from '../shared/course.ts';
import { coach, toMessages, type Ask, type Hurdle } from '../shared/coach.ts';
import { codeOf, readCode, sharedId } from '../shared/share.ts';
import { createTutor, importCopy, importNote, newCourse, type Host } from '../shared/tutor.ts';
import type { Answer, Example, Status } from './api.ts';
import { absorb, connect, marksOf, type Store } from './progress.ts';
import { samples } from './samples.ts';
import { z } from 'zod';

export type Snap = { id: string; exists: boolean; data(): Record<string, unknown> | undefined; metadata: { fromCache: boolean } };
export type Doc = { get(): Promise<Snap>; set(d: object): Promise<void>; delete(): Promise<void> };
export type Db = { doc(path: string): Doc; collection(path: string): { get(): Promise<{ docs: Snap[] }> } };

export type Platform = {
  env: () => Promise<{ db: Db | null; uid: string | null; status: Status }>;
  generate: Host['generate'];
  /** 把平台自己的错误换成能给人看的话。 */
  explain: (e: unknown) => Error;
  needLogin: string;
  /** 现在装着哪些插件；不能运行代码的平台不给。 */
  installedPlugins?: () => string[];
  /** 凭分享码取别人的课。给了就支持分享码。 */
  fetchShared?: (code: string) => Promise<unknown>;
};

export function createBrowser(platform: Platform) {
const { explain } = platform;
const told = <T>(job: Promise<T>) => job.catch(e => { throw explain(e); });
const home = async () => {
  const { db, uid } = await platform.env();
  if (!db || !uid) throw new Error(platform.needLogin);
  return { db, at: `data/users/${uid}/home` };
};

// 本次打开期间以内存为准，每次变化都写进数据库。
const mine = new Map<string, Course>();
const chats = new Map<string, Message[]>();
const library = new Map<string, Course>();
const levels = new Map<string, MoreLevels>();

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
  const { db, uid } = await platform.env();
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
  generate: platform.generate,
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
  async appendChat(id, ...added) {
    const messages = [...(await host.loadChat(id)), ...added];
    chats.set(id, messages);
    const { db, at } = await home();
    await write(db, `${at}/chats/${id}`, { messages });
  },
  async loadLevels(id, concept) {
    const key = levelId(id, concept);
    const { db, uid } = await platform.env();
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
  installedPlugins: platform.installedPlugins,
  async shelf() {
    await ready();
    const courses = [...mine.values(), ...[...library.values()].filter(c => !mine.has(c.id))];
    return { courses, marks: Object.fromEntries(courses.map(c => [c.id, marksOf(c.id)])) };
  },
};
const { thinking, isBuilding, startTurn, startBuild, choosePlugins: choose, unlearn: forget, view, level, exam, levelProgress, adjust: note, lead, adapt: remake, forOthers } = createTutor(host);

const Shared = z.object({ course: Course });
const own = (id: string) => {
  const c = mine.get(id);
  if (!c) throw new Error(t`课程不存在`);
  return c;
};

const getStatus = async (): Promise<Status> => (await platform.env()).status;
/** 网站版没登录或没填模型时，示例课直接列出来；已经存成自己的就不重复。 */
const shownSamples = async () => {
  const { guest, needModel } = await getStatus();
  return guest || needModel ? ownLangFirst(samples).filter(c => !mine.has(c.id)) : [];
};

async function listCourses(): Promise<Listed[]> {
  await ready();
  const newest = (a: Course, b: Course) => b.createdAt.localeCompare(a.createdAt);
  return [
    ...[...mine.values()].sort(newest).map(c => ({ ...view(c), mine: true })),
    ...[...library.values()].filter(c => !mine.has(c.id)).sort(newest).map(c => ({ ...c, mine: false, joined: !!codeOf(c.id) })),
    // 不能建课的人也有得看
    ...(await shownSamples()).map(c => ({ ...c, mine: false })),
  ];
}

const listExamples = async (): Promise<Example[]> => ownLangFirst(samples).map(({ id, title, audience }) => ({ id, title, audience }));

/** 正在取的分享课，免得同一门同时取几次。 */
const fetching = new Map<string, Promise<Course>>();
async function fetchShared(id: string, code: string) {
  const { course } = Shared.parse(await platform.fetchShared!(code));
  const c = { ...course, id };
  library.set(id, c);
  // 登录了就记下来，下次还在列表里
  const { db, uid } = await platform.env();
  if (db && uid) await write(db, `data/users/${uid}/home/joined/${id}`, { code }).catch(e => console.warn('没有记到列表里:', e.message));
  return c;
}

const others = async (id: string): Promise<Course> => {
  const code = platform.fetchShared && !library.has(id) && codeOf(id);
  if (code) {
    if (!fetching.has(id)) {
      const job = fetchShared(id, code);
      fetching.set(id, job);
      // 打不开的页面会一直重试；失败后隔 10 秒才真的再取，免得把输错的次数用光
      job.then(() => fetching.delete(id), () => setTimeout(() => fetching.delete(id), 10_000));
    }
    return fetching.get(id)!;
  }
  const c = library.get(id) ?? samples.find(s => s.id === id);
  if (!c) throw new Error(t`课程不存在或未发布`);
  return c;
};

async function getSession(id: string): Promise<Session> {
  await ready();
  const course = mine.get(id);
  if (course) return { course: view(course), mine: true, published: library.has(id), chat: await host.loadChat(id), thinking: thinking(id) };
  const shared = await others(id);
  return { course: shared, mine: false, chat: [], thinking: null };
}

async function startSession(text: string) {
  await ready();
  const course = newCourse(text);
  await host.save(course);
  startTurn(course.id, { role: 'user', text });
  return { id: course.id };
}

async function say(id: string, text: string, focus?: string) {
  own(id);
  if (thinking(id)) throw new Error(t`请等待回复完成后再发送`);
  startTurn(id, { role: 'user', text, focus });
  return { id };
}

/** 上课时问助教。别人的课也能问，用的是打开网页的人自己的额度，但对话不保存。 */
async function ask(id: string, q: Ask): Promise<Answer> {
  await ready();
  const course = mine.get(id) ?? await others(id);
  const steps = q.level > 1 || q.again ? await level(course, q.concept, q.level, q.again ? { n: q.again, missed: [] } : undefined) : undefined;
  const answer = await coach(host.generate, course, q, steps, mine.has(id) ? await host.loadChat(id).catch(() => []) : []);
  // 等回复的时候课程可能已经删了，别再留下一份对话
  const saved = !!q.visit && mine.has(id) && await host.appendChat(id, ...toMessages(course, q, answer.reply, steps, answer.figure)).then(() => true, e => { console.warn('对话没有存上:', e.message); return false; });
  return { ...answer, saved };
}

async function getLead(id: string, q: Hurdle) {
  await ready();
  return lead(mine.get(id) ?? await others(id), q);
}
async function adjust(id: string, q: Hurdle) {
  await ready();
  await note(mine.get(id) ?? await others(id), q);
  return { id };
}

async function getLevel(id: string, concept: string, n: number, again?: Again, renew?: boolean) {
  await ready();
  const course = mine.get(id) ?? await others(id);
  // 别人课程里缺的第 1 级，这里没有地方存
  if (n === 1 && !mine.has(id) && !allConcepts(course).find(c => c.id === concept)?.lesson) throw new Error(t`本关题目未生成，请先保存为副本`);
  return level(course, concept, n, again, renew);
}

async function getExam(id: string, concepts: string[], review?: number[]) {
  await ready();
  return exam(mine.get(id) ?? await others(id), concepts, review);
}

const getMaking = async (id: string, concept: string, n: number, again = 0) => levelProgress(id, concept, n, again);

async function choosePlugins(id: string, picks: Record<string, boolean>) {
  own(id);
  await choose(id, picks);
  return { id };
}

async function unlearn(id: string, concept: string, off: 'no' | 'forgot') {
  own(id);
  await forget(id, concept, off);
  return { id };
}

async function build(id: string, skip: string[] = []) {
  const course = structuredClone(own(id));
  if (thinking(id)) throw new Error(t`知识图修改中，请稍后再试`);
  if (allConcepts(course).some(k => !k.lesson)) await startBuild(course, skip);
  return { id };
}

/** 打开分享码，或整条分享链接。 */
async function openCode(text: string) {
  const code = readCode(text);
  if (!code) throw new Error(t`分享码格式错误，应为 8 位字母和数字`);
  await ready();
  const id = sharedId(code);
  await others(id);
  return { id };
}

async function removeCourse(id: string) {
  // 别人分享的课：只是从列表里拿掉
  if (!mine.has(id) && codeOf(id)) {
    const { db, uid } = await platform.env();
    if (db && uid) await told(db.doc(`data/users/${uid}/home/joined/${id}`).delete());
    library.delete(id);
    return { id };
  }
  own(id);
  if (thinking(id) || isBuilding(id)) throw new Error(t`课程处理中，请稍后再删除`);
  if (library.has(id)) throw new Error(t`课程已发布，请先在「分享」中取消发布`);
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

async function openExample(id: string) {
  await ready();
  const sample = samples.find(s => s.id === id);
  if (!sample) throw new Error(t`课程不存在`);
  if ((await platform.env()).status.canCreate && !mine.has(id)) await host.save({ ...sample, createdAt: new Date().toISOString() });
  return { id };
}

async function importCourse(raw: unknown) {
  const copy = importCopy(raw);
  await host.save(copy);
  const note = importNote(copy);
  if (note) await host.appendChat(copy.id, note);
  return { id: copy.id };
}

/** 导出的课程文件：学完了是完整的，否则只有大纲。 */
async function exportCourse(id: string, prompt: string) {
  await ready();
  return forOthers(mine.get(id) ?? await others(id), marksOf(id), prompt);
}

/** 改编成自己的新课。别人分享的课也可以。 */
async function adapt(id: string, wish: string) {
  await ready();
  return { id: (await remake(mine.get(id) ?? await others(id), wish)).child.id };
}

async function publish(id: string, on: boolean) {
  const { db } = await home();
  if (on) {
    const course = await forOthers(own(id), marksOf(id));
    await write(db, `library/${id}`, { course });
    library.set(id, structuredClone(course));
  } else {
    await told(db.doc(`library/${id}`).delete());
    library.delete(id);
  }
}

/** 导入本地版导出的全部数据：已有的课不动，进度两边合并。 */
async function restore(raw: unknown) {
  const b = Backup.safeParse(raw);
  if (!b.success) throw new Error(t`备份文件无效`);
  await ready();
  const { courses, chats: said, levels: more, progress } = b.data;
  if (!courses.length) throw new Error(t`备份文件中没有课程`);
  for (const course of courses) {
    if (mine.has(course.id)) continue;
    // 课程放在最后写：中途断了，再导入一次还能补全
    if (said[course.id]?.length) {
      const { db, at } = await home();
      await write(db, `${at}/chats/${course.id}`, { messages: said[course.id] });
      chats.set(course.id, said[course.id]);
    }
    for (const [concept, value] of Object.entries(more[course.id] ?? {})) await host.saveLevels(course.id, concept, value);
    await host.save(course);
  }
  absorb(progress as Partial<Store>);
  await flush();
  return { id: courses[0].id };
}

/** 等还没写完的都写完。 */
const flush = async () => { await Promise.all([...queue.values()].map(q => q.done)); };

return { getStatus, listCourses, listExamples, getSession, startSession, say, ask, getLead, adjust, getLevel, getExam, getMaking, choosePlugins, unlearn, build, removeCourse, openExample, importCourse, exportCourse, adapt, publish, restore, flush, openCode };
}
