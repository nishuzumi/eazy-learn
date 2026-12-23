import { z } from 'zod';

/** 用谁来对话和出题，都通过 Vercel AI SDK 的 harness 驱动。本地版专用，存在 data/settings.json。 */
export const ENGINES = {
  claude: { name: 'Claude Code', hint: '使用 claude 命令行的登录状态', model: 'claude-sonnet-5-6' },
  codex: { name: 'Codex', hint: '使用 codex 的登录状态，或 OPENAI_API_KEY', model: '' },
  opencode: { name: 'OpenCode', hint: '使用 opencode 的登录状态，或各服务商的 API Key 环境变量', model: '' },
  pi: { name: 'Pi', hint: '使用 pi 的登录状态，或各服务商的 API Key 环境变量', model: '' },
  custom: { name: '自定义', hint: '自行配置接口，支持 DeepSeek、Kimi、GLM、Ollama 等', model: '' },
} as const;
export type Engine = keyof typeof ENGINES;

/** 自定义接口说哪种协议。值是 Pi 的 api 名。 */
export const PROTOCOLS = { 'openai-completions': 'OpenAI', 'anthropic-messages': 'Anthropic' } as const;
export type Protocol = keyof typeof PROTOCOLS;

const line = z.string().trim().max(500);
export const Settings = z.object({
  engine: z.enum(['claude', 'codex', 'opencode', 'pi', 'custom']),
  /** 每个 agent 各记各的模型；空的就用它自己的默认模型。 */
  models: z.object({ claude: line, codex: line, opencode: line, pi: line, custom: line }),
  custom: z.object({ protocol: z.enum(['openai-completions', 'anthropic-messages']), baseUrl: line }),
});
export type Settings = z.infer<typeof Settings>;

/** 界面发来的：apiKey 不填表示沿用已存的，空字符串表示清掉。 */
export const SettingsInput = Settings.extend({ apiKey: z.string().trim().max(1000).optional() });
export type SettingsInput = z.infer<typeof SettingsInput>;

/** 给界面看的：只说有没有密钥，不给密钥本身。 */
export type SettingsView = Settings & { hasKey: boolean; /** 网站版：只能用自定义接口，设置存在浏览器里。 */ web?: { email: string } };

/** 缺了什么；都齐了就是 null。 */
export function settingsProblem(s: Settings): string | null {
  if (s.engine !== 'custom') return null;
  if (!URL.canParse(s.custom.baseUrl) || !/^https?:\/\//.test(s.custom.baseUrl)) return '接口地址需以 http:// 或 https:// 开头';
  return s.models.custom ? null : '请填写模型名称';
}
