import type { Kysely } from 'kysely';

/** 存用户数据的两张表，本地版（SQLite）和网站版（Postgres）共用这里的读写。只用两种数据库都认的写法；建表各写各的。 */
export type DocTables = {
  docs: { user_id: string; kind: string; id: string; data: string; rev: number; bytes: number };
  plugins: { id: string };
};
export type Saved = { data: unknown; rev: number };

/** 一个用户的文档，用类别和 id 找。 */
export function docsOf(from: unknown, user: string) {
  const db = from as Kysely<DocTables>;
  const mine = (kind: string) => db.selectFrom('docs').where('user_id', '=', user).where('kind', '=', kind);
  return {
    async get(kind: string, id: string): Promise<Saved | null> {
      const row = await mine(kind).where('id', '=', id).select(['data', 'rev']).executeTakeFirst();
      return row ? { data: JSON.parse(row.data), rev: row.rev } : null;
    },
    /** 只列 id 和大小，按 id 排。 */
    list: (kind: string, after = '') => mine(kind).where('id', '>', after).select(['id', 'bytes']).orderBy('id').execute(),
    /** 内容没有解析：坏了一份时由调用的地方决定怎么办。 */
    many: (kind: string, ids: string[]) => (ids.length ? mine(kind).where('id', 'in', ids).select(['id', 'data']).execute() : Promise.resolve([])),
    /** 除了这一份，一共占了多少字节。 */
    async used(kind: string, id: string): Promise<number> {
      const row = await db.selectFrom('docs').where('user_id', '=', user)
        .where(eb => eb.not(eb.and([eb('kind', '=', kind), eb('id', '=', id)])))
        .select(eb => eb.fn.sum<string | number | null>('bytes').as('used')).executeTakeFirstOrThrow();
      return Number(row.used ?? 0);
    },
    /** 写一份，返回新的版本号。给了 rev 就只在没人改过时才写（0 是还没有），被改过返回 null。 */
    async put(kind: string, id: string, value: unknown, rev?: number): Promise<number | null> {
      const data = JSON.stringify(value);
      const bytes = Buffer.byteLength(data);
      const row = await db.insertInto('docs').values({ user_id: user, kind, id, data, bytes, rev: 1 })
        .onConflict(oc => {
          const set = oc.columns(['user_id', 'kind', 'id']).doUpdateSet(eb => ({ data, bytes, rev: eb('docs.rev', '+', 1) }));
          return rev === undefined ? set : set.where('docs.rev', '=', rev);
        })
        .returning('rev').executeTakeFirst();
      return row?.rev ?? null;
    },
    async remove(kind: string, ids: string[]) {
      if (ids.length) await db.deleteFrom('docs').where('user_id', '=', user).where('kind', '=', kind).where('id', 'in', ids).execute();
    },
  };
}

/** 装着哪些插件。 */
export function pluginsOf(from: unknown) {
  const db = from as Kysely<DocTables>;
  const list = async () => (await db.selectFrom('plugins').select('id').orderBy('id').execute()).map(p => p.id);
  return {
    list,
    async set(id: string, on: boolean) {
      if (on) await db.insertInto('plugins').values({ id }).onConflict(oc => oc.doNothing()).execute();
      else await db.deleteFrom('plugins').where('id', '=', id).execute();
      return list();
    },
  };
}
