/** 分享码：8 位，去掉容易看错的 0、O、1、I。别人分享的课在界面里的 id 是 s-<小写的码>，所以进度和自己的课分得开，刷新也打得开。 */
export const LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const newCode = () => [...crypto.getRandomValues(new Uint8Array(8))].map(b => LETTERS[b % 32]).join('');

/** 认出手打的码或整条链接，大小写、空格和横线都不计较；认不出就是 null。 */
export function readCode(text: string): string | null {
  const code = (/#(?:c|read)-s-([a-z0-9]+)/i.exec(text)?.[1] ?? text).toUpperCase().replace(/[\s\-–—_]/g, '');
  return code.length === 8 && [...code].every(c => LETTERS.includes(c)) ? code : null;
}
export const showCode = (code: string) => `${code.slice(0, 4)}-${code.slice(4)}`;
export const sharedId = (code: string) => `s-${code.toLowerCase()}`;
/** 这个课程 id 要是分享来的，给出它的码。 */
export const codeOf = (id: string) => (/^s-[a-z0-9]{8}$/.test(id) ? readCode(id.slice(2)) : null);
