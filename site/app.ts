import { withLang } from '../server/lang.ts';
import { betterAuth } from 'better-auth';
import { getMigrations } from 'better-auth/db/migration';
import { magicLink } from 'better-auth/plugins';
import { Hono, type Context, type MiddlewareHandler } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { sql, Kysely, type Dialect } from 'kysely';
import { allConcepts, Course, finished, levelId, masterOf, outlineOf, type MoreLevels } from '../shared/course.ts';
import { t } from '../shared/i18n/index.ts';
import { PLUGINS } from '../shared/plugins.ts';
import { newCode, readCode } from '../shared/share.ts';

/** 网站版的后端：只管登录，和替每个人存自己的数据。出题在浏览器里进行，模型密钥不会到这里。 */
export type SiteOptions = {
  dialect: Dialect;
  /** 网站地址，比如 https://example.com */
  url: string;
  secret: string;
  github?: { clientId: string; clientSecret: string };
  google?: { clientId: string; clientSecret: string };
  /** 把登录链接发到邮箱；没有就不提供邮箱登录。 */
  sendLink?: (email: string, link: string) => Promise<void>;
  /** 访客地址在哪个请求头里，限制次数时用。要选平台自己写的那个，访客改不了。 */
  ipHeader?: string;
  /** 管理员的邮箱，小写。只有他们能安装插件。 */
  admins?: string[];
};

type Tables = {
  docs: { user_id: string; kind: string; id: string; data: string; rev: number; bytes: number };
  shares: { code: string; user_id: string; course_id: string; data: string };
  misses: { who: string; at: unknown; n: number };
  plugins: { id: string };
  user: { id: string };
  verification: { value: string; expiresAt: unknown };
  session: { expiresAt: unknown };
  rateLimit: { lastRequest: unknown };
};

const KINDS = ['courses', 'chats', 'levels', 'progress', 'joined'];
const DOC_MAX = 2_000_000;
const USER_MAX = 50_000_000;
/** 同一个地址一分钟里最多输错几次分享码。 */
const MISS_MAX = 20;
/** 一次最多回这么多，再多就分页：有的平台限制响应大小。 */
const PAGE_MAX = 2_500_000;

export function createSite({ dialect, url, secret, github, google, sendLink, ipHeader = 'x-forwarded-for', admins = [] }: SiteOptions) {
  const db = new Kysely<Tables>({ dialect });
  const options = {
    appName: '轻松学',
    baseURL: url,
    secret,
    database: { db: db as Kysely<any>, type: 'postgres' as const },
    telemetry: { enabled: false },
    advanced: { ipAddress: { ipAddressHeaders: [ipHeader] } },
    socialProviders: {
      ...(github && { github: { ...github, scope: ['user:email'] } }),
      // 每次都让选账号，免得浏览器里登着几个时直接用错
      ...(google && { google: { ...google, prompt: 'select_account' as const } }),
    },
    plugins: sendLink ? [magicLink({
      expiresIn: 15 * 60,
      storeToken: 'hashed' as const,
      // 不用它给的地址：那个一打开就作废，邮箱的安全扫描会抢先打开。先到登录页，点了才用掉。
      // 放在 # 后面，服务器日志和 Referer 里都不会有。
      sendMagicLink: async ({ email, token, url: theirs }) => {
        // 从哪门课来登录的，登录后还回到那门课
        const open = /^\/\?open=((?:c|read)-[a-z0-9-]+)$/.exec(new URL(theirs).searchParams.get('callbackURL') ?? '')?.[1];
        await sendLink(email, `${new URL(url).origin}/#login=${token}${open ? `&open=${open}` : ''}`);
      },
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
    await sql`create table if not exists shares (
      code text primary key,
      user_id text not null references "user"(id) on delete cascade,
      course_id text not null, data text not null,
      created_at timestamptz not null default now(),
      unique (user_id, course_id))`.execute(db);
    await sql`create table if not exists misses (who text primary key, at timestamptz not null, n integer not null)`.execute(db);
    await sql`create table if not exists plugins (id text primary key)`.execute(db);
  }

  /** 清掉过期的访问记录和登录状态，里面有访客的 IP。留多久写在隐私说明里。 */
  async function sweep() {
    await sql`delete from misses where at < now() - interval '1 hour'`.execute(db);
    await db.deleteFrom('rateLimit').where('lastRequest', '<', Date.now() - 24 * 60 * 60 * 1000).execute();
    await db.deleteFrom('verification').where('expiresAt', '<', sql`now()`).execute();
    await db.deleteFrom('session').where('expiresAt', '<', sql`now()`).execute();
  }

  const app = new Hono<{ Variables: { uid: string; email: string } }>();
  app.use('*', withLang);
  app.on(['GET', 'POST'], '/api/auth/*', c => auth.handler(c.req.raw));
  /** 平台用它判断新版本能不能接流量。 */
  app.get('/api/health', async c => { await sql`select 1`.execute(db); return c.json({ ok: true }); });
  app.get('/api/login', c => c.json({ google: !!google, github: !!github, email: !!sendLink }));

  /* 插件：装了哪些谁都能看，因为没登录也能运行课程代码；只有管理员能改。 */
  const installed = async () => (await db.selectFrom('plugins').select('id').orderBy('id').execute()).map(p => p.id);
  /** 邮箱要验证过才算，免得有人用别人的邮箱冒充。 */
  const isAdmin = async (c: Context) => {
    const user = (await auth.api.getSession({ headers: c.req.raw.headers }))?.user;
    return !!user?.emailVerified && admins.includes(user.email.toLowerCase());
  };
  app.get('/api/plugins', async c => {
    c.header('cache-control', 'no-store');
    return c.json({ installed: await installed(), admin: await isAdmin(c) });
  });
  app.put('/api/plugins/:id', async c => {
    // 强制 JSON 会触发跨域预检，挡住别的网站借管理员的登录状态来改
    if (!c.req.header('content-type')?.startsWith('application/json')) return c.json({ error: t`需要 JSON` }, 415);
    if (!(await isAdmin(c))) return c.json({ error: t`仅管理员可安装插件` }, 403);
    const id = c.req.param('id');
    const { on } = await c.req.json().catch(() => ({})) as { on?: unknown };
    if (typeof on !== 'boolean' || !PLUGINS.some(p => p.id === id)) return c.json({ error: t`插件不存在` }, 400);
    if (on) await db.insertInto('plugins').values({ id }).onConflict(oc => oc.doNothing()).execute();
    else await db.deleteFrom('plugins').where('id', '=', id).execute();
    return c.json({ installed: await installed() });
  });

  /* 凭分享码取课，不用登录。只有输错才计次数，正常打开多少门都行。 */
  app.get('/api/shared/:code', async c => {
    c.header('cache-control', 'no-store');
    const who = c.req.header(ipHeader)?.split(',')[0].trim() || 'unknown';
    const recent = await db.selectFrom('misses').where('who', '=', who).where('at', '>', sql`now() - interval '1 minute'`).select('n').executeTakeFirst();
    if (recent && recent.n >= MISS_MAX) return c.json({ error: t`操作过于频繁，请 1 分钟后再试` }, 429);
    const code = readCode(c.req.param('code'));
    const row = code && await db.selectFrom('shares').where('code', '=', code).select('data').executeTakeFirst();
    if (row) return c.json({ course: JSON.parse(row.data) as Course });
    await sql`delete from misses where at < now() - interval '1 hour'`.execute(db);
    await sql`insert into misses (who, at, n) values (${who}, now(), 1) on conflict (who) do update set
      n = case when misses.at < now() - interval '1 minute' then 1 else misses.n + 1 end,
      at = case when misses.at < now() - interval '1 minute' then now() else misses.at end`.execute(db);
    return c.json({ error: t`分享码不存在或已停用` }, 404);
  });

  // 以下只碰登录者自己的数据：用户 id 只从登录状态里取，不看请求里写了什么
  const mine: MiddlewareHandler<{ Variables: { uid: string; email: string } }> = async (c, next) => {
    if (c.req.method !== 'GET' && !c.req.header('content-type')?.startsWith('application/json')) return c.json({ error: t`需要 JSON` }, 415);
    const session = await auth.api.getSession({ headers: c.req.raw.headers });
    if (!session) return c.json({ error: t`登录已过期，请重新登录` }, 401);
    c.set('uid', session.user.id);
    c.set('email', session.user.email);
    c.header('cache-control', 'no-store');
    await next();
  };
  /** 注销账号。课程、进度、分享码和各处的登录状态都随用户一起删（外键 on delete cascade）；还没用掉的登录链接也作废。 */
  app.delete('/api/account', mine, async c => {
    await db.transaction().execute(async tx => {
      await tx.deleteFrom('verification').where(sql<boolean>`position(${`"email":${JSON.stringify(c.var.email)}`} in value) > 0`).execute();
      await tx.deleteFrom('user').where('id', '=', c.var.uid).execute();
    });
    return c.json({ ok: true });
  });

  app.use('/api/share/*', mine);
  app.use('/api/docs/*', mine, async (c, next) => {
    if (!KINDS.includes(c.req.path.split('/')[3])) return c.json({ error: t`数据类型不存在` }, 404);
    if ((c.req.param('id') ?? c.req.path.split('/')[4] ?? '').length > 300) return c.json({ error: t`名称过长` }, 400);
    await next();
  });

  /** 能给别人看的那一份：去掉从对话里总结出来的学习者情况。全部学完才带题目，成为母本；否则只有大纲。学没学完以存着的进度为准。没有大纲就没有。 */
  async function forOthers(uid: string, id: string) {
    const row = await db.selectFrom('docs').where('user_id', '=', uid).where('kind', '=', 'courses').where('id', '=', id).select('data').executeTakeFirst();
    const course = Course.safeParse(row && JSON.parse(row.data).course);
    if (!course.success || !allConcepts(course.data).length) return null;
    const mine = db.selectFrom('docs').where('user_id', '=', uid);
    const saved = await mine.where('kind', '=', 'progress').where('id', '=', 'mine').select('data').executeTakeFirst();
    if (!finished(course.data, saved && JSON.parse(saved.data).marks?.[id])) return JSON.stringify(outlineOf(course.data, ''));
    const ids = allConcepts(course.data).map(k => [levelId(id, k.id), k.id] as const);
    const rows = await mine.where('kind', '=', 'levels').where('id', 'in', ids.map(([key]) => key)).select(['id', 'data']).execute();
    const byKey = new Map(rows.map(r => [r.id, JSON.parse(r.data) as MoreLevels]));
    return JSON.stringify(masterOf(course.data, Object.fromEntries(ids.map(([key, k]) => [k, byKey.get(key)]))));
  }
  const shareOf = (uid: string, id: string) => db.selectFrom('shares').where('user_id', '=', uid).where('course_id', '=', id);

  /** 自己有哪些课正在分享，列表里要标出来。 */
  app.get('/api/share', async c => c.json({ ids: (await db.selectFrom('shares').where('user_id', '=', c.var.uid).select('course_id').orderBy('course_id').execute()).map(s => s.course_id) }));

  /** stale：分享之后课程又改过，别人看到的还是旧的。 */
  app.get('/api/share/:id', async c => {
    const id = c.req.param('id');
    const row = await shareOf(c.var.uid, id).select(['code', 'data']).executeTakeFirst();
    if (!row) return c.json({ code: null, stale: false });
    const now = await forOthers(c.var.uid, id);
    return c.json({ code: row.code, stale: now !== null && now !== row.data });
  });

  /** 生成分享码，或把已分享的换成最新内容；码不变。内容从库里取，不收浏览器发来的。 */
  app.post('/api/share/:id', async c => {
    const id = c.req.param('id');
    const data = await forOthers(c.var.uid, id);
    if (!data) return c.json({ error: t`知识图生成后可分享` }, 409);
    for (let i = 0; ; i++) {
      try {
        const { code } = await db.insertInto('shares').values({ code: newCode(), user_id: c.var.uid, course_id: id, data })
          .onConflict(oc => oc.columns(['user_id', 'course_id']).doUpdateSet({ data })).returning('code').executeTakeFirstOrThrow();
        return c.json({ code, stale: false });
      } catch (e) {
        if (i === 2) throw e; // 几乎不会撞上别人的码，撞上就换一个
      }
    }
  });

  app.delete('/api/share/:id', async c => {
    await db.deleteFrom('shares').where('user_id', '=', c.var.uid).where('course_id', '=', c.req.param('id')).execute();
    return c.json({ code: null, stale: false });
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
  app.put('/api/docs/:kind/:id', bodyLimit({ maxSize: DOC_MAX, onError: c => c.json({ error: t`内容超出大小限制` }, 413) }), async c => {
    const { kind, id } = c.req.param();
    const body = await c.req.json().catch(() => null) as { data?: unknown; rev?: number } | null;
    if (!body?.data || typeof body.data !== 'object') return c.json({ error: t`内容格式错误` }, 400);
    const data = JSON.stringify(body.data);
    const bytes = Buffer.byteLength(data);
    const uid = c.var.uid;
    const { used } = await db.selectFrom('docs').where('user_id', '=', uid)
      .where(eb => eb.not(eb.and([eb('kind', '=', kind), eb('id', '=', id)])))
      .select(eb => eb.fn.coalesce(eb.fn.sum<string>('bytes'), sql<string>`0`).as('used')).executeTakeFirstOrThrow();
    if (Number(used) + bytes > USER_MAX) return c.json({ error: t`存储空间不足，请删除部分课程` }, 413);
    const { rev } = body;
    const saved = await db.insertInto('docs').values({ user_id: uid, kind, id, data, bytes, rev: 1 })
      .onConflict(oc => {
        const set = oc.columns(['user_id', 'kind', 'id']).doUpdateSet({ data, bytes, rev: sql`docs.rev + 1` });
        return rev === undefined ? set : set.where('docs.rev', '=', rev);
      })
      .returning('rev').executeTakeFirst();
    if (saved) return c.json({ rev: saved.rev });
    const now = await db.selectFrom('docs').where('user_id', '=', uid).where('kind', '=', kind).where('id', '=', id).select(['data', 'rev']).executeTakeFirst();
    return c.json({ error: t`数据已被更新`, data: now ? JSON.parse(now.data) : null, rev: now?.rev ?? 0 }, 409);
  });

  app.delete('/api/docs/:kind/:id', async c => {
    const { kind, id } = c.req.param();
    await db.deleteFrom('docs').where('user_id', '=', c.var.uid).where('kind', '=', kind).where('id', '=', id).execute();
    // 课删了就没有地方停用分享了，一起停掉
    if (kind === 'courses') await db.deleteFrom('shares').where('user_id', '=', c.var.uid).where('course_id', '=', id).execute();
    return c.json({ ok: true });
  });

  app.all('/api/*', c => c.json({ error: t`接口不存在` }, 404));
  app.onError((e, c) => { console.error(e); return c.json({ error: t`服务器错误，请稍后再试` }, 500); });
  return { app, auth, db, migrate, sweep };
}
