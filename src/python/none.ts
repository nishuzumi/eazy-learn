/** 云端版打包成一个 HTML，带不了 Python 的十几兆文件，顶替 kernel.ts，代码只显示不能运行。 */
import type { Block as Real, Opened, Result } from './kernel.ts';
import { t } from '../../shared/i18n/index.ts';
export type { Opened, Result };
export const available = false;
export class Stopped extends Error {}
export const stop = () => {};
export class Block implements Pick<Real, 'open' | 'step' | 'close'> {
  constructor(_code: string, _before: string[]) {}
  open = async (_done: number, _modules: string[]): Promise<Opened | null> => null;
  step = async (_n: number): Promise<Result> => { throw new Error(t`不支持`); };
  close() {}
}
