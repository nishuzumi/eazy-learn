/**
 * 讲解卡里的示意图。课程文件里存的是 SVG 原文，但课程可能来自别人，所以不直接当 HTML 用：
 * 这里按白名单解析成节点，界面再逐个画出来。脚本、样式、链接和外部资源都进不来。
 * 颜色只能写色名，真正的颜色在 src/styles.css 的 .figure 里，换主题或改风格时旧图跟着变。
 */
const HUES = ['main', 'blue', 'leaf', 'plum', 'gold'] as const;
export const TONES = ['ink', 'soft', 'line', 'paper', 'on', 'white', 'dark', 'skin', 'skin-deep', ...HUES, ...HUES.map(h => `${h}-deep` as const), ...HUES.map(h => `${h}-bg` as const)] as const;
export type Tone = (typeof TONES)[number];

export type Shape = {
  tag: string;
  /** 已检查过的属性，名字照 SVG 的写法。 */
  attrs: Record<string, string>;
  fill?: Tone | 'none';
  stroke?: Tone | 'none';
  /** 线的末端带箭头。 */
  arrow?: boolean;
  children: (Shape | string)[];
};
export type Figure = { width: number; height: number; viewBox: string; /** 图的文字说明，取自 <title>。 */ title: string; shapes: (Shape | string)[] };

const TAGS = new Set(['svg', 'g', 'line', 'path', 'rect', 'circle', 'ellipse', 'polyline', 'polygon', 'text', 'tspan', 'title']);
/** 画不出来也不影响图的元素，整个略过。箭头由界面提供，模型自己写的定义用不上。 */
const SKIP = new Set(['defs', 'desc']);
const ATTRS = new Set(['x', 'y', 'x1', 'y1', 'x2', 'y2', 'dx', 'dy', 'cx', 'cy', 'r', 'rx', 'ry', 'width', 'height', 'd', 'points', 'transform', 'opacity', 'fill-opacity', 'stroke-opacity', 'stroke-width', 'stroke-dasharray', 'stroke-linecap', 'stroke-linejoin', 'font-size', 'font-weight', 'text-anchor', 'dominant-baseline']);
/** 数字、路径命令和 middle、rotate(…) 这类关键字；没有冒号、引号、井号，写不出地址。 */
const VALUE = /^[\w\s.,()+%-]*$/;
const MAX_LENGTH = 14000;
const MAX_NODES = 300;

const ENTITY: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
const decode = (s: string) => s.replace(/&(?:#(\d{1,6})|#x([\da-f]{1,5})|(\w+));/gi, (raw, dec?: string, hex?: string, name?: string) => {
  if (name) return ENTITY[name] ?? raw;
  const n = dec ? Number(dec) : parseInt(hex!, 16);
  return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : raw;
});

/** 读不懂或含有不允许的内容时抛错，错误信息说明原因。 */
export function parseFigure(svg: string): Figure {
  if (svg.length > MAX_LENGTH) throw new Error('图太大');
  const root: Shape = { tag: '', attrs: {}, children: [] };
  const stack = [root];
  let skipping = 0;
  let nodes = 0;
  let viewBox = '';
  let title = '';
  let at = 0;
  const say = (raw: string) => {
    const top = stack.at(-1)!;
    if (skipping || !raw.trim()) return;
    if (top.tag === 'title') title ||= decode(raw).replace(/\s+/g, ' ').trim();
    else if (top.tag === 'text' || top.tag === 'tspan') top.children.push(decode(raw).replace(/\s+/g, ' '));
    else throw new Error('图里有游离的文字');
  };

  for (const m of svg.trim().replace(/<!--[\s\S]*?-->/g, '').matchAll(/([^<]*)(?:<(\/?)([a-zA-Z][\w-]*)((?:\s+[\w:-]+\s*=\s*(?:"[^"<]*"|'[^'<]*'))*)\s*(\/?)>|$)/g)) {
    // 中间有读不懂的片段时，两次匹配接不上
    if (m.index !== at) throw new Error('图的格式不对');
    at += m[0].length;
    const [, before, close, tag, rawAttrs, self] = m;
    say(before);
    if (!tag) continue;
    if (SKIP.has(tag)) { if (!self) skipping += close ? -1 : 1; continue; }
    if (skipping) continue;
    if (!TAGS.has(tag)) throw new Error(`图里不能用 <${tag}>`);
    if (close) {
      if (stack.length < 2 || stack.pop()!.tag !== tag) throw new Error('图的标签没有配对');
      continue;
    }
    if ((tag === 'svg') !== (stack.length === 1) || (tag === 'svg' && root.children.length)) throw new Error('图要以一个 <svg> 为根');
    if (++nodes > MAX_NODES) throw new Error('图太复杂');

    const shape: Shape = { tag, attrs: {}, children: [] };
    for (const [, name, a, b] of rawAttrs.matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) {
      const value = (a ?? b).trim();
      if (tag === 'svg' && name === 'viewBox') viewBox = value;
      else if (name === 'fill' || name === 'stroke') {
        if (value !== 'none' && !(TONES as readonly string[]).includes(value)) throw new Error(`图里不能用颜色 ${value.slice(0, 20)}`);
        shape[name] = value as Tone | 'none';
      } else if (name === 'marker-end') shape.arrow = value !== 'none';
      else if (tag !== 'svg' && ATTRS.has(name)) {
        if (!VALUE.test(value) || /NaN|undefined|Infinity/.test(value)) throw new Error(`图的 ${name} 不对`);
        shape.attrs[name] = value;
      }
    }
    if (tag !== 'title') stack.at(-1)!.children.push(shape);
    if (!self) stack.push(shape);
  }
  if (at !== svg.trim().replace(/<!--[\s\S]*?-->/g, '').length || stack.length !== 1 || skipping) throw new Error('图不完整');

  const box = viewBox.split(/[\s,]+/).map(Number);
  if (box.length !== 4 || !box.every(Number.isFinite) || box[2] <= 0 || box[3] <= 0) throw new Error('图缺少 viewBox');
  const [svgRoot] = root.children as Shape[];
  if (!svgRoot.children.length) throw new Error('图是空的');
  if (!title) throw new Error('图缺少 <title>');
  return { width: box[2], height: box[3], viewBox: box.join(' '), title, shapes: svgRoot.children };
}

/** 没有问题返回 null，否则返回原因。 */
export function figureProblem(svg: string): string | null {
  try { parseFigure(svg); return null; } catch (e) { return (e as Error).message; }
}

/** 哪种底色上能写哪些颜色的字，深浅主题里都看得清。改配色（styles.css 的 .figure）时要一起核对。 */
export function readableOn(ground: Tone | 'none'): readonly Tone[] {
  if (ground === 'gold' || ground === 'white' || ground.startsWith('skin')) return ['dark'];
  if (ground === 'main' || ground === 'blue' || ground === 'leaf' || ground === 'plum') return ['on'];
  if (ground === 'dark' || ground.endsWith('-deep')) return ['white'];
  if (ground === 'ink' || ground === 'soft') return ['paper'];
  if (ground === 'line') return ['ink'];
  return ['ink', 'soft', 'main', 'blue', 'leaf', 'plum'];
}

type Box = { tone: Tone; ground: Tone | 'none' | null; text: string; x1: number; y1: number; x2: number; y2: number };
/** 能画出来，但看着有毛病的地方：文字出界、互相重叠、压在直线上、和底色分不清。字宽是估的，只报明显的；带 transform 的不查。 */
export function figureFlaws(svg: string): string[] {
  const { viewBox, shapes } = parseFigure(svg);
  const [left, top, width, height] = viewBox.split(' ').map(Number);
  const boxes: Box[] = [];
  const lines: number[][] = [];
  /** 画过的色块，后画的在上面。tone 为 null 的是不规则形状，不知道盖住了哪里。 */
  const grounds: { tone: Tone | null; has: (x: number, y: number) => boolean }[] = [];
  const walk = (nodes: (Shape | string)[], from: Record<string, string>, stroke?: string, fill?: Tone | 'none') => {
    for (const n of nodes) {
      if (typeof n === 'string' || n.attrs.transform) continue;
      const a = { ...from, ...n.attrs };
      const s = n.stroke ?? stroke;
      const num = (k: string, or = 0) => parseFloat(n.attrs[k] ?? '') || or;
      const f = n.fill ?? fill;
      if (f && f !== 'none' && n.tag !== 'g' && n.tag !== 'text' && n.tag !== 'tspan') {
        // 半透明的色块近似成浅底
        const faint = Number(a.opacity ?? 1) * Number(a['fill-opacity'] ?? 1) < 0.6;
        const [x, y, w, h] = [num('x'), num('y'), num('width'), num('height')];
        const [cx, cy, rx, ry] = [num('cx'), num('cy'), num('r') || num('rx'), num('r') || num('ry')];
        if (n.tag === 'rect') grounds.push({ tone: faint ? 'paper' : f, has: (px, py) => px >= x && px <= x + w && py >= y && py <= y + h });
        else if (n.tag === 'circle' || n.tag === 'ellipse') grounds.push({ tone: faint ? 'paper' : f, has: (px, py) => ((px - cx) / rx) ** 2 + ((py - cy) / ry) ** 2 <= 1 });
        else if (n.tag !== 'line') grounds.push({ tone: null, has: () => true });
      }
      if (n.tag === 'line' && s && s !== 'none') lines.push([num('x1'), num('y1'), num('x2'), num('y2'), parseFloat(a['stroke-width']) || 4, n.arrow ? 1 : 0]);
      if (n.tag === 'text' && n.children.every(c => typeof c === 'string')) {
        const text = n.children.join('').trim();
        const size = parseFloat(a['font-size']) || 16;
        const w = [...text].reduce((sum, c) => sum + (c > '\u2e7f' ? 1 : 0.56), 0) * size;
        const x1 = num('x') + num('dx') - (a['text-anchor'] === 'middle' ? w / 2 : a['text-anchor'] === 'end' ? w : 0);
        const y2 = num('y') + num('dy') + size * (/middle|central/.test(a['dominant-baseline'] ?? '') ? 0.4 : 0.1);
        const under = grounds.findLast(g => g.has(x1 + w / 2, y2 - size * 0.4));
        if (text) boxes.push({ text, tone: f && f !== 'none' ? f : 'ink', ground: under ? under.tone : 'none', x1, x2: x1 + w, y1: y2 - size * 0.85, y2 });
      }
      walk(n.children, Object.fromEntries(['stroke-width', 'font-size', 'text-anchor', 'dominant-baseline', 'opacity', 'fill-opacity'].flatMap(k => (a[k] ? [[k, a[k]]] : []))), s, f);
    }
  };
  walk(shapes, {});

  const flaws: string[] = [];
  boxes.forEach((b, i) => {
    if (b.x1 < left - 2 || b.x2 > left + width + 2 || b.y1 < top - 2 || b.y2 > top + height + 2) flaws.push(`文字「${b.text}」超出画面`);
    for (const o of boxes.slice(i + 1)) if (Math.min(b.x2, o.x2) - Math.max(b.x1, o.x1) > 2 && Math.min(b.y2, o.y2) - Math.max(b.y1, o.y1) > 2) flaws.push(`文字「${b.text}」和「${o.text}」重叠`);
    if (b.ground && !readableOn(b.ground).includes(b.tone)) flaws.push(`文字「${b.text}」看不清：${b.ground === 'none' ? '画面底色' : b.ground} 上不能用 ${b.tone}，改用 ${readableOn(b.ground).join('、')}`);
    // 箭头宽、长都约是线粗的 3.6 倍（见 Figure.tsx 的 marker）
    const hit = lines.some(([x1, y1, x2, y2, w, arrow]) => Array.from({ length: 101 }, (_, k) => k / 100).some(k => {
      const r = (arrow && Math.hypot(x2 - x1, y2 - y1) * (1 - k) < w * 2.5 ? w * 1.4 : w / 2) - 2;
      const [x, y] = [x1 + (x2 - x1) * k, y1 + (y2 - y1) * k];
      return x > b.x1 - r && x < b.x2 + r && y > b.y1 - r && y < b.y2 + r;
    }));
    if (hit) flaws.push(`文字「${b.text}」压在线上`);
  });
  return flaws;
}
