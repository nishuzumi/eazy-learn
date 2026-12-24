import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { PGliteDialect } from 'kysely';
import { docsOf, pluginsOf } from '../server/docs.ts';
import { openSqlite } from '../server/sqlite.ts';
import { levelId, type Course } from '../shared/course.ts';
import { newCourse } from '../shared/tutor.ts';
import { createSite } from '../site/app.ts';

const temp = () => mkdtemp(join(tmpdir(), 'docs-'));

/** 两种数据库跑同一组检查，读写的结果必须一样。 */
const both = {
  SQLite: async () => openSqlite(join(await temp(), 'learn.db')),
  Postgres: async () => {
    const { db, migrate } = createSite({ dialect: new PGliteDialect({ pglite: new PGlite() }), url: 'http://localhost:8788', secret: 'x'.repeat(40) });
    await migrate();
    for (const id of ['a', 'b']) await db.insertInto('user').values({ id, name: id, email: `${id}@test.dev`, emailVerified: true, createdAt: new Date(), updatedAt: new Date() } as any).execute();
    return db;
  },
};
for (const [name, open] of Object.entries(both)) test(`存储（${name}）：读写、版本号、按人隔开、出错时整体撤销`, async () => {
  const db = await open();
  const a = docsOf(db, 'a');
  assert.equal(await a.get('courses', 'x'), null);
  assert.deepEqual([await a.put('courses', 'x', { s: '中文' }, 0), await a.put('courses', 'x', { s: 'a' }, 0)], [1, null], '0 是还没有时才写');
  assert.deepEqual([await a.put('courses', 'x', { s: 'b' }, 1), await a.put('courses', 'x', { s: 'c' }, 1), await a.put('courses', 'x', { s: "d'\n" })], [2, null, 3]);
  assert.deepEqual(await a.get('courses', 'x'), { data: { s: "d'\n" }, rev: 3 });
  await a.put('courses', 'y', { s: '中文' });
  assert.deepEqual(await a.list('courses'), [{ id: 'x', bytes: 12 }, { id: 'y', bytes: 14 }]);
  assert.deepEqual((await a.list('courses', 'x')).map(d => d.id), ['y']);
  assert.deepEqual([(await a.many('courses', ['y', 'z'])).map(d => d.id), await a.many('courses', [])], [['y'], []]);
  assert.deepEqual([await a.used('courses', 'x'), await a.used('chats', 'x'), await docsOf(db, 'b').used('courses', 'x')], [14, 26, 0]);
  assert.equal(await docsOf(db, 'b').get('courses', 'x'), null, '别人的看不到');
  await docsOf(db, 'b').remove('courses', ['x']);
  await assert.rejects((db as any).transaction().execute(async (tx: any) => { await docsOf(tx, 'a').remove('courses', ['x', 'y']); throw new Error('停'); }), /停/);
  assert.equal((await a.list('courses')).length, 2);
  await a.remove('courses', ['x']);
  assert.deepEqual((await a.list('courses')).map(d => d.id), ['y']);
  const plugins = pluginsOf(db);
  await plugins.set('q', true);
  assert.deepEqual([await plugins.set('q', true), await plugins.set('p', true), await plugins.set('q', false)], [['q'], ['p', 'q'], ['p']]);
  await db.destroy();
});

const course = (id: string, createdAt: string): Course => ({
  ...newCourse('学'), id, createdAt,
  modules: [{ id: 'm', name: 'm', objective: '', concepts: ['k.1', 'k/2'].map(k => ({ id: k, name: k, type: 'concept' as const, summary: '', prereqs: [], keywords: [] })) }],
});

test('本地存储：删课连带删掉它的全部内容，不碰别的课；导出带上题目和难点', async () => {
  process.env.DATA_DIR = await temp();
  const s = await import('../server/store.ts');
  for (const [id, at] of [['one', '2026-01-01'], ['one-more', '2026-01-02']]) {
    await s.save(course(id, at));
    await s.appendChat(id, { role: 'user', text: id });
    await s.saveSource(id, { parts: [] } as any);
    for (const k of ['k.1', 'k/2', '~needs']) await s.saveLevels(id, k, { of: k, steps: {} });
  }
  assert.deepEqual((await s.list()).map(c => c.id), ['one-more', 'one'], '新的在前');
  assert.deepEqual(Object.keys(await s.allLevels((await s.load('one'))!)), ['k.1', 'k/2', '~needs']);
  await s.remove('one');
  assert.deepEqual([await s.load('one'), await s.loadChat('one'), await s.loadSource('one'), await s.loadLevels('one', 'k.1')], [null, [], null, null]);
  assert.deepEqual([(await s.loadChat('one-more')).length, Object.keys(await s.allLevels((await s.load('one-more'))!)).length], [1, 3]);
  assert.deepEqual([await s.loadProgress(), await s.load('../x')], [{}, null]);
  const db = openSqlite(join(process.env.DATA_DIR, 'learn.db'));
  await db.updateTable('docs').set({ data: '{坏' }).where('kind', '=', 'courses').execute();
  assert.deepEqual(await s.list(), [], '坏了的课跳过，不影响别的');
  await docsOf(db, 'local').put('progress', 'mine', {});
  await db.updateTable('docs').set({ data: '{坏' }).where('kind', '=', 'progress').execute();
  await assert.rejects(s.loadProgress(), '进度坏了要报错，不当成空的');
  await db.destroy();
  assert.equal(levelId('one', 'k.1'), 'one--k_2e1');
});

test('本地存储：几个程序同时写同一份对话，一条不丢', async () => {
  const dir = await temp();
  const code = `const s = await import(${JSON.stringify(new URL('../server/store.ts', import.meta.url).href)});
    for (let i = 0; i < 40; i++) await s.appendChat('x', { role: 'user', text: process.argv[1] + i });`;
  const run = (who: string) => new Promise<number | null>(r => spawn(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', code, who], { env: { ...process.env, DATA_DIR: dir }, stdio: ['ignore', 'inherit', 'inherit'] }).on('exit', r));
  assert.deepEqual(await Promise.all(['a', 'b', 'c'].map(run)), [0, 0, 0]);
  const db = openSqlite(join(dir, 'learn.db'));
  const { messages } = (await docsOf(db, 'local').get('chats', 'x'))!.data as { messages: { text: string }[] };
  assert.equal(new Set(messages.map(m => m.text)).size, 120);
  await db.destroy();
});
