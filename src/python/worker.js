// 在隔离的 iframe 里的 Worker 中运行，见 kernel.ts。只收发纯数据。
// sandbox 里开不了 module 类型的 Worker，只能用 classic 的。Pyodide 靠 importScripts 认出 classic 并拒绝运行，
// 但这里用得上的 import() 都正常，所以去掉它。
self.importScripts = undefined;

let ready;
const sessions = new Map();

async function boot({ files, steps, packages }) {
  // 页面已经把 Python 的文件交过来了，这里没有权限再去取；只有 numpy 这类库从 CDN 下载
  const download = self.fetch;
  self.fetch = (url, init) => {
    const file = files[String(url?.url ?? url).split('/').pop()];
    return file ? Promise.resolve(new Response(file)) : download(url, init);
  };
  const load = name => import(URL.createObjectURL(files[name].slice(0, files[name].size, 'text/javascript')));
  const [{ loadPyodide }, { default: createPyodideModule }] = await Promise.all([load('pyodide.mjs'), load('pyodide.asm.mjs')]);
  const lock = JSON.parse(await files['pyodide-lock.json'].text());
  const py = await loadPyodide({ createPyodideModule, indexURL: packages, lockFileContents: lock, packageBaseUrl: packages, env: { HOME: '/home/pyodide', MPLBACKEND: 'AGG' }, stdout() {}, stderr() {} });
  py.runPython(steps);
  return { py, lock };
}

/** 要下载的包：标准库里单独打包的，和已安装插件的。 */
function packagesFor(py, lock, code, modules) {
  const allowed = py.toPy(modules);
  const found = py.globals.get('imports')(code, allowed);
  const names = found.toJs().map(n => n.split('.')[0]);
  found.destroy();
  allowed.destroy();
  return Object.values(lock.packages).filter(p => p.imports?.some(i => names.includes(i.split('.')[0]))).map(p => p.name);
}

async function handle(m) {
  if (m.type === 'boot') { await (ready = boot(m)); return null; }
  const { py, lock } = await ready;
  if (m.type === 'close') { sessions.get(m.session)?.session.destroy(); sessions.delete(m.session); return null; }
  if (m.type === 'open') {
    for (const code of [...m.before, m.code]) {
      // 下载不了的先放着，执行到 import 时再报
      try { await py.loadPackage(packagesFor(py, lock, code, m.modules), { messageCallback() {}, errorCallback() {} }); } catch {}
    }
    const Session = py.globals.get('Session');
    const before = py.toPy(m.before);
    try {
      const session = Session(m.code, before, m.lang);
      sessions.set(m.session, { session, modules: m.modules });
      return { units: py.globals.get('list')(session.lines()).toJs() };
    } catch (e) {
      // 代码本身有语法错误，一行都跑不了
      if (e.type !== 'SyntaxError' && e.type !== 'IndentationError' && e.type !== 'TabError') throw e;
      return { units: [], error: String(e.message).trim().split('\n').pop() };
    } finally { before.destroy(); Session.destroy(); }
  }
  const { session, modules } = sessions.get(m.session);
  const result = session.step(m.n);
  const out = result.toJs({ dict_converter: Object.fromEntries });
  result.destroy();
  return { ...out, error: out.error ?? null, missing: out.missing ?? null, known: !!out.missing && modules.includes(out.missing) };
}

self.onmessage = async ({ data: m }) => {
  try { self.postMessage({ id: m.id, value: await handle(m) }); }
  catch (e) { self.postMessage({ id: m.id, error: String(e?.message ?? e) }); }
};
