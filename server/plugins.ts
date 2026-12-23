import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { z } from 'zod';

/** 这台机器上装了哪些插件，由主人决定，局域网里的访客也按这份来。 */
const FILE = join(resolve(process.env.DATA_DIR ?? 'data'), 'plugins.json');

export const installedPlugins = async (): Promise<string[]> => {
  try {
    return z.array(z.string()).parse(JSON.parse(await readFile(FILE, 'utf8')));
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') console.warn('plugins.json 无法读取，按未安装处理:', e instanceof Error ? e.message : e);
    return [];
  }
};

export async function setPlugin(id: string, on: boolean): Promise<string[]> {
  const next = [...(await installedPlugins()).filter(x => x !== id), ...(on ? [id] : [])];
  await mkdir(dirname(FILE), { recursive: true });
  const tmp = `${FILE}.${process.pid}.${Date.now()}.tmp`;
  await writeFile(tmp, JSON.stringify(next) + '\n');
  await rename(tmp, FILE);
  return next;
}
