import { mkdirSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { allConcepts, Course, levelId, NEEDS, type Message, type MoreLevels } from '../shared/course.ts';
import type { Source } from '../shared/source.ts';
import { docsOf, pluginsOf } from './docs.ts';
import { openSqlite } from './sqlite.ts';

const DATA = resolve(process.env.DATA_DIR ?? 'data');
const EXAMPLES = resolve('examples');
mkdirSync(DATA, { recursive: true });
const db = openSqlite(join(DATA, 'learn.db'));

/** 本地版只有一个账户，数据都记在它名下。各类内容的样子和网站版一致（src/browser.ts）。 */
const ME = 'local';
const docs = docsOf(db, ME);

export async function load(id: string): Promise<Course | null> {
  const saved = await docs.get('courses', id);
  return saved && Course.parse((saved.data as { course: unknown }).course);
}

export const save = (course: Course) => docs.put('courses', course.id, { course });

export async function list(): Promise<Course[]> {
  const rows = await docs.many('courses', (await docs.list('courses')).map(d => d.id));
  const courses = rows.map(({ id, data }) => {
    try {
      return Course.parse(JSON.parse(data).course);
    } catch (e) {
      console.warn(`跳过无法读取的课程 ${id}:`, e instanceof Error ? e.message : e);
      return null;
    }
  });
  return courses.filter(c => c !== null).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

/** 课程和它的对话、题目、资料一起删，要么全删掉，要么都还在。 */
export const remove = (id: string) => db.transaction().execute(async tx => {
  const all = docsOf(tx, ME);
  // 先写后读：一开始就占住写锁，别的程序同时在写时会排队，不会报错
  for (const kind of ['courses', 'chats', 'sources']) await all.remove(kind, [id]);
  await all.remove('levels', (await all.list('levels')).map(d => d.id).filter(k => k.startsWith(`${id}--`)));
});

/** 建课用的资料，和课程分开存：不随课程分享和导出。 */
export const loadSource = async (id: string) => ((await docs.get('sources', id))?.data ?? null) as Source | null;
export const saveSource = (id: string, source: Source) => docs.put('sources', id, source);

export const loadLevels = async (id: string, concept: string) => ((await docs.get('levels', levelId(id, concept)))?.data ?? null) as MoreLevels | null;
export const saveLevels = (id: string, concept: string, levels: MoreLevels) => docs.put('levels', levelId(id, concept), levels);

/** 一门课存着的各套题和难点，按知识点 id。 */
export async function allLevels(course: Course): Promise<Record<string, MoreLevels>> {
  const found = await Promise.all([...allConcepts(course).map(c => c.id), NEEDS].map(async c => [c, await loadLevels(course.id, c)] as const));
  return Object.fromEntries(found.flatMap(([c, l]) => (l ? [[c, l]] : [])));
}

/** 主人的学习进度。坏了就报错，不当成空的，免得把它盖掉。 */
export async function loadProgressRev(): Promise<{ progress: unknown; rev: number }> {
  const saved = await docs.get('progress', 'mine');
  return { progress: saved?.data ?? {}, rev: saved?.rev ?? 0 };
}
export const loadProgress = async (): Promise<unknown> => (await loadProgressRev()).progress;
export const saveProgress = (p: unknown, rev?: number) => docs.put('progress', 'mine', p, rev);

/** 对话和课程分开存：导出的课程文件里不会带上你和 agent 说过的话。 */
const chatOf = async (id: string) => {
  const saved = await docs.get('chats', id);
  return { messages: (saved?.data as { messages: Message[] } | undefined)?.messages ?? [], rev: saved?.rev ?? 0 };
};
export const loadChat = async (id: string) => (await chatOf(id)).messages;

/** 上课时提问和改知识图可能同时写同一份对话：读完之后被别人写过，就重新读了再写。 */
export async function appendChat(id: string, ...added: Message[]): Promise<void> {
  for (;;) {
    const { messages, rev } = await chatOf(id);
    if (await docs.put('chats', id, { messages: [...messages, ...added] }, rev)) return;
  }
}

/** 这台机器上装了哪些插件，由主人决定，局域网里的访客也按这份来。 */
export const { list: installedPlugins, set: setPlugin } = pluginsOf(db);

export async function listExamples(): Promise<Course[]> {
  const files = (await readdir(EXAMPLES)).filter(f => f.endsWith('.json'));
  return Promise.all(files.map(async f => Course.parse(JSON.parse(await readFile(join(EXAMPLES, f), 'utf8')))));
}
