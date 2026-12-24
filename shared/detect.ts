import { t } from './i18n/index.ts';
import type { Protocol } from './settings.ts';

/** 接口说哪种协议、整理好的地址、有哪些模型。denied：接口要密钥，或者不认这个密钥。 */
export type Found = { protocol: Protocol; baseUrl: string; models: string[]; denied: boolean };

const WAIT_MS = 10_000;
const VERSION = /\/v\d+[a-z]*\d*$/;

/** 没写 http(s):// 就补上；从文档里整段抄来的地址，去掉末尾的具体接口。 */
export function tidyUrl(typed: string): string {
  const s = typed.trim();
  if (!s) return '';
  const url = /^[a-z][a-z\d+.-]*:\/\//i.test(s) ? s : `${/^(localhost|[^/:]+\.localhost|\d+\.\d+\.\d+\.\d+|\[[\da-f:]+\])([:/]|$)/i.test(s) ? 'http' : 'https'}://${s}`;
  return url.replace(/[?#].*$/, '').replace(/\/+$/, '').replace(/\/(chat\/completions|messages|models)$/, '').replace(/\/+$/, '');
}

type Reply = { status: number; body: any };
/** 连不上就是 null。浏览器里被跨域规则挡住也算。不跟着跳转，免得把密钥带去别的服务器。 */
async function ask(url: string, protocol: Protocol, apiKey: string, post: boolean): Promise<Reply | null> {
  try {
    const res = await fetch(url, {
      method: post ? 'POST' : 'GET',
      redirect: 'error',
      credentials: 'omit',
      signal: AbortSignal.timeout(WAIT_MS),
      headers: {
        ...(post && { 'content-type': 'application/json' }),
        ...(protocol === 'anthropic-messages' && { 'anthropic-version': '2023-06-01', 'anthropic-dangerous-direct-browser-access': 'true' }),
        ...(apiKey && (protocol === 'anthropic-messages' ? { 'x-api-key': apiKey } : { authorization: `Bearer ${apiKey}` })),
      },
      ...(post && { body: '{}' }),
    });
    const text = await res.text();
    let body = null;
    try { body = JSON.parse(text); } catch { /* 不是 JSON，多半是网页 */ }
    return { status: res.status, body };
  } catch {
    return null;
  }
}

const refused = (r: Reply | null) => r?.status === 401 || r?.status === 403;

/** 模型列表；不是列表就是 null。Ollama 一个模型都没有时 data 是 null。 */
function modelsIn(r: Reply | null): string[] | null {
  if (r?.status !== 200 || !r.body) return null;
  const list = Array.isArray(r.body) ? r.body : r.body.data ?? (r.body.object === 'list' ? [] : null);
  if (!Array.isArray(list)) return null;
  const ids = list.map(m => m?.id).filter((id): id is string => typeof id === 'string' && !!id);
  return ids.length || !list.length ? [...new Set(ids)].sort((a, b) => a.localeCompare(b)) : null;
}

/** 空请求被接口自己拒绝，说明接口在；404 或返回网页，说明不在。空请求不会真的生成，不花钱。 */
const exists = (r: Reply | null) => !!r && r.status >= 400 && ![404, 405, 501, 502, 503, 504].includes(r.status) && (!!r.body || refused(r));

/** 只凭一个地址认出协议并取回模型；连不上时由 unreachable 说明原因。 */
export async function detect(typed: string, apiKey: string, unreachable: (baseUrl: string) => string): Promise<Found> {
  const base = tidyUrl(typed);
  const bare = base.replace(/\/v1$/, '');
  // 没写版本号的，多半是漏了 /v1
  const roots = VERSION.test(base) ? [base] : [`${base}/v1`, base];
  const O = 'openai-completions', A = 'anthropic-messages';
  const hinted = /anthropic/i.test(base);

  const [lists, openai, anthropic] = await Promise.all([
    Promise.all([
      ...roots.map(async root => ({ root, r: await ask(`${root}/models`, O, apiKey, false) })),
      ask(`${bare}/v1/models?limit=1000`, A, apiKey, false).then(r => ({ root: `${bare}/v1`, r })),
    ]),
    Promise.all(roots.map(async root => ({ root, r: await ask(`${root}/chat/completions`, O, apiKey, true) }))),
    ask(`${bare}/v1/messages`, A, apiKey, true),
  ]);
  const replies = [...lists.map(l => l.r), ...openai.map(o => o.r), anthropic];
  if (replies.every(r => !r)) throw new Error(unreachable(base));

  const listed = lists.map(l => ({ ...l, models: modelsIn(l.r) })).filter(l => l.models);
  const list = listed.find(l => l.models!.length) ?? listed[0];
  const chat = openai.filter(o => exists(o.r));
  // 有列表的那个地址优先
  const at = chat.find(o => o.root === list?.root) ?? chat[0];
  const talksA = exists(anthropic);
  // 两种都在时用 OpenAI 协议，除非地址、列表或报错的样子说明它是 Anthropic 的
  const looksA = hinted || (list ? list.r!.body.data?.[0]?.type === 'model' && !list.r!.body.object : anthropic?.body?.type === 'error' && at?.r?.body?.type === 'error');
  const protocol = talksA && (looksA || !at) ? A : at ? O : list ? (looksA ? A : O) : null;
  if (!protocol) throw new Error(t`未识别到兼容接口，请检查地址`);

  return {
    protocol,
    baseUrl: protocol === A ? bare : at?.root ?? list!.root,
    models: list?.models ?? [],
    denied: !list && replies.some(refused),
  };
}
