import { allConcepts, type Course } from '../shared/course.ts';

/**
 * 知识图的几种画法。每种都分两步：place 决定节点放哪，draw 按节点位置画线和底色。
 * 分开是为了「自由」样式：拖动节点后只需要重画线。
 */
export type Style = 'git' | 'free' | 'river' | 'stars';
export const STYLES: { id: Style; name: string; hint: string }[] = [
  { id: 'git', name: '分支', hint: '从上往下学，一条线是一章' },
  { id: 'free', name: '自由', hint: '节点可以拖动，箭头指向后学的' },
  { id: 'river', name: '河流', hint: '顺着水流往下学' },
  { id: 'stars', name: '星图', hint: '光点流向后学的，学会就点亮' },
];

export type Box = { id: string; x: number; y: number; width: number; height: number };
export type Line = { id: string; source: string; target: string; path: string; from: number; to: number };
/** 底图上的装饰：章节的底色或主干。color 是章节序号。 */
export type Shape = { color: number; path: string; width: number };
export type Sign = { id: string; color: number; x: number; y: number };
export type Drawing = { lines: Line[]; shapes: Shape[]; signs: Sign[] };

const LANE = 46;
const noise = (i: number, k: number) => { const v = Math.sin(i * 127.1 + k * 311.7) * 43758.5453; return v - Math.floor(v) - 0.5; };

/** 章节的直接前置：本章知识点依赖到的其他章节。 */
export function moduleDeps(course: Course): Map<string, string[]> {
  const home = homes(course);
  return new Map(course.modules.map(m => [m.id, [...new Set(m.concepts.flatMap(c => c.prereqs.map(p => course.modules[home.get(p)!].id)))].filter(id => id !== m.id)]));
}
/** 知识点 → 所在章节的序号。 */
export const homes = (course: Course) => new Map(course.modules.flatMap((m, i) => m.concepts.map(c => [c.id, i] as const)));

/** 深度：最长的前置链有几步。先修只指向更早的知识点，按顺序走一遍就够。 */
function depths(course: Course) {
  const d = new Map<string, number>();
  for (const c of allConcepts(course)) d.set(c.id, Math.max(-1, ...c.prereqs.map(p => d.get(p)!)) + 1);
  return d;
}

export function place(course: Course, style: Style, keywords: boolean): Box[] {
  if (style === 'git') return placeGit(course, keywords);
  if (style === 'river') return layered(course, keywords).boxes;
  return placeForce(course, style, keywords);
}

export function draw(course: Course, style: Style, boxes: Box[], keywords: boolean): Drawing {
  const at = new Map(boxes.map(b => [b.id, b]));
  const home = homes(course);
  const pairs = allConcepts(course).flatMap(c => c.prereqs.map(p => ({ id: `${p}>${c.id}`, source: p, target: c.id, from: home.get(p)!, to: home.get(c.id)! })));
  if (style === 'git') return drawGit(course, at, pairs);
  if (style === 'river') {
    const { routes } = layered(course, keywords);
    return { lines: pairs.map(e => ({ ...e, path: smooth(routes.get(e.id)!) })), shapes: [], signs: signs(course, at, -26) };
  }
  if (style === 'free') return { lines: pairs.map(e => ({ ...e, path: connector(at.get(e.source)!, at.get(e.target)!) })), shapes: blobs(course, at), signs: signs(course, at, -30) };
  return {
    lines: pairs.map((e, i) => {
      const [a, b] = [core(at.get(e.source)!), core(at.get(e.target)!)];
      const bow = noise(i, 3) * 0.24;
      return { ...e, path: `M${a.x},${a.y} Q${(a.x + b.x) / 2 - (b.y - a.y) * bow},${(a.y + b.y) / 2 + (b.x - a.x) * bow} ${b.x},${b.y}` };
    }),
    shapes: [],
    signs: signs(course, at, -26).map(s => ({ ...s, x: s.x - 11 })), // 名牌宽 150，星星的盒子宽 128，对齐中线
  };
}

/** 章节名挂在本章最靠上的知识点上方。 */
const signs = (course: Course, at: Map<string, Box>, dy: number): Sign[] =>
  course.modules.map((m, color) => {
    const top = m.concepts.map(c => at.get(c.id)!).reduce((a, b) => (b.y < a.y ? b : a));
    return { id: m.id, color, x: top.x, y: top.y + dy };
  });

/* ---------- 分支 ---------- */

function placeGit(course: Course, keywords: boolean): Box[] {
  const d = depths(course);
  const home = homes(course);
  const row = keywords ? 60 : 44;
  // 按深度排，能同时学的章节就会交错推进，看得出分叉
  return [...allConcepts(course)]
    .sort((a, b) => d.get(a.id)! - d.get(b.id)! || home.get(a.id)! - home.get(b.id)!)
    .map((c, i) => ({ id: c.id, x: 0, y: i * row, width: course.modules.length * LANE + 330, height: row }));
}
export const laneX = (color: number) => 24 + color * LANE;

function drawGit(course: Course, at: Map<string, Box>, pairs: Omit<Line, 'path'>[]): Drawing {
  const mid = (id: string) => at.get(id)!.y + at.get(id)!.height / 2;
  const lanes = course.modules.map(m => m.concepts.map(c => mid(c.id)).sort((a, b) => a - b));
  return {
    signs: [],
    shapes: lanes.map((ys, color) => ({ color, width: 3, path: `M${laneX(color)},${ys[0]} V${ys[ys.length - 1]}` })),
    lines: pairs.map(e => {
      const [x1, y1, x2, y2] = [laneX(e.from), mid(e.source), laneX(e.to), mid(e.target)];
      const h = y2 - y1;
      if (e.from !== e.to) return { ...e, path: `M${x1},${y1} C${x1},${y1 + h * 0.55} ${x2},${y2 - h * 0.55} ${x2},${y2}` };
      // 同一条支线上隔着别的知识点时，从旁边绕一下
      const between = lanes[e.from].some(y => y > y1 && y < y2);
      return { ...e, path: between ? `M${x1},${y1} C${x1 - 22},${y1 + 26} ${x1 - 22},${y2 - 26} ${x1},${y2}` : `M${x1},${y1} V${y2}` };
    }),
  };
}

/* ---------- 河流：分层，长线经过的每一层都留出河道 ---------- */

type Slot = { id: string; real: boolean; width: number; x: number; up: Slot[]; down: Slot[] };

function layered(course: Course, keywords: boolean) {
  const d = depths(course);
  const rows: Slot[][] = [];
  const add = (id: string, row: number, real: boolean) => {
    const s: Slot = { id, real, width: real ? 176 : 26, x: 0, up: [], down: [] };
    (rows[row] ??= []).push(s);
    return s;
  };
  const real = new Map(allConcepts(course).map(c => [c.id, add(c.id, d.get(c.id)!, true)]));
  const chains = new Map<string, Slot[]>();
  for (const c of allConcepts(course)) for (const p of c.prereqs) {
    const chain = [real.get(p)!];
    for (let r = d.get(p)! + 1; r < d.get(c.id)!; r++) chain.push(add(`${p}>${c.id}`, r, false));
    chain.push(real.get(c.id)!);
    chain.slice(1).forEach((s, i) => { s.up.push(chain[i]); chain[i].down.push(s); });
    chains.set(`${p}>${c.id}`, chain);
  }

  const GAP = 30;
  const mean = (a: Slot[]) => a.reduce((n, s) => n + s.x, 0) / a.length;
  const spread = (row: Slot[]) => {
    // 保持左右次序，把重叠的推开，再整体移回原来的重心
    const want = mean(row);
    for (let i = 1; i < row.length; i++) row[i].x = Math.max(row[i].x, row[i - 1].x + (row[i - 1].width + row[i].width) / 2 + GAP);
    const shift = want - mean(row);
    for (const s of row) s.x += shift;
  };
  for (const row of rows) { row.forEach((s, i) => { s.x = (i - (row.length - 1) / 2) * 200; }); }
  for (let pass = 0; pass < 24; pass++) {
    const down = pass % 2 === 0;
    for (const row of down ? rows : [...rows].reverse()) {
      for (const s of row) {
        const near = down ? s.up : s.down;
        if (near.length) s.x = mean(near) * 0.85; // 往中间收，免得越摊越宽
      }
      row.sort((a, b) => a.x - b.x);
      spread(row);
    }
  }

  const step = keywords ? 112 : 94;
  const height = keywords ? 60 : 42;
  const y = new Map(rows.flatMap((row, r) => row.map(s => [s, r * step + (s.real ? noise(r, s.x) * 14 : 0)] as const)));
  const boxes = [...real].map(([id, s]) => ({ id, x: s.x - s.width / 2, y: y.get(s)!, width: s.width, height }));
  const routes = new Map([...chains].map(([id, chain]) => [id, chain.map(s => ({ x: s.x, y: y.get(s)! + height / 2 }))]));
  return { boxes, routes };
}

const smooth = (pts: { x: number; y: number }[]) =>
  pts.slice(1).reduce((p, b, i) => {
    const h = (b.y - pts[i].y) / 2;
    return `${p} C${pts[i].x},${pts[i].y + h} ${b.x},${b.y - h} ${b.x},${b.y}`;
  }, `M${pts[0].x},${pts[0].y}`);

/* ---------- 自由、星图：力导向，结果是确定的，同一门课每次一样 ---------- */

/** 星星的中心（文字在星星下面）。 */
export const core = (b: Box) => ({ x: b.x + b.width / 2, y: b.y + 24 });

function placeForce(course: Course, style: 'free' | 'stars', keywords: boolean): Box[] {
  const free = style === 'free';
  const d = depths(course);
  const home = homes(course);
  const w = free ? 168 : 128;
  const h = (free ? 48 : 70) + (keywords ? 20 : 0);
  const list = allConcepts(course).map((c, i) => {
    const m = home.get(c.id)!;
    const a = (m / course.modules.length) * Math.PI * 2 - Math.PI / 2;
    return { id: c.id, m, x: free ? Math.cos(a * 1.7) * 170 + noise(i, 1) * 160 : Math.cos(a) * 280 + noise(i, 1) * 120, y: free ? d.get(c.id)! * 90 : Math.sin(a) * 220 + noise(i, 2) * 120, vx: 0, vy: 0 };
  });
  const at = new Map(list.map(n => [n.id, n]));
  const springs = allConcepts(course).flatMap(c => c.prereqs.map(p => [at.get(p)!, at.get(c.id)!] as const));
  const [px, py] = free ? [38, 46] : [22, 26];

  for (let t = 0; t < 500; t++) {
    const heat = 1 - t / 500;
    for (const [a, b] of springs) {
      const [dx, dy] = [b.x - a.x, b.y - a.y];
      const len = Math.hypot(dx, dy) || 1;
      const f = ((len - (a.m === b.m ? 130 : 190)) / len) * 0.05 * heat;
      a.vx += dx * f; a.vy += dy * f; b.vx -= dx * f; b.vy -= dy * f;
    }
    for (const n of list) {
      const mates = list.filter(o => o.m === n.m);
      n.vx += (mates.reduce((s, o) => s + o.x, 0) / mates.length - n.x) * 0.03 * heat;
      n.vy += (mates.reduce((s, o) => s + o.y, 0) / mates.length - n.y) * 0.03 * heat;
      if (free) n.vy += (d.get(n.id)! * 84 - n.y) * 0.05 * heat;
      n.vx -= n.x * 0.006 * heat;
      if (!free) n.vy -= n.y * 0.012 * heat;
      for (const o of list) if (o !== n) {
        const [dx, dy] = [n.x - o.x, n.y - o.y];
        const q = dx * dx + dy * dy + 80;
        const f = ((o.m === n.m ? 1100 : 2600) / q) * heat;
        n.vx += (dx / Math.sqrt(q)) * f; n.vy += (dy / Math.sqrt(q)) * f;
      }
    }
    // 线不该从无关的知识点底下穿过：把挡在线上的节点推到一边
    for (const [a, b] of springs) for (const n of list) if (n !== a && n !== b) {
      const [ex, ey] = [b.x - a.x, b.y - a.y];
      const u = ((n.x - a.x) * ex + (n.y - a.y) * ey) / (ex * ex + ey * ey || 1);
      if (u < 0.05 || u > 0.95) continue;
      const [dx, dy] = [n.x - a.x - ex * u, n.y - a.y - ey * u];
      const dist = Math.hypot(dx, dy) || 1;
      const reach = free ? 60 + 55 * Math.abs(ey) / Math.hypot(ex, ey) : 62;
      if (dist < reach) { const f = ((reach - dist) / dist) * 0.13 * Math.min(1, heat * 2); n.vx += dx * f; n.vy += dy * f; }
    }
    for (const n of list) { n.x += n.vx; n.y += n.vy; n.vx *= 0.6; n.vy *= 0.6; }
    separate(list, w + px, h + py);
  }
  for (let t = 0; t < 400 && separate(list, w + px / 2, h + py / 2); t++);
  return list.map(n => ({ id: n.id, x: Math.round(n.x - w / 2), y: Math.round(n.y - h / 2), width: w, height: h }));
}

/** 推开重叠的方块，沿着重叠较少的方向。返回是否还有重叠。 */
function separate(list: { x: number; y: number }[], w: number, h: number) {
  let hit = false;
  for (const [i, a] of list.entries()) for (const b of list.slice(i + 1)) {
    const ox = w - Math.abs(a.x - b.x);
    const oy = h - Math.abs(a.y - b.y);
    if (ox <= 0.01 || oy <= 0.01) continue;
    hit = true;
    if (ox / w < oy / h) { const s = (a.x < b.x ? -1 : 1) * ox / 2; a.x += s; b.x -= s; }
    else { const s = (a.y < b.y ? -1 : 1) * oy / 2; a.y += s; b.y -= s; }
  }
  return hit;
}

/** Figma 式连线：从朝着对方的那条边出来，弯过去。 */
function connector(a: Box, b: Box) {
  const [ax, ay, bx, by] = [a.x + a.width / 2, a.y + a.height / 2, b.x + b.width / 2, b.y + b.height / 2];
  const [dx, dy] = [bx - ax, by - ay];
  if (Math.abs(dy) > (a.height + b.height) / 2 + 8) {
    const s = Math.sign(dy);
    const [y1, y2] = [ay + (s * a.height) / 2, by - s * (b.height / 2 + 5)];
    const k = Math.max(30, Math.abs(y2 - y1) * 0.55) * s;
    const lean = Math.max(-46, Math.min(46, dx * 0.2));
    return `M${ax + lean},${y1} C${ax + lean},${y1 + k} ${bx - lean},${y2 - k} ${bx - lean},${y2}`;
  }
  const s = Math.sign(dx) || 1;
  const [x1, x2] = [ax + (s * a.width) / 2, bx - s * (b.width / 2 + 5)];
  const k = Math.max(26, Math.abs(x2 - x1) * 0.5) * s;
  return `M${x1},${ay} C${x1 + k},${ay} ${x2 - k},${by} ${x2},${by}`;
}

/** 章节底色：粗圆的笔触把同一章的节点连成一片。 */
function blobs(course: Course, at: Map<string, Box>): Shape[] {
  return course.modules.map((m, color) => {
    const boxes = m.concepts.map(c => at.get(c.id)!);
    const mid = (b: Box) => ({ x: b.x + b.width / 2, y: b.y + b.height / 2 });
    let path = boxes.map(b => `M${b.x + 26},${mid(b).y} H${b.x + b.width - 26}`).join(' ');
    // 每次把离得最近的一个接进来，连线最短
    const inside = boxes.slice(0, 1);
    const rest = boxes.slice(1);
    while (rest.length) {
      let best = { d: Infinity, a: inside[0], i: 0 };
      for (const a of inside) rest.forEach((b, i) => { const d = Math.hypot(mid(a).x - mid(b).x, mid(a).y - mid(b).y); if (d < best.d) best = { d, a, i }; });
      const [b] = rest.splice(best.i, 1);
      path += ` M${mid(best.a).x},${mid(best.a).y} L${mid(b).x},${mid(b).y}`;
      inside.push(b);
    }
    return { color, path, width: 88 };
  });
}
