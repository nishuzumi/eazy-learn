import { chmod, mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { ENGINES, Settings, type SettingsInput, type SettingsView } from '../shared/settings.ts';

const FILE = join(resolve(process.env.DATA_DIR ?? 'data'), 'settings.json');
const DEFAULTS: Settings = {
  engine: 'claude',
  models: { claude: process.env.AGENT_MODEL ?? ENGINES.claude.model, codex: '', opencode: '', pi: '', custom: '' },
  custom: { protocol: 'openai-completions', baseUrl: '' },
};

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
    return { ...Settings.parse({ ...DEFAULTS, ...data }), apiKey: typeof data.apiKey === 'string' ? data.apiKey : '' };
  } catch {
    throw new Error('设置文件 settings.json 无法读取，请修正或删除后重试');
  }
}

export const withKey = async ({ apiKey, ...s }: SettingsInput): Promise<Saved> => {
  const old = await loadSettings().catch(() => null);
  // 已存的密钥只发给原来那个服务器：换了地址要重新填，免得发错地方。
  const same = !!old && origin(old.custom.baseUrl) === origin(s.custom.baseUrl);
  return { ...s, apiKey: apiKey ?? (same ? old.apiKey : '') };
};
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
