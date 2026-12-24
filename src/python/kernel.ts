import steps from './steps.py?raw';
import worker from './worker.js?raw';
import { lang } from '../../shared/i18n/index.ts';

/**
 * 在浏览器里跑 Python（Pyodide）。课程可能是别人分享的，代码不可信，所以放在 sandbox 的 iframe 里：
 * 它的来源是空的，读不到 localStorage 里的密钥，也带不上登录状态。再套一层 Worker，死循环卡不住页面，也能停。
 */
export type Result = { printed: string; values: [name: string, repr: string][]; error: string | null; /** 缺的模块 */ missing: string | null; /** 插件装了，只是没下载成功 */ known: boolean };
export type Opened = { units: [start: number, end: number][]; error?: string };

export const available = true;
export class Stopped extends Error {}

/** 十几兆，第一次运行时才取，停止后重开不用再取。 */
let files: Promise<{ files: Record<string, Blob>; packages: string }> | undefined;
const getFiles = () => files ??= import('./files.ts')
  .then(async f => ({ files: await f.load(), packages: f.packages }))
  .catch(e => { files = undefined; throw e; });

type Kernel = { frame: HTMLIFrameElement; waiting: Map<number, { ok: (v: any) => void; fail: (e: Error) => void }>; ready: Promise<unknown> };
let kernel: Kernel | undefined;
let last = 0;

function send(k: Kernel, message: object) {
  return new Promise<any>((ok, fail) => {
    if (k !== kernel) return fail(new Stopped());
    const id = ++last;
    k.waiting.set(id, { ok, fail });
    k.frame.contentWindow!.postMessage({ ...message, id }, '*');
  });
}

function start(): Kernel {
  if (kernel) return kernel;
  const frame = document.createElement('iframe');
  frame.setAttribute('sandbox', 'allow-scripts');
  frame.hidden = true;
  frame.title = 'Python';
  const loaded = new Promise(ok => frame.addEventListener('load', ok, { once: true }));
  frame.src = '/python.html';
  const k: Kernel = { frame, waiting: new Map(), ready: Promise.resolve() };
  kernel = k;
  document.body.append(frame);
  k.ready = Promise.all([getFiles(), loaded]).then(([got]) => send(k, { type: 'boot', worker, steps, ...got }));
  // 没启动起来就拆掉，下次点运行时重来
  k.ready.catch(e => shut(k, e));
  return k;
}

addEventListener('message', e => {
  if (!kernel || e.source !== kernel.frame.contentWindow) return;
  if (e.data.crashed) return shut(kernel, new Error(e.data.crashed));
  const waiting = kernel.waiting.get(e.data.id);
  kernel.waiting.delete(e.data.id);
  if ('error' in e.data) waiting?.fail(new Error(e.data.error));
  else waiting?.ok(e.data.value);
});

function shut(k: Kernel, why: Error) {
  if (k !== kernel) return;
  kernel = undefined;
  k.frame.remove();
  for (const { fail } of k.waiting.values()) fail(why);
}

/** 立刻停下正在跑的代码。变量也没了，各代码块下次运行时会把跑过的重跑一遍。 */
export const stop = () => { if (kernel) shut(kernel, new Stopped()); };

/** 一个代码块的运行环境。before 是同一节里前面的代码，先悄悄跑一遍，这样能接着用里面的变量。 */
export class Block {
  private at?: { kernel: Kernel; session: number };
  constructor(private code: string, private before: string[]) {}

  /** 准备好环境，并确保前 done 步已经跑过。modules 是已安装的插件带来的库。 */
  async open(done: number, modules: string[]): Promise<Opened | null> {
    const k = start();
    if (this.at?.kernel === k) return null;
    await k.ready;
    const session = ++last;
    const opened: Opened = await send(k, { type: 'open', session, code: this.code, before: this.before, modules, lang: lang() });
    for (let n = 0; n < done; n++) await send(k, { type: 'step', session, n });
    this.at = { kernel: k, session };
    return opened;
  }

  step = (n: number): Promise<Result> => send(this.at!.kernel, { type: 'step', session: this.at!.session, n });

  /** 清空变量，从头来。 */
  close() {
    if (this.at) send(this.at.kernel, { type: 'close', session: this.at.session }).catch(() => {});
    this.at = undefined;
  }
}
