import { serveStatic } from '@hono/node-server/serve-static';
import type { Hono } from 'hono';
import { compress } from 'hono/compress';
import { secureHeaders } from 'hono/secure-headers';

/** 网页文件，来自 `vite build --mode site`。脚本和样式的文件名带哈希，可以一直缓存；首页每次都要问有没有更新。 */
export function pages(app: Hono<any>) {
  // 不带 includeSubDomains：同一个域名下可能还有别的网站
  app.use('*', secureHeaders({ strictTransportSecurity: 'max-age=15552000', xFrameOptions: 'DENY', referrerPolicy: 'same-origin' }), compress());
  app.use('/assets/*', serveStatic({ root: './dist-site', onFound: (_, c) => c.header('cache-control', 'public, max-age=31536000, immutable') }));
  app.use('*', serveStatic({ root: './dist-site', onFound: (_, c) => c.header('cache-control', 'no-cache') }));
}
