import { AsyncLocalStorage } from 'node:async_hooks';
import type { MiddlewareHandler } from 'hono';
import { pickLang, setLangSource, type Lang } from '../shared/i18n/index.ts';

/** 这次请求用哪种语言。请求里开始的后台任务（出题等）也沿用它。本地版和网站版共用。 */
const store = new AsyncLocalStorage<Lang>();
setLangSource(() => store.getStore() ?? 'zh');

/** 界面用 x-lang 说明语言；直接打开的网页按浏览器的语言。 */
export const withLang: MiddlewareHandler = (c, next) => {
  const chosen = c.req.header('x-lang');
  return store.run(chosen === 'zh' || chosen === 'en' ? chosen : pickLang(c.req.header('accept-language')), next);
};
export const inLang = <T>(lang: Lang, job: () => T) => store.run(lang, job);
