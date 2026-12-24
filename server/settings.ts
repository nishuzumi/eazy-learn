import { chmod, mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { t } from '../shared/i18n/index.ts';
import { CLAUDE_MODELS, EFFORT_DEFAULTS, NO_MODELS, REVIEW_EFFORT_DEFAULTS, Settings, type Endpoint, type SettingsInput, type SettingsView } from '../shared/settings.ts';

const FILE = join(resolve(process.env.DATA_DIR ?? 'data'), 'settings.json');
const [opus, sonnet] = CLAUDE_MODELS;
const DEFAULTS: Settings = {
  engine: 'claude',
  models: { ...NO_MODELS, claude: process.env.AGENT_MODEL ?? opus.id },
  reviewers: { ...NO_MODELS, claude: process.env.AGENT_MODEL ?? sonnet.id },
  efforts: EFFORT_DEFAULTS,
  reviewEfforts: REVIEW_EFFORT_DEFAULTS,
  custom: { protocol: 'openai-completions', baseUrl: '' },
};

/** 设置文件坏了：原因要让用户看到，其他内部错误不给看。 */
export class BadSettings extends Error {}
export type Saved = Settings & { apiKey: string };

/** 没设置过就用默认的；文件坏了要报错，不悄悄换成别的 agent。 */
export async function loadSettings(): Promise<Saved> {
  let raw: string;
  try {
    raw = await readFile(FILE, 'utf8');
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return { ...DEFAULTS, apiKey: '' };
    throw e;
  }
  try {
    const data = JSON.parse(raw);
    return { ...Settings.parse(data), apiKey: typeof data.apiKey === 'string' ? data.apiKey : '' };
  } catch {
    throw new BadSettings(t`设置文件 settings.json 无法读取，请修正或删除后重试`);
  }
}

/** 这个地址该用哪个密钥。已存的只发给原来那个服务器：换了地址要重新填，免得发错地方。 */
export async function keyFor({ baseUrl, apiKey }: Endpoint): Promise<string> {
  if (apiKey !== undefined) return apiKey;
  const old = await loadSettings().catch(() => null);
  return old && origin(old.custom.baseUrl) === origin(baseUrl) ? old.apiKey : '';
}
export const withKey = async ({ apiKey, ...s }: SettingsInput): Promise<Saved> => ({ ...s, apiKey: await keyFor({ baseUrl: s.custom.baseUrl, apiKey }) });
const origin = (url: string) => (URL.canParse(url) ? new URL(url).origin : '');

/** 里面可能有密钥，所以只有本人能读。 */
export async function saveSettings(s: Saved) {
  await mkdir(dirname(FILE), { recursive: true });
  const tmp = `${FILE}.${process.pid}.${Date.now()}.tmp`;
  await writeFile(tmp, JSON.stringify(s, null, 2) + '\n', { mode: 0o600 });
  await chmod(tmp, 0o600);
  await rename(tmp, FILE);
}

export const viewSettings = ({ apiKey, ...s }: Saved): SettingsView => ({ ...s, hasKey: !!apiKey });
