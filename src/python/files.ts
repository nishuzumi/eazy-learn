/** Pyodide 自己的文件，由我们的网站提供。单独一块，第一次运行代码时才下载。脚本要用原文：开发时 Vite 会改写按网址取的脚本。 */
import { version } from 'pyodide/package.json';
import asm from 'pyodide/pyodide.asm.mjs?raw';
import wasm from 'pyodide/pyodide.asm.wasm?url';
import lock from 'pyodide/pyodide-lock.json?url';
import loader from 'pyodide/pyodide.mjs?raw';
import stdlib from 'pyodide/python_stdlib.zip?url';

/** numpy 这类库从这里下载。 */
export const packages = `https://cdn.jsdelivr.net/pyodide/v${version}/full/`;

const get = async (url: string) => {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url} ${res.status}`);
  return res.blob();
};
export async function load(): Promise<Record<string, Blob>> {
  const [w, s, l] = await Promise.all([wasm, stdlib, lock].map(get));
  return { 'pyodide.mjs': new Blob([loader]), 'pyodide.asm.mjs': new Blob([asm]), 'pyodide.asm.wasm': w, 'python_stdlib.zip': s, 'pyodide-lock.json': l };
}
