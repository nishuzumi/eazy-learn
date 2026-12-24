import { z } from 'zod';

/** 用谁来对话和出题，都通过 Vercel AI SDK 的 harness 驱动。本地版专用，存在 data/settings.json。 */
export const ENGINES = {
  claude: { name: 'Claude Code', hint: '使用 claude 命令行的登录状态' },
  codex: { name: 'Codex', hint: '使用 codex 的登录状态，或 OPENAI_API_KEY' },
  opencode: { name: 'OpenCode', hint: '使用 opencode 的登录状态，或各服务商的 API Key 环境变量' },
  pi: { name: 'Pi', hint: '使用 pi 的登录状态，或各服务商的 API Key 环境变量' },
  custom: { name: '自定义', hint: '填写接口地址，支持 DeepSeek、Kimi、GLM、Ollama 等' },
} as const;
export type Engine = keyof typeof ENGINES;

/** 自定义接口说哪种协议，由 detect.ts 认出来。值是 Pi 的 api 名。 */
export const PROTOCOLS = { 'openai-completions': 'OpenAI', 'anthropic-messages': 'Anthropic' } as const;
export type Protocol = keyof typeof PROTOCOLS;

/** 思考等级。default 就是不指定，由模型自己定。 */
export const EFFORTS = { default: '模型默认', low: '低', medium: '中', high: '高', xhigh: '超高', max: '最高' } as const;
export type Effort = keyof typeof EFFORTS;
/** 自定义接口只有前三级通用，再高的多半不认。 */
export const effortsOf = (engine: Engine): Effort[] => (Object.keys(EFFORTS) as Effort[]).filter(e => engine !== 'custom' || !['xhigh', 'max'].includes(e));
const effort = z.enum(['default', 'low', 'medium', 'high', 'xhigh', 'max']);
/** 默认：Claude Code 按角色自动选，另外三个 agent 用低，自定义接口不指定。 */
export const EFFORT_DEFAULTS = { claude: 'default', codex: 'low', opencode: 'low', pi: 'low', custom: 'default' } as const satisfies Record<Engine, Effort>;

/** Claude 4.6 起用 adaptive 加 effort，更早的和别家的兼容接口用思考预算。 */
export function isAdaptive(model: string): boolean {
  if (!/claude/i.test(model) || /claude-(instant|[123](?!\d))/i.test(model)) return false;
  const four = /-(?:opus|sonnet|haiku)-4(?:[-.](\d)(?!\d))?(?!\d)/i.exec(model);
  return !four || Number(four[1] ?? 0) >= 6;
}

/** 生成时的分工（见 crew.ts）：写讲解和题目、画图、审题、核对图文。没有标的（对话、大纲、助教）不属于哪个角色。 */
export type Role = 'write' | 'draw' | 'proof' | 'check';
const reviews = (role?: Role) => role === 'proof' || role === 'check';
/** Claude Code 能选的模型。 */
export const CLAUDE_MODELS = [
  { id: 'claude-opus-5-6', name: 'Opus 5.6', hint: '质量最高，用量最多' },
  { id: 'claude-sonnet-5-6', name: 'Sonnet 5.6', hint: '质量与用量均衡' },
  { id: 'claude-haiku-5-5', name: 'Haiku 5.5', hint: '用量最少，质量较低' },
] as const;
/** Claude Code 选「自动」时的分工，按 2026-12-24 的实测定的：先看质量，质量一样才选便宜的（见 HANDOFF.md）。 */
const CLAUDE_AUTO: Record<Role | 'other', { model: string; effort: Effort }> = {
  write: { model: 'claude-opus-5-6', effort: 'low' },
  draw: { model: 'claude-opus-5-6', effort: 'low' },
  proof: { model: 'claude-opus-5-6', effort: 'medium' },
  check: { model: 'claude-sonnet-5-6', effort: 'low' },
  other: { model: 'claude-sonnet-5-6', effort: 'low' },
};
/** 这个角色实际用哪个模型、想多久。审题和核对图文用审核模型，其余都用出题模型。
 * 没选的：Claude Code 自动分工；别的 agent 审核跟着出题模型，思考等级由模型自己定。 */
export function forRole<S extends Settings>(s: S, role?: Role): S {
  const { engine } = s, auto = engine === 'claude' ? CLAUDE_AUTO[role ?? 'other'] : null;
  const model = (reviews(role) && s.reviewers[engine]) || (auto && (reviews(role) || !s.models[engine]) ? auto.model : s.models[engine]);
  const effort = auto && s.efforts[engine] === 'default' ? auto.effort : s.efforts[engine];
  return { ...s, models: { ...s.models, [engine]: model }, efforts: { ...s.efforts, [engine]: effort } };
}
/** 各用到一次的角色，每个模型只挑一个：测试连接时逐个试。 */
export function oneEach(s: Settings): (Role | undefined)[] {
  const seen = new Set<string>();
  return ([undefined, 'write', 'proof', 'check'] as const).filter(r => { const m = forRole(s, r).models[s.engine]; return !seen.has(m) && !!seen.add(m); });
}

const line = z.string().trim().max(500);
const models = z.object({ claude: line, codex: line, opencode: line, pi: line, custom: line });
export const NO_MODELS = { claude: '', codex: '', opencode: '', pi: '', custom: '' };
export const Settings = z.object({
  engine: z.enum(['claude', 'codex', 'opencode', 'pi', 'custom']),
  /** 出题模型，每个 agent 各记各的。空的就用它自己的默认模型，Claude Code 则自动分工。 */
  models,
  /** 审题和核对图文用的模型。空的：Claude Code 自动选，别的和出题用同一个。 */
  reviewers: models.default(NO_MODELS),
  efforts: z.object({ claude: effort, codex: effort, opencode: effort, pi: effort, custom: z.enum(['default', 'low', 'medium', 'high']) }),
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
  return urlProblem(s.custom.baseUrl) ?? (s.models.custom ? null : '请选择或填写模型');
}

export const urlProblem = (url: string): string | null =>
  !url ? '请填写接口地址' : URL.canParse(url) && /^https?:\/\//i.test(url) ? null : '接口地址格式不正确';
