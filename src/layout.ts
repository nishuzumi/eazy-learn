import { allConcepts, type Course } from '../shared/course.ts';

/**
 * 知识图的排布，分两步：place 决定节点放哪，draw 按节点位置画线和章节底色。
 * 分开是因为节点可以拖动，拖动后只需要重画线。
 */
export type Box = { id: string; x: number; y: number; width: number; height: number };
export type Line = { id: string; source: string; target: string; path: string; ends: [Point, Point]; from: number; to: number };
/** 章节底色。color 是章节序号。 */
export type Shape = { color: number; path: string; width: number };
export type Sign = { id: string; color: number; x: number; y: number };
export type Drawing = { lines: Line[]; shapes: Shape[]; signs: Sign[] };
type Point = { x: number; y: number };

const noise = (i: number, k: number) => { const v = Math.sin(i * 127.1 + k * 311.7) * 43758.5453; return v - Math.floor(v) - 0.5; };
const mid = (b: Box): Point => ({ x: b.x + b.width / 2, y: b.y + b.height / 2 });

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

/* ---------- 节点 ---------- */

/** 从几种起始位置各排一次，取线最顺的。没有真随机，同一门课每次结果一样。 */
export function place(course: Course, keywords: boolean): Box[] {
  let best: { boxes: Box[]; cost: number } | null = null;
  const tries = allConcepts(course).length > 30 ? 3 : 8; // 大课少试几次，免得打开时卡住
  for (let seed = 0; seed < tries; seed++) {
    const boxes = settle(course, keywords, seed);
    const cost = route(course, boxes).reduce((n, l) => n + l.cost, 0);
    if (!best || cost < best.cost) best = { boxes, cost };
  }
  return best!.boxes;
}

/** 力导向：有前置关系的相吸，同章的靠拢，越靠后学的越往下。 */
function settle(course: Course, keywords: boolean, seed: number): Box[] {
  const d = depths(course);
  const home = homes(course);
  const w = 168;
  const h = keywords ? 68 : 48;
  const list = allConcepts(course).map((c, i) => {
    const m = home.get(c.id)!;
    const a = (m / course.modules.length) * Math.PI * 2 * 1.7 + seed * 1.3;
    return { id: c.id, m, x: Math.cos(a) * 170 + noise(i, seed + 1) * 160, y: d.get(c.id)! * 90, vx: 0, vy: 0 };
  });
  const at = new Map(list.map(n => [n.id, n]));
  const springs = allConcepts(course).flatMap(c => c.prereqs.map(p => [at.get(p)!, at.get(c.id)!] as const));

  for (let t = 0; t < 300; t++) {
    const heat = 1 - t / 300;
    for (const [a, b] of springs) {
      const [dx, dy] = [b.x - a.x, b.y - a.y];
      const len = Math.hypot(dx, dy) || 1;
      const f = ((len - (a.m === b.m ? 130 : 190)) / len) * 0.05 * heat;
      a.vx += dx * f; a.vy += dy * f; b.vx -= dx * f; b.vy -= dy * f;
      // 把挡在线上的节点推到一边
      for (const n of list) if (n !== a && n !== b) {
        const u = ((n.x - a.x) * dx + (n.y - a.y) * dy) / (len * len);
        if (u < 0.05 || u > 0.95) continue;
        const [ox, oy] = [n.x - a.x - dx * u, n.y - a.y - dy * u];
        const dist = Math.hypot(ox, oy) || 1;
        const reach = 60 + (55 * Math.abs(dy)) / len;
        if (dist < reach) { const g = ((reach - dist) / dist) * 0.13 * Math.min(1, heat * 2); n.vx += ox * g; n.vy += oy * g; }
      }
    }
    for (const n of list) {
      const mates = list.filter(o => o.m === n.m);
      n.vx += (mates.reduce((s, o) => s + o.x, 0) / mates.length - n.x) * 0.03 * heat - n.x * 0.006 * heat;
      n.vy += (mates.reduce((s, o) => s + o.y, 0) / mates.length - n.y) * 0.03 * heat + (d.get(n.id)! * 88 - n.y) * 0.06 * heat;
      for (const o of list) if (o !== n) {
        const [dx, dy] = [n.x - o.x, n.y - o.y];
        const q = dx * dx + dy * dy + 80;
        const f = ((o.m === n.m ? 1100 : 2600) / q) * heat;
        n.vx += (dx / Math.sqrt(q)) * f; n.vy += (dy / Math.sqrt(q)) * f;
      }
    }
    for (const n of list) { n.x += n.vx; n.y += n.vy; n.vx *= 0.6; n.vy *= 0.6; }
    separate(list, w + 44, h + 48);
  }
  for (let t = 0; t < 400 && separate(list, w + 26, h + 34); t++);
  return list.map(n => ({ id: n.id, x: Math.round(n.x - w / 2), y: Math.round(n.y - h / 2), width: w, height: h }));
}

/** 推开重叠的方块，沿着重叠较少的方向。返回是否还有重叠。 */
function separate(list: Point[], w: number, h: number) {
  let hit = false;
  for (const [i, a] of list.entries()) for (const b of list.slice(i + 1)) {
    const ox = w - Math.abs(a.x - b.x);
    const oy = h - Math.abs(a.y - b.y);
    if (ox <= 0.01 || oy <= 0.01) continue;
    hit = true;
    if (ox / w < oy / h) { const s = ((a.x < b.x ? -1 : 1) * ox) / 2; a.x += s; b.x -= s; }
    else { const s = ((a.y < b.y ? -1 : 1) * oy) / 2; a.y += s; b.y -= s; }
  }
  return hit;
}

/* ---------- 线 ---------- */

export function draw(course: Course, boxes: Box[]): Drawing {
  return { lines: route(course, boxes), shapes: blobs(course, boxes), signs: signs(course, boxes) };
}

/** 四条边的朝外方向：下、上、右、左。 */
const SIDES = [[0, 1], [0, -1], [1, 0], [-1, 0]] as const;
const bezier = (p: Point[], t: number): Point => {
  const [a, b, c, d] = [(1 - t) ** 3, 3 * (1 - t) ** 2 * t, 3 * (1 - t) * t * t, t ** 3];
  return { x: a * p[0].x + b * p[1].x + c * p[2].x + d * p[3].x, y: a * p[0].y + b * p[1].y + c * p[2].y + d * p[3].y };
};

/**
 * 每条线在几十种出入方向和弯度里挑一条：先不穿过别的节点，再不压章节名，再求短。
 * 不求最优：实在绕不开（比如节点被拖得很挤）时，仍会画出最不碍事的一条。
 */
export function route(course: Course, boxes: Box[]): (Line & { cost: number })[] {
  const at = new Map(boxes.map(b => [b.id, b]));
  const home = homes(course);
  const names = signs(course, boxes).map(s => ({ x: s.x - 4, y: s.y, width: course.modules[s.color].name.length * 15 + 8, height: 22 }));
  const inside = (p: Point, b: Omit<Box, 'id'>, gap: number) => p.x > b.x - gap && p.x < b.x + b.width + gap && p.y > b.y - gap && p.y < b.y + b.height + gap;

  return allConcepts(course).flatMap(c => c.prereqs.map(p => {
    const [a, b] = [at.get(p)!, at.get(c.id)!];
    const [ca, cb] = [mid(a), mid(b)];
    const others = boxes.filter(o => o !== a && o !== b);
    // 出入口顺着对方的方向偏一点，多条线不会挤在同一个点
    const lean = Math.max(-46, Math.min(46, (cb.x - ca.x) * 0.2));
    const port = (box: Box, [sx, sy]: readonly [number, number], gap: number, shift: number): Point => {
      const m = mid(box);
      return { x: m.x + sx * (box.width / 2 + gap) + (sy ? shift : 0), y: m.y + sy * (box.height / 2 + gap) };
    };
    let best: { pts: Point[]; cost: number } | null = null;
    // 先试最自然的下出上进，后面的走法一超过它就提前放弃
    for (const out of SIDES) for (const into of [SIDES[1], SIDES[0], SIDES[2], SIDES[3]]) {
      const from = port(a, out, 0, lean);
      const to = port(b, into, 5, -lean);
      const far = Math.hypot(to.x - from.x, to.y - from.y);
      for (const k1 of [0.45, 0.9, 1.5]) for (const k2 of [0.45, 0.9, 1.5]) {
        const [r1, r2] = [Math.max(28, far * k1), Math.max(28, far * k2)];
        const pts = [from, { x: from.x + out[0] * r1, y: from.y + out[1] * r1 }, { x: to.x + into[0] * r2, y: to.y + into[1] * r2 }, to];
        // 竖着出、竖着进最像“往下学”，其他走法要短得多才划算
        let cost = (out[1] === 1 ? 0 : 40) + (into[1] === -1 ? 0 : 40);
        let last = from;
        for (let i = 1; i <= 24 && (!best || cost < best.cost); i++) {
          const q = bezier(pts, i / 24);
          cost += Math.hypot(q.x - last.x, q.y - last.y);
          if (others.some(o => inside(q, o, 6))) cost += 600;
          else if (names.some(o => inside(q, o, 0))) cost += 40;
          if ((i > 1 && inside(q, a, 0)) || (i < 23 && inside(q, b, 0))) cost += 600;
          last = q;
        }
        if (!best || cost < best.cost) best = { pts, cost };
      }
    }
    const [s, h1, h2, e] = best!.pts;
    const n = Math.round;
    return {
      id: `${p}>${c.id}`, source: p, target: c.id, from: home.get(p)!, to: home.get(c.id)!, ends: [s, e] as [Point, Point], cost: best!.cost,
      path: `M${n(s.x)},${n(s.y)} C${n(h1.x)},${n(h1.y)} ${n(h2.x)},${n(h2.y)} ${n(e.x)},${n(e.y)}`,
    };
  }));
}

/** 章节名挂在本章最靠上的知识点上方。 */
function signs(course: Course, boxes: Box[]): Sign[] {
  const at = new Map(boxes.map(b => [b.id, b]));
  return course.modules.map((m, color) => {
    const top = m.concepts.map(c => at.get(c.id)!).reduce((a, b) => (b.y < a.y ? b : a));
    return { id: m.id, color, x: top.x, y: top.y - 28 };
  });
}

/** 章节底色：粗圆的笔触把同一章的节点连成一片。 */
function blobs(course: Course, all: Box[]): Shape[] {
  const at = new Map(all.map(b => [b.id, b]));
  return course.modules.map((m, color) => {
    const boxes = m.concepts.map(c => at.get(c.id)!);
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
