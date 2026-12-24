import { serveStatic } from '@hono/node-server/serve-static';
import type { Hono } from 'hono';
import { compress } from 'hono/compress';
import { secureHeaders } from 'hono/secure-headers';
import { privacy } from './privacy.ts';

/** 网页文件，来自 `vite build --mode site`。脚本和样式的文件名带哈希，可以一直缓存；首页每次都要问有没有更新。 */
export function pages(app: Hono<any>) {
  // 运行课程代码的隔离页要嵌在自己的页面里，见 src/python/kernel.ts。
  // 放在 secureHeaders 前面，最后才改，不然会被它盖成 DENY
  app.use('/python.html', async (c, next) => { await next(); c.header('x-frame-options', 'SAMEORIGIN'); });
  // 不带 includeSubDomains：同一个域名下可能还有别的网站
  app.use('*', secureHeaders({ strictTransportSecurity: 'max-age=15552000', xFrameOptions: 'DENY', referrerPolicy: 'same-origin' }), compress());
  app.get('/privacy', c => {
    const asked = c.req.query('lang');
    c.header('cache-control', 'no-cache');
    c.header('vary', 'accept-language');
    return c.html(privacy(asked === 'zh' || asked === 'en' ? asked : undefined));
  });
  app.use('/assets/*', serveStatic({ root: './dist-site', onFound: (_, c) => c.header('cache-control', 'public, max-age=31536000, immutable') }));
  app.use('*', serveStatic({ root: './dist-site', onFound: (_, c) => c.header('cache-control', 'no-cache') }));
}
