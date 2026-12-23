/** 在本机跑网站版：数据库是内嵌的 Postgres，存在 data/site，不用另外安装。 */
import { randomBytes } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { PGlite } from '@electric-sql/pglite';
import { PGliteDialect } from 'kysely';
import { createSite } from './app.ts';
import { resend } from './mail.ts';

const PORT = Number(process.env.PORT ?? 8788);
const DIR = join(resolve(process.env.DATA_DIR ?? 'data'), 'site');
await mkdir(DIR, { recursive: true });
/** 登录状态靠它签名；存下来，重启后不用重新登录。 */
const secretFile = join(DIR, 'secret');
const secret = await readFile(secretFile, 'utf8').catch(async () => {
  const made = randomBytes(32).toString('base64');
  await writeFile(secretFile, made, { mode: 0o600 });
  return made;
});

const { GITHUB_CLIENT_ID: clientId, GITHUB_CLIENT_SECRET: clientSecret, RESEND_API_KEY, MAIL_FROM } = process.env;
const { app, migrate } = createSite({
  dialect: new PGliteDialect({ pglite: new PGlite(join(DIR, 'db')) }),
  url: `http://localhost:${PORT}`,
  secret,
  ...(clientId && clientSecret && { github: { clientId, clientSecret } }),
  sendLink: RESEND_API_KEY && MAIL_FROM ? resend(RESEND_API_KEY, MAIL_FROM) : async (email, link) => console.log(`${email} 的登录链接：${link}`),
});
await migrate();
app.use('*', serveStatic({ root: './dist-site' }));
serve({ fetch: app.fetch, port: PORT, hostname: '127.0.0.1' }, () => {
  console.log(`柿学网站版（本机试用）：http://localhost:${PORT}\n${RESEND_API_KEY && MAIL_FROM ? '' : '没有配置发信，登录链接会显示在这里。'}${clientId ? '' : '没有配置 GITHUB_CLIENT_ID，GitHub 登录不显示。'}`);
});
