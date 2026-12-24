import { z } from 'zod';
import { readJson } from '../shared/json.ts';
import { isAdaptive, reviews, type Protocol, type Settings } from '../shared/settings.ts';
import { StopError, type Host } from '../shared/tutor.ts';
import { mendTex } from './math.ts';

/** 网站版：浏览器直接连用户自己的模型接口，密钥不经过我们的服务器，localhost 也能连。 */
export type Model = { protocol: Protocol; baseUrl: string; model: string; /** 审题和核对图文用的，空的就用 model。 */ reviewer?: string; apiKey: string; effort: Settings['efforts']['custom']; /** 审核用的，没有就用 effort。 */ reviewEffort?: Settings['efforts']['custom'] };

/** 这么久一个字都没来就算断了。本地模型第一次加载会很慢。 */
const SILENT_MS = 3 * 60_000;

const isLocal = (url: URL) => ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) || url.hostname.endsWith('.localhost');

/** 浏览器不说为什么连不上，只能按地址猜最可能的原因。 */
export function whyUnreachable(baseUrl: string, page: { protocol: string; origin: string }): string {
  const url = new URL(baseUrl);
  if (isLocal(url)) return `无法连接 ${url.host}。请确认模型已启动，且允许 ${page.origin} 访问（Ollama 需设置 OLLAMA_ORIGINS），并在浏览器中允许访问本地网络`;
  if (url.protocol === 'http:' && page.protocol === 'https:') return `浏览器禁止 https 页面访问 http 地址 ${url.host}。请使用 https 地址或本地版轻松学`;
  return `无法连接 ${url.host}。请检查地址和网络。部分服务不支持网页直接调用，请使用本地版轻松学`;
}

function whyRefused(status: number, detail: string): Error {
  if (status === 401 || status === 403) return new StopError(`接口拒绝请求，请检查密钥${detail}`);
  if (status === 404) return new StopError(`接口或模型不存在，请检查地址和模型名称${detail}`);
  if (status === 429) return new StopError(`请求过于频繁或额度已用尽${detail}`);
  return new Error(`模型接口错误（${status}）${detail}`);
}

/** 逐条读出 SSE 里的 JSON。 */
async function* events(body: ReadableStream<Uint8Array>, alive: () => void) {
  const reader = body.pipeThrough(new TextDecoderStream() as ReadableWritablePair<string, Uint8Array>).getReader();
  let rest = '';
  for (;;) {
    const { value, done } = await reader.read();
    alive();
    rest += value ?? '';
    const lines = rest.split(/\r?\n/);
    rest = done ? '' : lines.pop()!;
    for (const line of lines) {
      const data = line.startsWith('data:') ? line.slice(5).trim() : '';
      if (data && data !== '[DONE]') yield JSON.parse(data);
    }
    if (done) return;
  }
}

/** 思考等级怎么传，各家不一样。没选就什么都不传。 */
function thinking({ protocol, baseUrl, model, effort }: Model): object {
  if (effort === 'default') return {};
  if (protocol === 'anthropic-messages') {
    return isAdaptive(model)
      ? { thinking: { type: 'adaptive' }, output_config: { effort } }
      : { thinking: { type: 'enabled', budget_tokens: { low: 2048, medium: 8192, high: 16384 }[effort] } };
  }
  const host = new URL(baseUrl).hostname;
  if (/(^|\.)(bigmodel\.cn|z\.ai)$/.test(host)) return { thinking: { type: 'enabled' } };
  return { reasoning_effort: effort, ...(/(^|\.)deepseek\.com$/.test(host) && { thinking: { type: 'enabled' } }) };
}

async function complete(m: Model, system: string, user: string, onText?: (soFar: string) => void): Promise<string> {
  const anthropic = m.protocol === 'anthropic-messages';
  const base = m.baseUrl.replace(/\/+$/, '');
  const stop = new AbortController();
  let timer: ReturnType<typeof setTimeout>;
  const alive = () => { clearTimeout(timer); timer = setTimeout(() => stop.abort(), SILENT_MS); };
  alive();
  try {
    const res = await fetch(anthropic ? `${base.replace(/\/v1$/, '')}/v1/messages` : `${base}/chat/completions`, {
      method: 'POST',
      signal: stop.signal,
      credentials: 'omit',
      headers: {
        'content-type': 'application/json',
        ...(anthropic && { 'anthropic-version': '2023-06-01', 'anthropic-dangerous-direct-browser-access': 'true' }),
        ...(m.apiKey && (anthropic ? { 'x-api-key': m.apiKey } : { authorization: `Bearer ${m.apiKey}` })),
      },
      body: JSON.stringify({
        model: m.model, stream: true, ...thinking(m),
        ...(anthropic
          ? { max_tokens: 32000, system, messages: [{ role: 'user', content: user }] }
          : { messages: [{ role: 'system', content: system }, { role: 'user', content: user }] }),
      }),
    }).catch(e => {
      if (stop.signal.aborted) throw e;
      throw new StopError(whyUnreachable(m.baseUrl, location));
    });
    if (!res.ok) {
      const said = await res.text().catch(() => '');
      let detail = '';
      try { const e = JSON.parse(said).error; detail = typeof e === 'string' ? e : e?.message ?? ''; } catch { /* 不是 JSON 就不显示 */ }
      throw whyRefused(res.status, detail && `：${detail.slice(0, 200)}`);
    }
    let reply = '';
    let cut = false;
    for await (const e of events(res.body!, alive)) {
      if (e.error) throw new Error(`模型接口错误：${String(e.error.message ?? e.error).slice(0, 200)}`);
      const more = anthropic ? e.delta?.text : e.choices?.[0]?.delta?.content;
      if (more) {
        reply += more;
        onText?.(reply);
      }
      cut ||= e.choices?.[0]?.finish_reason === 'length' || e.delta?.stop_reason === 'max_tokens';
    }
    if (cut) throw new Error('模型输出被截断，请更换模型或增大上下文长度');
    return reply;
  } catch (e) {
    if (stop.signal.aborted) throw new Error('模型响应超时');
    throw e;
  } finally {
    clearTimeout(timer!);
  }
}

export const generateWith = (m: Model): Host['generate'] => async ({ schema, instructions, prompt, role, onText }) => {
  const use = reviews(role) ? { ...m, model: m.reviewer || m.model, effort: m.reviewEffort ?? m.effort } : m;
  const reply = await complete(use, instructions, `${prompt}\n\n---\n只回复一个 JSON 对象，不要任何其他文字。它必须符合这个 JSON Schema：\n${JSON.stringify(z.toJSONSchema(schema))}`, onText);
  try {
    return schema.parse(mendTex(readJson(reply)));
  } catch (e) {
    console.warn('回复不合格式:', e instanceof Error ? e.message : e, reply.slice(0, 500));
    throw new Error('模型返回格式错误，请重试或更换模型');
  }
};
