import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { viteSingleFile } from 'vite-plugin-singlefile';

const api = `http://127.0.0.1:${process.env.PORT ?? 8787}`;

// `--mode demo` 打包成单个 HTML：内置示例课程，不依赖后端。
export default defineConfig(({ mode }) => ({
  plugins: [react(), ...(mode === 'demo' ? [viteSingleFile()] : [])],
  build: { outDir: mode === 'demo' ? 'dist-demo' : 'dist' },
  server: { proxy: { '/api': api } },
}));
