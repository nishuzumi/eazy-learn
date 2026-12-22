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

/** `--mode cloud`：打包成一个 HTML，由 src/cloud.ts 顶替 src/api.ts，不需要后端。 */
export default defineConfig(({ mode }) =>
  mode === 'cloud'
    ? {
        plugins: [slimKatex, tailwind(), react(), viteSingleFile()],
        resolve: { alias: [{ find: /^\.\/api\.ts$/, replacement: new URL('./src/cloud.ts', import.meta.url).pathname }] },
        build: { outDir: 'dist-cloud' },
      }
    : {
        plugins: [slimKatex, tailwind(), react()],
        server: { proxy: { '/api': `http://127.0.0.1:${process.env.PORT ?? 8787}` } },
      },
);
