import { defineConfig } from 'vite';
import tailwind from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { viteSingleFile } from 'vite-plugin-singlefile';

/** KaTeX 的样式每个字体带三种格式，现在的浏览器只用 woff2；去掉另外两种，单文件版能小一兆多。 */
const slimKatex = {
  name: 'slim-katex',
  enforce: 'pre' as const,
  transform: (code: string, id: string) => (/katex[^/]*\.css/.test(id) ? code.replace(/,\s*url\([^)]*\.(?:woff|ttf)\)\s*format\([^)]*\)/g, '') : undefined),
};

/** 网站版：浏览器里存着模型密钥，所以只许跑我们自己的脚本。要连用户填的任意接口，connect-src 不能收紧。 */
const guard = {
  name: 'guard',
  transformIndexHtml: () => [{ tag: 'meta', injectTo: 'head-prepend' as const, attrs: { 'http-equiv': 'Content-Security-Policy', content: "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self' data:; img-src 'self' data: blob:; frame-src 'self'; connect-src 'self' http: https:; base-uri 'none'; form-action 'self'" } }],
};

/** `--mode site`：网站版，由 src/web.ts 顶替，后端在 site/。`--mode cloud`：打包成一个 HTML，由 src/cloud.ts 顶替 src/api.ts，不需要后端。 */
export default defineConfig(({ mode }) =>
  mode === 'cloud'
    ? {
        plugins: [slimKatex, tailwind(), react(), viteSingleFile()],
        resolve: { alias: [{ find: /^\.\/api\.ts$/, replacement: new URL('./src/cloud.ts', import.meta.url).pathname }, { find: /^\.\/python\/kernel\.ts$/, replacement: new URL('./src/python/none.ts', import.meta.url).pathname }] },
        publicDir: false as const,
        build: { outDir: 'dist-cloud' },
      }
    : mode === 'site'
    ? {
        plugins: [slimKatex, tailwind(), react(), guard],
        resolve: { alias: [{ find: /^\.\/api\.ts$/, replacement: new URL('./src/web.ts', import.meta.url).pathname }] },
        build: { outDir: 'dist-site' },
      }
    : {
        plugins: [slimKatex, tailwind(), react()],
        server: { proxy: { '/api': `http://127.0.0.1:${process.env.PORT ?? 8787}` } },
      },
);
