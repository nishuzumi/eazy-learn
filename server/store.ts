import { mkdir, readdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { Course } from '../shared/course.ts';

const DIR = resolve(process.env.COURSES_DIR ?? 'data/courses');
const file = (id: string) => join(DIR, `${id}.json`);

export async function load(id: string): Promise<Course | null> {
  if (!Course.shape.id.safeParse(id).success) return null;
  try {
    return Course.parse(JSON.parse(await readFile(file(id), 'utf8')));
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw e;
  }
}

export async function save(course: Course) {
  await mkdir(DIR, { recursive: true });
  const tmp = `${file(course.id)}.${process.pid}.tmp`;
  await writeFile(tmp, JSON.stringify(course, null, 2) + '\n');
  await rename(tmp, file(course.id));
}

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
