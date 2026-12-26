import { lookup } from 'node:dns/promises';
import { request as http, type IncomingMessage } from 'node:http';
import { request as https } from 'node:https';
import { BlockList, isIP, type LookupFunction } from 'node:net';
import { brotliDecompressSync, gunzipSync, inflateSync } from 'node:zlib';
import { lang, t } from '../shared/i18n/index.ts';
import type { Fetched } from '../shared/source.ts';
import { readHtml, readText } from './html.ts';

/**
 * 抓学习者给的网址。地址是外面来的，所以：
 * 只连公网。先解析域名、查地址，再用查过的那个地址去连，免得查完又换；每次跳转都重新查一遍。
 * 只收网页、纯文本和 PDF，限制大小和总时间，不带 cookie 和任何登录。
 */
const MAX_BYTES = 30 * 1024 * 1024, MAX_HTML = 5 * 1024 * 1024, MAX_HOPS = 5, TIMEOUT = 30_000;

const blocked = new BlockList();
for (const [net, bits] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.31.196.0', 24], ['192.52.193.0', 24], ['192.88.99.0', 24],
  ['192.168.0.0', 16], ['192.175.48.0', 24], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
] as const) blocked.addSubnet(net, bits, 'ipv4');
// IPv6 只放行全球单播 2000::/3，再去掉里面能绕回内网或没有分配给公网的
const open6 = new BlockList();
open6.addSubnet('2000::', 3, 'ipv6');
for (const [net, bits] of [['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['3fff::', 20]] as const) blocked.addSubnet(net, bits, 'ipv6');

/** 是不是公网地址。写成 IPv6 的 IPv4 地址不在 2000::/3 里，一律不放行。 */
export function isPublic(ip: string): boolean {
  const v = isIP(ip);
  if (v === 4) return !blocked.check(ip, 'ipv4');
  return v === 6 && open6.check(ip, 'ipv6') && !blocked.check(ip, 'ipv6');
}

type Resolve = (host: string) => Promise<{ address: string; family: number }[]>;
export type Net = { resolve: Resolve; allowed: (ip: string) => boolean };
const NET: Net = { resolve: host => lookup(host, { all: true }), allowed: isPublic };

const refused = () => t`无法访问该网址，仅支持公开网页`;
/** 解析并检查地址，返回可以连的那一个。有一个不是公网的就拒绝。 */
async function target(url: URL, { resolve, allowed }: Net) {
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new Error(t`网址格式不正确`);
  const host = url.hostname.replace(/^\[|\]$/g, '');
  const found = isIP(host) ? [{ address: host, family: isIP(host) }] : await resolve(host).catch(() => { throw new Error(t`网址不存在，请检查后重试`); });
  if (!found.length || !found.every(a => allowed(a.address))) throw new Error(refused());
  return found[0];
}

async function open(url: URL, net: Net, signal: AbortSignal): Promise<IncomingMessage> {
  const at = await target(url, net);
  signal.throwIfAborted();
  const pinned = ((_host, options, done) => (options.all ? done(null, [at]) : done(null, at.address, at.family))) as LookupFunction;
  return new Promise((ok, fail) => {
    (url.protocol === 'https:' ? https : http)(url, {
      agent: false, signal, lookup: pinned,
      headers: { 'user-agent': 'Mozilla/5.0 (compatible; course-reader)', accept: 'text/html,application/xhtml+xml,text/plain,application/pdf;q=0.9', 'accept-language': lang() === 'zh' ? 'zh-CN,zh;q=0.9,en;q=0.8' : 'en,zh-CN;q=0.5,zh;q=0.4', 'accept-encoding': 'gzip, deflate, br' },
    }, ok).on('error', fail).end();
  });
}

async function body(res: IncomingMessage, max: number): Promise<Buffer> {
  const big = new Error(t`内容过大，最多 ${Math.round(max / 1024 / 1024)} MB`);
  if (Number(res.headers['content-length']) > max) throw big;
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of res as AsyncIterable<Buffer>) {
    if ((size += chunk.length) > max) throw big;
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks);
  const unzip = { gzip: gunzipSync, 'x-gzip': gunzipSync, deflate: inflateSync, br: brotliDecompressSync }[res.headers['content-encoding']?.toLowerCase() ?? ''];
  if (!unzip) return raw;
  try {
    return unzip(raw, { maxOutputLength: max });
  } catch (e) {
    throw (e as NodeJS.ErrnoException).code === 'ERR_BUFFER_TOO_LARGE' ? big : new Error(t`网页内容无法读取`);
  }
}

/** 网页的编码：先看响应头，再看网页自己写的。 */
function decode(raw: Buffer, type: string): string {
  const charset = /charset=["']?([\w-]+)/i.exec(type)?.[1] ?? /<meta[^>]+charset=["']?([\w-]+)/i.exec(raw.subarray(0, 4096).toString('latin1'))?.[1] ?? 'utf-8';
  try { return new TextDecoder(charset).decode(raw); } catch { return new TextDecoder().decode(raw); }
}

/** 从网址路径里取文件名；遇到非 UTF-8 百分号编码（如 GBK）时退回原样，不抛出异常。 */
function fileName(url: URL): string {
  const seg = /[^/]*$/.exec(url.pathname)![0];
  let decoded = seg;
  try {
    decoded = decodeURIComponent(seg.replace(/%(?![\da-f]{2})/gi, '%25'));
  } catch {
    // 非 UTF-8 字节序列无法按 UTF-8 解码，保留原样
  }
  return decoded.slice(0, 200) || url.hostname;
}

export async function fetchPage(address: string, net: Net = NET): Promise<Fetched> {
  const typed = address.trim();
  let url = URL.parse(/^[a-z][a-z\d+.-]*:/i.test(typed) && !/^[\w.-]+:\d+(\/|$)/.test(typed) ? typed : `https://${typed}`);
  if (!url) throw new Error(t`网址格式不正确`);
  const signal = AbortSignal.timeout(TIMEOUT);
  try {
    for (let hop = 0; hop <= MAX_HOPS; hop++) {
      const res = await open(url, net, signal);
      try {
        const status = res.statusCode ?? 0;
        if (status >= 300 && status < 400 && res.headers.location) {
          url = URL.parse(res.headers.location, url);
          if (!url) throw new Error(refused());
          continue;
        }
        if (status !== 200) throw new Error(status === 401 || status === 403 ? t`该网页拒绝访问，可保存为 PDF 后添加` : status === 404 ? t`网页不存在，请检查网址` : t`网页返回错误（${status}）`);
        url.hash = '';
        const type = (res.headers['content-type'] ?? 'text/html').toLowerCase();
        const name = fileName(url);
        if (type.startsWith('application/pdf')) return { pdf: (await body(res, MAX_BYTES)).toString('base64'), name, url: url.href };
        if (/^(text\/html|application\/xhtml\+xml)/.test(type)) return { doc: { ...readHtml(decode(await body(res, MAX_HTML), type), url.hostname), kind: 'web', url: url.href } };
        if (/^text\/(plain|markdown)/.test(type)) return { doc: { name, kind: 'web', url: url.href, parts: readText(decode(await body(res, MAX_HTML), type), name) } };
        throw new Error(t`仅支持网页、纯文本和 PDF 网址`);
      } finally {
        res.destroy();
      }
    }
    throw new Error(t`网页跳转次数过多`);
  } catch (e) {
    if (signal.aborted) throw new Error(t`网页打开超时，请稍后重试`);
    // 我们自己写的提示没有 code，系统和网络错误才有
    if ((e as NodeJS.ErrnoException).code) { console.warn(`没有打开 ${url?.hostname}:`, e); throw new Error(t`网页打开失败，请稍后重试`); }
    throw e;
  }
}
