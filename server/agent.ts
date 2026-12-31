import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { HarnessAgent } from '@ai-sdk/harness/agent';
import type { z } from 'zod';
import { t } from '../shared/i18n/index.ts';
import { jsonOnly, readReply } from '../shared/json.ts';
import { forRole, type Effort, type Role } from '../shared/settings.ts';
import { mendTex } from '../src/math.ts';
import type { Picture } from '../shared/source.ts';
import { explain, setup } from './engines.ts';
import { createLocalSession } from './local-session.ts';
import { loadSettings, type Saved } from './settings.ts';

const WORKSPACE = resolve(process.env.AGENT_WORKSPACE ?? '.agent-workspace');
/** 想得越久，等得越久。 */
const timeout = (effort: Effort) => (['high', 'xhigh', 'max'].includes(effort) ? 15 : 5) * 60_000;

type Request<T> = {
  schema: z.ZodType<T>;
  instructions: string;
  prompt: string;
  role?: Role;
  /** 随提示词一起给模型看的图。直接放在消息里，不用给它读文件的工具。 */
  images?: Picture[];
  onText?: (soFar: string) => void;
};

/** 让设置里选的 agent 产出一个符合 schema 的对象。每次都重新读设置，改了马上生效。 */
export const generateObject = async <T>(o: Request<T>): Promise<T> => generateWith(await loadSettings(), o);

/** 每次调用是一个独立会话。 */
export async function generateWith<T>(saved: Saved, o: Request<T>): Promise<T> {
  const s = forRole(saved, o.role);
  await mkdir(WORKSPACE, { recursive: true });
  // 每次用自己的空文件夹，用完删掉；不然每问一次就留下一个
  const dir = await mkdtemp(join(WORKSPACE, 'run-'));
  const local = createLocalSession(dir);
  const effort = s.efforts[s.engine];
  const agent = new HarnessAgent({
    ...setup(s),
    ...(effort !== 'default' && { reasoning: effort }),
    // 只要文本，不给它读写文件或执行命令的能力。
    activeTools: [],
    instructions: o.instructions,
    getSandboxSession: async () => local,
  });

  // 模型可能写到一半停下来思考，再另起一段从头写，所以分段记
  const reply: string[] = [];
  let filteredAt = -1;
  try {
    const session = await agent.createSession({ sandboxId: 'local' });
    // 不是每个 harness 都支持结构化输出，所以统一把格式写进提示，回来再校验。
    const prompt = `${o.prompt}\n\n---\n${jsonOnly(o.schema)}`;
    const result = await agent.stream({
      session,
      prompt: o.images?.length ? [{ role: 'user', content: [...o.images.map(i => ({ type: 'image' as const, image: i.data, mediaType: i.mediaType })), { type: 'text', text: prompt }] }] : prompt,
      abortSignal: AbortSignal.timeout(timeout(effort)),
    });
    // 真正的失败原因只出现在流里。
    let failure: unknown;
    for await (const part of result.fullStream) {
      if (part.type === 'error') failure = part.error;
      // 被拦截后模型可能又补一段说明，最后正常结束，所以每一步都看。
      if ((part.type === 'finish-step' || part.type === 'finish') && part.finishReason === 'content-filter') filteredAt = reply.length;
      if (part.type === 'text-start') reply.push('');
      if (part.type === 'text-delta') {
        reply.push((reply.pop() ?? '') + part.text);
        o.onText?.(reply.at(-1)!);
      }
    }
    if (failure) throw failure;
  } catch (e) {
    throw explain(s, e);
  } finally {
    await local.stop();
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  }

  const parse = (x: unknown) => o.schema.parse(mendTex(x));
  try {
    if (filteredAt > 0 && filteredAt < reply.length) {
      try { return readReply(reply.slice(filteredAt), parse); } catch {}
    }
    return readReply(reply, parse);
  } catch (e) {
    if (filteredAt >= 0) throw new Error(t`内容被模型的安全检查拦截，可能是误判。可以在「设置」中更换模型，或先学其他内容`);
    console.warn('回复不合格式:', e instanceof Error ? e.message : e, reply.join('\n⏎\n').slice(0, 4000));
    throw new Error(t`模型返回格式错误，请重试或更换模型`);
  }
}
