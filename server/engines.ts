import type { HarnessAgentSettings } from '@ai-sdk/harness/agent';
import { createClaudeCode } from '@ai-sdk/harness-claude-code';
import { createCodex } from '@ai-sdk/harness-codex';
import { createOpenCode } from '@ai-sdk/harness-opencode';
import { createPi } from '@ai-sdk/harness-pi';
import { t } from '../shared/i18n/index.ts';
import { isAdaptive } from '../shared/settings.ts';
import { StopError } from '../shared/tutor.ts';
import type { Saved } from './settings.ts';

type Setup = Pick<HarnessAgentSettings, 'harness' | 'auth' | 'model'>;

/** 读各家命令行自己存的登录；环境变量里有 API Key 时优先用它。令牌过期时由 harness 刷新并写回去。 */
const OWN_LOGIN = { readHostUserCredentials: true } as const;

/** 设置里选的 agent 对应哪个 harness。加一个 agent 只需要改这里和 shared/settings.ts。 */
export function setup(s: Saved): Setup {
  const model = s.models[s.engine] || undefined;
  switch (s.engine) {
    case 'claude':
      // 占位值，永远不会发出去；真实凭证由 claude 自己管理，见 local-session.ts。
      return { harness: createClaudeCode(), model, auth: { mode: 'direct', env: { ANTHROPIC_API_KEY: 'local-login' } } };
    case 'codex':
      return { harness: createCodex(), model, auth: OWN_LOGIN };
    case 'opencode':
      return { harness: createOpenCode(), model, auth: OWN_LOGIN };
    case 'pi':
      return { harness: createPi(), model, auth: OWN_LOGIN };
    case 'custom':
      return custom(s);
  }
}

/** 自定义接口：借 Pi 来跑，把你填的地址登记成它的一个模型来源。 */
function custom({ custom: c, models, efforts, apiKey }: Saved): Setup {
  const anthropic = c.protocol === 'anthropic-messages';
  const typed = c.baseUrl.replace(/\/+$/, '');
  // Anthropic 协议会自己补 /v1；填没填都行
  const baseUrl = anthropic ? typed.replace(/\/v1$/, '') : typed;
  const key = apiKey || 'none';
  const thinks = efforts.custom !== 'default';
  return {
    harness: createPi({
      providers: {
        custom: {
          name: '自定义', baseUrl, apiKey: key, api: c.protocol,
          // 没填密钥就别带占位的 none：有的接口不带能用，带错反而拒绝。null 会让 SDK 去掉这个头
          ...(!apiKey && { headers: { [anthropic ? 'x-api-key' : 'Authorization']: null as unknown as string } }),
          // 第三方的 Anthropic 接口有的认 x-api-key，有的认 Bearer，两个都给
          ...(anthropic && apiKey && new URL(baseUrl).hostname !== 'api.anthropic.com' && { headers: { Authorization: `Bearer ${apiKey}` } }),
          models: [{
            id: models.custom, name: models.custom, reasoning: thinks, input: ['text', 'image'],
            cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, contextWindow: 128_000,
            // 思考也算在输出长度里
            maxTokens: thinks ? 32_000 : 16_000,
            ...(anthropic
              ? thinks && isAdaptive(models.custom) && { compat: { forceAdaptiveThinking: true } }
              // 兼容接口多半不认 OpenAI 的新字段。选了思考等级时，怎么传由 Pi 按地址决定
              : { compat: { supportsDeveloperRole: false, supportsStore: false, ...(!thinks && { supportsReasoningEffort: false }) } }),
          }],
        },
      },
    }),
    // 必须带前缀：同名的官方模型会优先匹配，密钥就发到别处去了
    model: `custom/${models.custom}`,
    // harness 要求有一份登录；请求用的是上面 custom 自己的密钥
    auth: { mode: 'direct', provider: 'anthropic', env: { ANTHROPIC_API_KEY: 'unused' } },
  };
}

const LOGIN = {
  claude: () => t`Claude Code 未登录或登录已过期，请在终端运行 claude auth login`,
  codex: () => t`Codex 未登录或登录已过期，请在终端运行 codex login`,
  opencode: () => t`OpenCode 未登录或登录已过期，请在终端运行 opencode auth login`,
  pi: () => t`Pi 未登录或登录已过期，请在终端运行 pi，再输入 /login`,
  custom: () => t`密钥无效，请在「设置」中检查`,
};

/** 接口可能把请求里的凭证写进错误消息。登录失败只给操作提示，其他报错先去掉密钥。 */
export function explain(s: Saved, e: unknown): Error {
  const message = e instanceof Error ? e.message : String(e);
  if (/\b401\b|unauthori[sz]ed|failed to authenticate|not logged in|auth login|invalid.{0,12}api.?key|invalid_grant|refresh.{0,30}token|no .{0,40}(api key|credential|login).{0,20} found/i.test(message)) {
    return new StopError(LOGIN[s.engine]());
  }
  if (s.engine === 'custom' && s.apiKey) return new Error(message.replaceAll(s.apiKey, '***'));
  return e instanceof Error ? e : new Error(message);
}
