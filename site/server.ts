/** 线上的网站版，配置见 docs/operations.md「部署到 Railway」。本机试用是 dev.ts。 */
import { serve } from '@hono/node-server';
import { PostgresDialect } from 'kysely';
import pg from 'pg';
import { createSite } from './app.ts';
import { readConfig } from './config.ts';
import { resend } from './mail.ts';
import { pages } from './pages.ts';

const config = (() => {
  try { return readConfig(process.env); } catch (e) { console.error((e as Error).message); process.exit(1); }
})();
const pool = new pg.Pool({ connectionString: config.database, max: 10, connectionTimeoutMillis: 10_000 });
// 空闲的连接被数据库断开时会报到这里；不接住，整个服务会退出
pool.on('error', e => console.error('数据库连接断开', e.message));

const { app, db, migrate, sweep } = createSite({
  dialect: new PostgresDialect({ pool }),
  url: config.url,
  secret: config.secret,
  admins: config.admins,
  // Railway 把访客的真实地址放在这里
  ipHeader: 'x-real-ip',
  ...(config.google && { google: config.google }),
  ...(config.github && { github: config.github }),
  ...(config.mail && { sendLink: resend(config.mail.key, config.mail.from) }),
});
await migrate();
const clean = () => void sweep().catch(e => console.error('过期记录没有清掉', e.message));
clean();
setInterval(clean, 60 * 60 * 1000).unref();
pages(app);
const server = serve({ fetch: app.fetch, port: config.port, hostname: '0.0.0.0' }, () => console.log(`轻松学网站版已启动：${config.url}`));

/** 换新版本时先答完手上的请求再退出。 */
for (const signal of ['SIGTERM', 'SIGINT'] as const) process.once(signal, () => {
  server.close(async () => { await db.destroy(); process.exit(0); });
  setTimeout(() => process.exit(0), 8_000).unref();
});
