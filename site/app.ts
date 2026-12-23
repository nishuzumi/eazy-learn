import { betterAuth } from 'better-auth';
import { getMigrations } from 'better-auth/db/migration';
import { magicLink } from 'better-auth/plugins';
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { sql, Kysely, type Dialect } from 'kysely';

/** 网站版的后端：只管登录，和替每个人存自己的数据。出题在浏览器里进行，模型密钥不会到这里。 */
export type SiteOptions = {
  dialect: Dialect;
  /** 网站地址，比如 https://example.com */
  url: string;
  secret: string;
  github?: { clientId: string; clientSecret: string };
  /** 把登录链接发到邮箱；没有就不提供邮箱登录。 */
  sendLink?: (email: string, link: string) => Promise<void>;
};

type Docs = { docs: { user_id: string; kind: string; id: string; data: string; rev: number; bytes: number } };

const KINDS = ['courses', 'chats', 'levels', 'progress'];
const DOC_MAX = 2_000_000;
const USER_MAX = 50_000_000;
/** 一次最多回这么多，再多就分页：Vercel 的响应有大小上限。 */
const PAGE_MAX = 2_500_000;

export function createSite({ dialect, url, secret, github, sendLink }: SiteOptions) {
  const db = new Kysely<Docs>({ dialect });
  const options = {
    appName: '柿学',
    baseURL: url,
    secret,
    database: { db: db as Kysely<any>, type: 'postgres' as const },
    telemetry: { enabled: false },
    socialProviders: github ? { github: { ...github, scope: ['user:email'] } } : {},
    plugins: sendLink ? [magicLink({
      expiresIn: 15 * 60,
      storeToken: 'hashed' as const,
      // 不用它给的地址：那个一打开就作废，邮箱的安全扫描会抢先打开。先到登录页，点了才用掉。
      // 放在 # 后面，服务器日志和 Referer 里都不会有。
      sendMagicLink: async ({ email, token }) => sendLink(email, `${new URL(url).origin}/#login=${token}`),
    })] : [],
    session: { expiresIn: 60 * 60 * 24 * 30, updateAge: 60 * 60 * 24 },
    // 服务可能同时有好几份在跑，次数要记在数据库里
    rateLimit: {
      enabled: true,
      storage: 'database' as const,
      customRules: {
        '/sign-in/magic-link': { window: 60, max: 3 },
        '/magic-link/verify': { window: 60, max: 10 },
      },
    },
  };
  const auth = betterAuth(options);

  /** 建表；已经有的不动。 */
  async function migrate() {
    await (await getMigrations(options)).runMigrations();
    await sql`create table if not exists docs (
      user_id text not null references "user"(id) on delete cascade,
      kind text not null, id text not null,
      data text not null, rev integer not null default 1, bytes integer not null,
      updated_at timestamptz not null default now(),
      primary key (user_id, kind, id))`.execute(db);
  }

  const app = new Hono<{ Variables: { uid: string } }>();
  app.on(['GET', 'POST'], '/api/auth/*', c => auth.handler(c.req.raw));
  app.get('/api/login', c => c.json({ github: !!github, email: !!sendLink }));

  // 以下只碰登录者自己的数据：用户 id 只从登录状态里取，不看请求里写了什么
  app.use('/api/docs/*', async (c, next) => {
    if (c.req.method !== 'GET' && !c.req.header('content-type')?.startsWith('application/json')) return c.json({ error: '需要 JSON' }, 415);
    const session = await auth.api.getSession({ headers: c.req.raw.headers });
    if (!session) return c.json({ error: '登录过期了，刷新页面重新登录' }, 401);
    if (!KINDS.includes(c.req.path.split('/')[3])) return c.json({ error: '没有这种数据' }, 404);
    if ((c.req.param('id') ?? c.req.path.split('/')[4] ?? '').length > 300) return c.json({ error: '名字太长了' }, 400);
    c.set('uid', session.user.id);
    c.header('cache-control', 'no-store');
    await next();
  });

  /** 题目很多，列表里只给 id。 */
  app.get('/api/docs/:kind', async c => {
    const { kind } = c.req.param();
    const mine = db.selectFrom('docs').where('user_id', '=', c.var.uid).where('kind', '=', kind);
    const all = await mine.where('id', '>', c.req.query('after') ?? '').select(['id', 'bytes']).orderBy('id').execute();
    if (kind === 'levels') return c.json({ docs: all.map(({ id }) => ({ id })), next: null });
    let size = 0;
    const page = all.filter((d, i) => (size += d.bytes) <= PAGE_MAX || i === 0);
    if (!page.length) return c.json({ docs: [], next: null });
    const rows = await mine.where('id', 'in', page.map(d => d.id)).select(['id', 'data']).execute();
    return c.json({ docs: rows.map(r => ({ id: r.id, data: JSON.parse(r.data) })), next: page.length < all.length ? page.at(-1)!.id : null });
  });

  app.get('/api/docs/:kind/:id', async c => {
    const { kind, id } = c.req.param();
    const row = await db.selectFrom('docs').where('user_id', '=', c.var.uid).where('kind', '=', kind).where('id', '=', id).select(['data', 'rev']).executeTakeFirst();
    return c.json(row ? { data: JSON.parse(row.data), rev: row.rev } : { data: null, rev: 0 });
  });

  /** 带了 rev 就只在没人改过时才写；被改过就回 409 和最新的，由浏览器合并后再写。 */
  app.put('/api/docs/:kind/:id', bodyLimit({ maxSize: DOC_MAX, onError: c => c.json({ error: '内容太大了，存不下' }, 413) }), async c => {
    const { kind, id } = c.req.param();
    const body = await c.req.json().catch(() => null) as { data?: unknown; rev?: number } | null;
    if (!body?.data || typeof body.data !== 'object') return c.json({ error: '内容的格式不对' }, 400);
    const data = JSON.stringify(body.data);
    const bytes = Buffer.byteLength(data);
    const uid = c.var.uid;
    const { used } = await db.selectFrom('docs').where('user_id', '=', uid)
      .where(eb => eb.not(eb.and([eb('kind', '=', kind), eb('id', '=', id)])))
      .select(eb => eb.fn.coalesce(eb.fn.sum<string>('bytes'), sql<string>`0`).as('used')).executeTakeFirstOrThrow();
    if (Number(used) + bytes > USER_MAX) return c.json({ error: '存储空间满了，删掉一些课程再试' }, 413);
    const { rev } = body;
    const saved = await db.insertInto('docs').values({ user_id: uid, kind, id, data, bytes, rev: 1 })
      .onConflict(oc => {
        const set = oc.columns(['user_id', 'kind', 'id']).doUpdateSet({ data, bytes, rev: sql`docs.rev + 1` });
        return rev === undefined ? set : set.where('docs.rev', '=', rev);
      })
      .returning('rev').executeTakeFirst();
    if (saved) return c.json({ rev: saved.rev });
    const now = await db.selectFrom('docs').where('user_id', '=', uid).where('kind', '=', kind).where('id', '=', id).select(['data', 'rev']).executeTakeFirst();
    return c.json({ error: '别处刚改过', data: now ? JSON.parse(now.data) : null, rev: now?.rev ?? 0 }, 409);
  });

  app.delete('/api/docs/:kind/:id', async c => {
    const { kind, id } = c.req.param();
    await db.deleteFrom('docs').where('user_id', '=', c.var.uid).where('kind', '=', kind).where('id', '=', id).execute();
    return c.json({ ok: true });
  });

  app.all('/api/*', c => c.json({ error: '没有这个接口' }, 404));
  app.onError((e, c) => { console.error(e); return c.json({ error: '服务器出了点问题，稍后再试' }, 500); });
  return { app, auth, db, migrate };
}
