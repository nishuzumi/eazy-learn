import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { Kysely, SqliteDialect } from 'kysely';
import type { DocTables } from './docs.ts';

/** 打开本地版的数据库，没有就新建。用 Node 自带的 SQLite，不用另外安装。 */
export function openSqlite(file: string): Kysely<DocTables> {
  // 两个程序可以同时打开：写的时候排队，最多等 10 秒。不用 WAL：切换那一步不排队，两边同时新建会报错
  const raw = new DatabaseSync(file, { timeout: 10_000 });
  raw.exec(`
    pragma synchronous = full;
    create table if not exists docs (
      user_id text not null, kind text not null, id text not null,
      data text not null, rev integer not null default 1, bytes integer not null,
      updated_at text not null default current_timestamp,
      primary key (user_id, kind, id));
    create table if not exists plugins (id text primary key);`);
  return new Kysely<DocTables>({
    dialect: new SqliteDialect({
      database: {
        close: () => raw.close(),
        prepare(sql) {
          const s = raw.prepare(sql);
          // 查出来的行没有原型，换成普通对象，和 Postgres 那边一样
          const args = (p: readonly unknown[]) => p as SQLInputValue[];
          return { reader: s.columns().length > 0, all: p => s.all(...args(p)).map(row => ({ ...row })), run: p => s.run(...args(p)), iterate: p => s.iterate(...args(p)) };
        },
      },
    }),
  });
}
