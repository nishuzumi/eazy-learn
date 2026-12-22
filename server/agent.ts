import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { HarnessAgent } from '@ai-sdk/harness/agent';
import { createClaudeCode } from '@ai-sdk/harness-claude-code';
import { Output } from 'ai';
import type { z } from 'zod';
import { createLocalSession } from './local-session.ts';

const WORKSPACE = resolve(process.env.AGENT_WORKSPACE ?? '.agent-workspace');
const MODEL = process.env.AGENT_MODEL ?? 'claude-sonnet-5-6';
const TIMEOUT_MS = 5 * 60_000;

/** 让本机 agent 产出一个符合 schema 的对象。每次调用是一个独立会话。 */
export async function generateObject<T>(o: {
  schema: z.ZodType<T>;
  instructions: string;
  prompt: string;
  onText?: (soFar: string) => void;
}): Promise<T> {
  await mkdir(WORKSPACE, { recursive: true });
  const agent = new HarnessAgent({
    harness: createClaudeCode(),
    model: MODEL,
    reasoning: 'low',
    // 只要文本，不给它读写文件或执行命令的能力。
    activeTools: [],
    // 占位值，永远不会发出去；真实凭证由本机 claude 自己管理，见 local-session.ts。
    auth: { mode: 'direct', env: { ANTHROPIC_API_KEY: 'local-login' } },
    instructions: o.instructions,
    output: Output.object({ schema: o.schema }),
    getSandboxSession: async () => createLocalSession(WORKSPACE),
  });

  const session = await agent.createSession({ sandboxId: 'local' });
  const result = await agent.stream({
    session,
    prompt: o.prompt,
    abortSignal: AbortSignal.timeout(TIMEOUT_MS),
  });
  // 真正的失败原因只出现在流里；不读它，后面只会得到一句「No output generated」。
  let failure: unknown;
  let soFar = '';
  for await (const part of result.fullStream) {
    if (part.type === 'error') failure = part.error;
    if (part.type === 'text-delta') o.onText?.((soFar += part.text));
  }
  if (failure) throw failure instanceof Error ? failure : new Error(String(failure));
  return (await result.output) as T;
}
