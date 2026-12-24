/** 逗号分开的邮箱，统一成小写。 */
export const readAdmins = (text = '') => text.split(',').map(x => x.trim().toLowerCase()).filter(Boolean);

/** 线上的配置。缺了或写错就不启动，免得带着问题上线。 */
export function readConfig(env: Record<string, string | undefined>) {
  const wrong: string[] = [];
  const need = (name: string) => { const v = env[name]?.trim(); if (!v) wrong.push(`缺少 ${name}`); return v ?? ''; };
  /** 两个要么都填，要么都不填。 */
  const pair = (a: string, b: string) => (env[a]?.trim() || env[b]?.trim() ? [need(a), need(b)] as const : null);

  const database = need('DATABASE_URL');
  const secret = need('AUTH_SECRET');
  if (secret && secret.length < 32) wrong.push('AUTH_SECRET 至少 32 个字符，可用 openssl rand -base64 32 生成');
  // 没写就用 Railway 送的域名
  const address = env.SITE_URL?.trim() || (env.RAILWAY_PUBLIC_DOMAIN ? `https://${env.RAILWAY_PUBLIC_DOMAIN}` : need('SITE_URL'));
  let url = '';
  if (address) {
    const u = URL.canParse(address) ? new URL(address) : null;
    if (u && (u.protocol === 'https:' || (u.protocol === 'http:' && u.hostname === 'localhost'))) url = u.origin;
    else wrong.push('SITE_URL 须以 https:// 开头');
  }
  const github = pair('GITHUB_CLIENT_ID', 'GITHUB_CLIENT_SECRET');
  const google = pair('GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET');
  const mail = pair('RESEND_API_KEY', 'MAIL_FROM');
  if (!google && !github && !mail) wrong.push('Google、GitHub 和邮箱登录至少配置一种');
  const admins = readAdmins(env.ADMIN_EMAILS);
  for (const a of admins) if (!/^[^\s@]+@[^\s@]+$/.test(a)) wrong.push(`ADMIN_EMAILS 里的「${a}」不是邮箱`);
  if (wrong.length) throw new Error(`配置有误：\n${wrong.map(w => `- ${w}`).join('\n')}`);
  return {
    database, secret, url, admins, port: Number(env.PORT) || 8080,
    google: google && { clientId: google[0], clientSecret: google[1] },
    github: github && { clientId: github[0], clientSecret: github[1] },
    mail: mail && { key: mail[0], from: mail[1] },
  };
}
