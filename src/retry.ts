/** 读到为止：失败了隔 1、2、4 秒再试，之后每 5 秒一次。比如后端比页面晚启动。返回的函数用来停下。 */
export function retry<T>(job: () => Promise<T>, done: (x: T) => void, failed: (e: Error) => void = () => {}, wait = 1000): () => void {
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const run = (ms: number) => void job().then(
    x => { if (!stopped) done(x); },
    e => {
      if (stopped) return;
      failed(e);
      if (!stopped) timer = setTimeout(run, ms, Math.min(ms * 2, wait * 5));
    },
  );
  run(wait);
  return () => { stopped = true; clearTimeout(timer); };
}
