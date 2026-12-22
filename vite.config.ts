import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { viteSingleFile } from 'vite-plugin-singlefile';

/** `--mode cloud`：打包成一个 HTML，由 src/cloud.ts 顶替 src/api.ts，不需要后端。 */
export default defineConfig(({ mode }) =>
  mode === 'cloud'
    ? {
        plugins: [react(), viteSingleFile()],
        resolve: { alias: [{ find: /^\.\/api\.ts$/, replacement: new URL('./src/cloud.ts', import.meta.url).pathname }] },
        build: { outDir: 'dist-cloud' },
      }
    : {
        plugins: [react()],
        server: { proxy: { '/api': `http://127.0.0.1:${process.env.PORT ?? 8787}` } },
      },
);
