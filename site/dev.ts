/** 在本机跑网站版：数据库是内嵌的 Postgres，存在 data/site，不用另外安装。 */
import { randomBytes } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { serve } from '@hono/node-server';
import { PGlite } from '@electric-sql/pglite';
import { PGliteDialect } from 'kysely';
import { createSite } from './app.ts';
import { readAdmins } from './config.ts';
import { resend } from './mail.ts';
import { pages } from './pages.ts';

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

const { GITHUB_CLIENT_ID: clientId, GITHUB_CLIENT_SECRET: clientSecret, GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, RESEND_API_KEY, MAIL_FROM } = process.env;
const { app, migrate } = createSite({
  dialect: new PGliteDialect({ pglite: new PGlite(join(DIR, 'db')) }),
  url: `http://localhost:${PORT}`,
  secret,
  admins: readAdmins(process.env.ADMIN_EMAILS),
  ...(GOOGLE_CLIENT_ID && GOOGLE_CLIENT_SECRET && { google: { clientId: GOOGLE_CLIENT_ID, clientSecret: GOOGLE_CLIENT_SECRET } }),
  ...(clientId && clientSecret && { github: { clientId, clientSecret } }),
  sendLink: RESEND_API_KEY && MAIL_FROM ? resend(RESEND_API_KEY, MAIL_FROM) : async (email, link) => console.log(`${email} 的登录链接：${link}`),
});
await migrate();
pages(app);
serve({ fetch: app.fetch, port: PORT, hostname: '127.0.0.1' }, () => {
  console.log(`轻松学网站版（本机试用）：http://localhost:${PORT}\n${RESEND_API_KEY && MAIL_FROM ? '' : '未配置邮件服务，登录链接将显示在此处。'}${GOOGLE_CLIENT_ID ? '' : '未配置 GOOGLE_CLIENT_ID，Google 登录已隐藏。'}${clientId ? '' : '未配置 GITHUB_CLIENT_ID，GitHub 登录已隐藏。'}`);
});
