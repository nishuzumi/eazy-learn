import { mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { Course, type Message, type MoreLevels } from '../shared/course.ts';
import type { Source } from '../shared/source.ts';

const DATA = resolve(process.env.DATA_DIR ?? 'data');
const DIR = join(DATA, 'courses');
const CHATS = join(DATA, 'chats');
const LEVELS = join(DATA, 'levels');
const SOURCES = join(DATA, 'sources');
const EXAMPLES = resolve('examples');
const file = (id: string) => join(DIR, `${id}.json`);

let writes = 0;
async function writeJson(path: string, value: unknown) {
  await mkdir(dirname(path), { recursive: true });
  const tmp = `${path}.${process.pid}.${writes++}.tmp`;
  await writeFile(tmp, JSON.stringify(value, null, 2) + '\n');
  await rename(tmp, path);
}

export async function load(id: string): Promise<Course | null> {
  if (!Course.shape.id.safeParse(id).success) return null;
  try {
    return Course.parse(JSON.parse(await readFile(file(id), 'utf8')));
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw e;
  }
}

export const save = (course: Course) => writeJson(file(course.id), course);

export async function list(): Promise<Course[]> {
  await mkdir(DIR, { recursive: true });
  const ids = (await readdir(DIR)).filter(f => f.endsWith('.json')).map(f => f.slice(0, -5));
  const courses = await Promise.all(
    ids.map(id =>
      load(id).catch(e => {
        console.warn(`跳过无法读取的课程 ${id}:`, e.message);
        return null;
      }),
    ),
  );
  return courses.filter(c => c !== null).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export async function remove(id: string) {
  await rm(file(id), { force: true });
  await rm(join(CHATS, `${id}.json`), { force: true });
  await rm(join(LEVELS, id), { recursive: true, force: true });
  await rm(join(SOURCES, `${id}.json`), { force: true });
}

/** 建课用的资料，和课程分开存：不随课程分享和导出。 */
export async function loadSource(id: string): Promise<Source | null> {
  try {
    return JSON.parse(await readFile(join(SOURCES, `${id}.json`), 'utf8'));
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw e;
  }
}
export const saveSource = (id: string, source: Source) => writeJson(join(SOURCES, `${id}.json`), source);

const levelFile = (id: string, concept: string) => join(LEVELS, id, `${encodeURIComponent(concept).replaceAll('.', '%2E')}.json`);
export async function loadLevels(id: string, concept: string): Promise<MoreLevels | null> {
  try {
    return JSON.parse(await readFile(levelFile(id, concept), 'utf8'));
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw e;
  }
}
export const saveLevels = (id: string, concept: string, levels: MoreLevels) => writeJson(levelFile(id, concept), levels);

/** 一门课存着的各套题，按知识点 id。 */
export async function allLevels(id: string): Promise<Record<string, MoreLevels>> {
  const files = await readdir(join(LEVELS, id)).catch(() => []);
  const concepts = files.filter(f => f.endsWith('.json')).map(f => decodeURIComponent(f.slice(0, -5)));
  return Object.fromEntries(await Promise.all(concepts.map(async c => [c, await loadLevels(id, c)])));
}

/** 主人的学习进度。文件坏了就报错，不当成空的，免得把它盖掉。 */
const PROGRESS = join(DATA, 'progress.json');
export async function loadProgress(): Promise<unknown> {
  try {
    return JSON.parse(await readFile(PROGRESS, 'utf8'));
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return {};
    throw e;
  }
}
export const saveProgress = (p: unknown) => writeJson(PROGRESS, p);

/** 对话和课程分开存：导出的课程文件里不会带上你和 agent 说过的话。 */
export async function loadChat(id: string): Promise<Message[]> {
  try {
    return JSON.parse(await readFile(join(CHATS, `${id}.json`), 'utf8'));
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw e;
  }
}

/** 上课时提问和改知识图可能同时写同一份对话：排队，免得互相盖掉。 */
const appending = new Map<string, Promise<void>>();
export function appendChat(id: string, ...messages: Message[]): Promise<void> {
  const job = (appending.get(id) ?? Promise.resolve()).catch(() => {}).then(async () =>
    writeJson(join(CHATS, `${id}.json`), [...(await loadChat(id)), ...messages]));
  appending.set(id, job);
  const done = () => { if (appending.get(id) === job) appending.delete(id); };
  job.then(done, done);
  return job;
}

export async function listExamples(): Promise<Course[]> {
  const files = (await readdir(EXAMPLES)).filter(f => f.endsWith('.json'));
  return Promise.all(files.map(async f => Course.parse(JSON.parse(await readFile(join(EXAMPLES, f), 'utf8')))));
}
