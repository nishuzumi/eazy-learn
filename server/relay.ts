import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Readable } from 'node:stream';

/** harness 要求沙箱做的事：发往某个地址的请求，认出占位密钥，换上真的。 */
export type Rule = {
  match: { host: string; path?: { startsWith?: string }; headers?: readonly { key?: { exact?: string }; value?: { exact?: string } }[] };
  transform: { headers: Record<string, string> };
};

const literal = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const HOP = ['host', 'connection', 'content-length', 'transfer-encoding', 'accept-encoding'];

/**
 * 云端沙箱有网络代理来换密钥，本机没有，所以在 127.0.0.1 开一个只活这一次会话的转发。
 * 只有带着这次随机占位密钥的请求才转发，而且只转到规则写明的那个地址。
 */
export function createRelay() {
  let server: Server | undefined;
  const routes: { upstream: string; rule: Rule }[] = [];

  /** 把命令里的真实地址换成转发地址。 */
  async function rewrite(command: string, rules: readonly Rule[]): Promise<string> {
    for (const rule of rules) {
      const path = rule.match.path?.startsWith ?? '';
      const at = new RegExp(`https?://${literal(rule.match.host)}(?::\\d+)?${literal(path)}(?![\\w-])`);
      const upstream = at.exec(command)?.[0];
      if (!upstream) continue;
      const port = await listen();
      command = command.replaceAll(upstream, `http://127.0.0.1:${port}/${routes.push({ upstream, rule }) - 1}`);
    }
    return command;
  }

  async function listen() {
    if (!server) {
      server = createServer(async (req, res) => {
        const [, index, rest] = /^\/(\d+)(\/[^?]*(?:\?.*)?)$/.exec(req.url ?? '') ?? [];
        const route = routes[Number(index)];
        const known = route?.rule.match.headers?.length && route.rule.match.headers.every(h => h.key?.exact && h.value?.exact && req.headers[h.key.exact.toLowerCase()] === h.value.exact);
        if (!route || !known || rest.includes('..')) return void res.writeHead(403).end();
        try {
          const headers = new Headers();
          for (const [k, v] of Object.entries(req.headers)) if (v && !HOP.includes(k)) headers.set(k, String(v));
          for (const [k, v] of Object.entries(route.rule.transform.headers)) headers.set(k, v);
          const gone = new AbortController();
          res.on('close', () => gone.abort());
          const body = req.method === 'GET' || req.method === 'HEAD' ? undefined : (Readable.toWeb(req) as ReadableStream);
          const got = await fetch(route.upstream + rest, { method: req.method, headers, body, duplex: 'half', redirect: 'manual', signal: gone.signal } as RequestInit);
          res.writeHead(got.status, Object.fromEntries([...got.headers].filter(([k]) => !HOP.includes(k) && k !== 'content-encoding')));
          if (got.body) Readable.fromWeb(got.body as never).on('error', () => res.destroy()).pipe(res);
          else res.end();
        } catch {
          if (!res.headersSent) res.writeHead(502);
          res.end();
        }
      });
      await new Promise<void>((ok, fail) => server!.once('error', fail).listen(0, '127.0.0.1', ok));
      server.unref();
    }
    return (server.address() as AddressInfo).port;
  }

  return { rewrite, close: () => { server?.close(); server?.closeAllConnections(); server = undefined; } };
}
