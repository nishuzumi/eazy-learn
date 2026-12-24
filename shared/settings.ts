import { z } from 'zod';
import { t } from './i18n/index.ts';

/** 用谁来对话和出题，都通过 Vercel AI SDK 的 harness 驱动。本地版专用，存在 data/settings.json。 */
export const ENGINES = {
  claude: { name: 'Claude Code', get hint() { return t`使用 claude 命令行的登录状态`; } },
  codex: { name: 'Codex', get hint() { return t`使用 codex 的登录状态，或 OPENAI_API_KEY`; } },
  opencode: { name: 'OpenCode', get hint() { return t`使用 opencode 的登录状态，或各服务商的 API Key 环境变量`; } },
  pi: { name: 'Pi', get hint() { return t`使用 pi 的登录状态，或各服务商的 API Key 环境变量`; } },
  custom: { get name() { return t`自定义`; }, get hint() { return t`填写接口地址，支持 DeepSeek、Kimi、GLM、Ollama 等`; } },
} as const;
export type Engine = keyof typeof ENGINES;

/** 自定义接口说哪种协议，由 detect.ts 认出来。值是 Pi 的 api 名。 */
export const PROTOCOLS = { 'openai-completions': 'OpenAI', 'anthropic-messages': 'Anthropic' } as const;
export type Protocol = keyof typeof PROTOCOLS;

/** 思考等级。default 就是不指定，由模型自己定。 */
export const EFFORTS = {
  get default() { return t`模型默认`; },
  get low() { return t`低`; },
  get medium() { return t`中`; },
  get high() { return t`高`; },
  get xhigh() { return t`超高`; },
  get max() { return t`最高`; },
};
export type Effort = keyof typeof EFFORTS;
/** 自定义接口只有前三级通用，再高的多半不认。 */
export const effortsOf = (engine: Engine): Effort[] => (Object.keys(EFFORTS) as Effort[]).filter(e => engine !== 'custom' || !['xhigh', 'max'].includes(e));
const effort = z.enum(['default', 'low', 'medium', 'high', 'xhigh', 'max']);
/** 默认：四个 agent 出题用低、审核用中，自定义接口不指定。 */
export const EFFORT_DEFAULTS = { claude: 'low', codex: 'low', opencode: 'low', pi: 'low', custom: 'default' } as const satisfies Record<Engine, Effort>;
export const REVIEW_EFFORT_DEFAULTS = { claude: 'medium', codex: 'medium', opencode: 'medium', pi: 'medium', custom: 'default' } as const satisfies Record<Engine, Effort>;

/** Claude 4.6 起用 adaptive 加 effort，更早的和别家的兼容接口用思考预算。 */
export function isAdaptive(model: string): boolean {
  if (!/claude/i.test(model) || /claude-(instant|[123](?!\d))/i.test(model)) return false;
  const four = /-(?:opus|sonnet|haiku)-4(?:[-.](\d)(?!\d))?(?!\d)/i.exec(model);
  return !four || Number(four[1] ?? 0) >= 6;
}

/** 生成时的分工（见 crew.ts）：写讲解和题目、画图、审题、核对图文。没有标的（对话、大纲、助教）不属于哪个角色。 */
export type Role = 'write' | 'draw' | 'proof' | 'check';
export const reviews = (role?: Role) => role === 'proof' || role === 'check';
/** Claude Code 能选的模型。 */
export const CLAUDE_MODELS = [
  { id: 'claude-opus-5-6', name: 'Opus 5.6', get hint() { return t`质量最高，用量最多`; } },
  { id: 'claude-sonnet-5-6', name: 'Sonnet 5.6', get hint() { return t`质量与用量均衡`; } },
  { id: 'claude-haiku-5-5', name: 'Haiku 5.5', get hint() { return t`用量最少，质量较低`; } },
] as const;
/** 这个角色实际用哪个模型、想多久。审题和核对图文用审核的，没填审核模型就用出题模型；其余都用出题的。 */
export function forRole<S extends Settings>(s: S, role?: Role): S {
  if (!reviews(role)) return s;
  return { ...s, models: { ...s.models, [s.engine]: s.reviewers[s.engine] || s.models[s.engine] }, efforts: s.reviewEfforts };
}
/** 测试连接时问的一句。 */
export const PING = { schema: z.object({ ok: z.boolean() }), instructions: '你在做连接测试。', prompt: '回复 ok 为 true。' };
/** 测试连接时要试的角色：模型和思考等级都一样就只试一次。 */
export function oneEach(s: Settings): Role[] {
  const r = forRole(s, 'proof'), e = s.engine;
  return r.models[e] === s.models[e] && r.efforts[e] === s.efforts[e] ? ['write'] : ['write', 'proof'];
}

const efforts = z.object({ claude: effort, codex: effort, opencode: effort, pi: effort, custom: z.enum(['default', 'low', 'medium', 'high']) });
const line = z.string().trim().max(500);
const models = z.object({ claude: line, codex: line, opencode: line, pi: line, custom: line });
export const NO_MODELS = { claude: '', codex: '', opencode: '', pi: '', custom: '' };
export const Settings = z.object({
  engine: z.enum(['claude', 'codex', 'opencode', 'pi', 'custom']),
  /** 出题模型，每个 agent 各记各的。空的就用它自己的默认模型。 */
  models,
  /** 审题和核对图文用的模型。空的就和出题用同一个。 */
  reviewers: models.default(NO_MODELS),
  /** 出题模型和审核模型各自的思考等级。 */
  efforts,
  reviewEfforts: efforts.default(REVIEW_EFFORT_DEFAULTS),
  custom: z.object({ protocol: z.enum(['openai-completions', 'anthropic-messages']), baseUrl: line }),
});
export type Settings = z.infer<typeof Settings>;

/** 界面发来的：apiKey 不填表示沿用已存的，空字符串表示清掉。 */
export const SettingsInput = Settings.extend({ apiKey: z.string().trim().max(1000).optional() });
export type SettingsInput = z.infer<typeof SettingsInput>;

/** 识别接口用的；apiKey 的规则同上。 */
export const Endpoint = z.object({ baseUrl: line, apiKey: z.string().trim().max(1000).optional() });
export type Endpoint = z.infer<typeof Endpoint>;

/** 给界面看的：只说有没有密钥，不给密钥本身。 */
export type SettingsView = Settings & { hasKey: boolean; /** 网站版：只能用自定义接口，设置存在浏览器里。 */ web?: { email: string } };

/** 缺了什么；都齐了就是 null。 */
export function settingsProblem(s: Settings): string | null {
  if (s.engine !== 'custom') return null;
  return urlProblem(s.custom.baseUrl) ?? (s.models.custom ? null : t`请选择或填写模型`);
}

export const urlProblem = (url: string): string | null =>
  !url ? t`请填写接口地址` : URL.canParse(url) && /^https?:\/\//i.test(url) ? null : t`接口地址格式不正确`;
