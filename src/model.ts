import { z } from 'zod';
import { readJson } from '../shared/json.ts';
import { isAdaptive, type Protocol, type Settings } from '../shared/settings.ts';
import { StopError, type Host } from '../shared/tutor.ts';
import { mendTex } from './math.ts';

/** 网站版：浏览器直接连用户自己的模型接口，密钥不经过我们的服务器，localhost 也能连。 */
export type Model = { protocol: Protocol; baseUrl: string; model: string; apiKey: string; effort: Settings['efforts']['custom'] };

/** 这么久一个字都没来就算断了。本地模型第一次加载会很慢。 */
const SILENT_MS = 3 * 60_000;

const isLocal = (url: URL) => ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) || url.hostname.endsWith('.localhost');

/** 浏览器不说为什么连不上，只能按地址猜最可能的原因。 */
export function whyUnreachable(baseUrl: string, page: { protocol: string; origin: string }): string {
  const url = new URL(baseUrl);
  if (isLocal(url)) return `连不上 ${url.host}。确认模型已经启动，并允许 ${page.origin} 访问（Ollama 要设置 OLLAMA_ORIGINS）；浏览器问能不能访问本地网络时，选允许`;
  if (url.protocol === 'http:' && page.protocol === 'https:') return `浏览器不让 https 网页连 ${url.host} 这样的 http 地址。换成 https 地址，或者用本地版柿学`;
  return `连不上 ${url.host}。检查地址和网络；有些服务不允许网页直接调用，那就要用本地版柿学`;
}

function whyRefused(status: number, detail: string): Error {
  if (status === 401 || status === 403) return new StopError(`接口拒绝了请求，检查密钥${detail}`);
  if (status === 404) return new StopError(`没有找到这个接口或模型，检查地址和模型名${detail}`);
  if (status === 429) return new StopError(`用得太频繁，或者额度用完了${detail}`);
  return new Error(`模型接口出错了（${status}）${detail}`);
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
      if (e.error) throw new Error(`模型接口出错了：${String(e.error.message ?? e.error).slice(0, 200)}`);
      const more = anthropic ? e.delta?.text : e.choices?.[0]?.delta?.content;
      if (more) {
        reply += more;
        onText?.(reply);
      }
      cut ||= e.choices?.[0]?.finish_reason === 'length' || e.delta?.stop_reason === 'max_tokens';
    }
    if (cut) throw new Error('模型没写完就停了：它一次能写的太短，换个模型，或调大上下文长度');
    return reply;
  } catch (e) {
    if (stop.signal.aborted) throw new Error('模型太久没有回应');
    throw e;
  } finally {
    clearTimeout(timer!);
  }
}

export const generateWith = (m: Model): Host['generate'] => async ({ schema, instructions, prompt, onText }) => {
  const reply = await complete(m, instructions, `${prompt}\n\n---\n只回复一个 JSON 对象，不要任何其他文字。它必须符合这个 JSON Schema：\n${JSON.stringify(z.toJSONSchema(schema))}`, onText);
  try {
    return schema.parse(mendTex(readJson(reply)));
  } catch (e) {
    console.warn('回复不合格式:', e instanceof Error ? e.message : e, reply.slice(0, 500));
    throw new Error('模型的回复格式不对，再试一次；总是这样就换个模型');
  }
};
