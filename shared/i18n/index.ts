/**
 * 界面文案的中英文。中文原文写在代码里，也是词典的键：t`已学 ${n} 个词条` 对应 '已学 {0} 个词条'。
 * 没有译文时显示中文。给模型的提示词不翻译，不要用 t。
 */
import { account } from './account.ts';
import { core } from './core.ts';
import { learn } from './learn.ts';

export type Lang = 'zh' | 'en';
/** 译文。要按数量变单复数、或要换语序以外的处理时，写成函数，参数依次是各个 ${}。 */
export type Dictionary = Record<string, string | ((...args: string[]) => string)>;
export const EN: Dictionary = { ...learn, ...account, ...core };

let source: () => Lang = () => 'zh';
/** 语言从哪里来：浏览器里是用户选的（src/lang.ts），服务器上是这次请求带的（server/lang.ts）。 */
export const setLangSource = (f: () => Lang) => { source = f; };
export const lang = () => source();

/** 指定语言时固定用它，否则每次调用时才读取界面语言。 */
export const translator = (language?: Lang) => (parts: TemplateStringsArray, ...args: (string | number)[]): string => {
  const text = args.map(String);
  const fill = (s: string) => s.replace(/\{(\d+)\}/g, (_, i) => text[+i]);
  const key = parts.reduce((s, p, i) => `${s}{${i - 1}}${p}`);
  const en = (language ?? lang()) === 'en' ? EN[key] : undefined;
  return typeof en === 'function' ? en(...text) : fill(en ?? key);
};

/** 每次调用时才决定语言。shared/、server/、site/ 会同时服务两种语言，不要在模块顶层调用；src/ 切换语言时整页重新加载，可以。 */
export const t = translator();

/** 从浏览器的语言设置里挑：中文用中文，其他都用英文。 */
export const pickLang = (wanted: string | undefined): Lang => (!wanted || wanted === '*' || /^\s*zh\b/i.test(wanted) ? 'zh' : 'en');
/** 课程是用哪种语言写的。 */
export const langOf = (title: string): Lang => (/[\u4e00-\u9fff]/.test(title) ? 'zh' : 'en');
/** 和界面同一种语言的课排在前面，其余次序不变。 */
export const ownLangFirst = <T extends { title: string }>(list: T[]): T[] => [...list].sort((a, b) => +(langOf(b.title) === lang()) - +(langOf(a.title) === lang()));
/** 英文的数量词：1 course、2 courses。 */
export const plural = (n: string, one: string, many = `${one}s`) => `${n} ${n === '1' ? one : many}`;
