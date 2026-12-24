import { lang, pickLang, setLangSource, t, type Lang } from '../shared/i18n/index.ts';

/** 界面语言：用户选过的优先，否则跟随浏览器。要在其他模块之前加载，它们的文案在加载时就定了。 */
const KEY = 'shixue:lang';
const saved = () => { try { return localStorage.getItem(KEY); } catch { return null; } };
const now: Lang = ((s = saved()) => (s === 'zh' || s === 'en' ? s : pickLang(navigator.language)))();
setLangSource(() => now);
document.documentElement.lang = now === 'zh' ? 'zh-CN' : 'en';
document.title = t`轻松学`;

/** 各语言用自己的名字，不翻译。 */
export const LANGS: Record<Lang, string> = { zh: '中文', en: 'English' };

export function switchLang() {
  try { localStorage.setItem(KEY, lang() === 'zh' ? 'en' : 'zh'); } catch { return; }
  // 只在内存里的进度趁这时存一下，见 progress.ts 的 memoryOnly
  dispatchEvent(new Event('langswitch'));
  location.reload();
}
