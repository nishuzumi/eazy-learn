import { z } from 'zod';
import { figureProblem } from './figure.ts';
import { t } from './i18n/index.ts';
import { hasBadMath, hasBlankInMath, normalizeRich, renderTex, tokenizeRich } from './math.ts';

/**
 * 课程文件格式（v1）。这就是「可保存、可分享」的东西：
 * 一个自包含的 JSON，不含任何学习者的进度。
 * 正文支持三种轻量标记：[[关键词]]、`代码`、**强调**。
 */

const code = z.string().optional().describe('可选代码片段，纯文本，不要 markdown 围栏');
const lang = z.string().optional().describe('有 code 时必填：代码的语言，小写，如 python、javascript、bash；伪代码填 text');
const explain = z.string().describe('答完后显示的解释，1-2 句，说清为什么');

export const Card = z.object({
  kind: z.literal('card'),
  title: z.string(),
  body: z.string().describe('60-120 字；至少用 [[关键词]] 标出一个 keywords 里的术语'),
  analogy: z.string().optional().describe('用学习者已有的背景打一个比方，一句话'),
  figure: z.string().optional().describe('可选示意图：一个完整的 <svg>…</svg>，属性用单引号'),
  code,
  lang,
});
export const Choice = z.object({
  kind: z.literal('choice'),
  prompt: z.string(),
  code,
  lang,
  options: z.array(z.string()).describe('3-4 个选项，长度相近'),
  answer: z.number().describe('正确选项下标，从 0 开始'),
  explain,
});
export const Judge = z.object({
  kind: z.literal('judge'),
  statement: z.string().describe('一句可以判断对错的陈述'),
  answer: z.boolean(),
  explain,
});
export const Cloze = z.object({
  kind: z.literal('cloze'),
  prompt: z.string().describe('这句话要表达什么，简短提示'),
  text: z.string().describe('含 1-3 个空的句子，每个空写成 ___（三个下划线）'),
  answers: z.array(z.string()).describe('按空的顺序给出答案'),
  distractors: z.array(z.string()).describe('2-3 个干扰词，不能与答案重复'),
  explain,
});
export const Match = z.object({
  kind: z.literal('match'),
  prompt: z.string(),
  pairs: z.array(z.object({ left: z.string(), right: z.string() })).describe('3-4 对，左右各不超过 14 字，一一对应无歧义'),
  explain,
});
export const Order = z.object({
  kind: z.literal('order'),
  prompt: z.string(),
  items: z.array(z.string()).describe('3-5 个步骤，按正确顺序给出，顺序必须唯一'),
  explain,
});
export const Slider = z.object({
  kind: z.literal('slider'),
  prompt: z.string().describe('答案是一个数值的问题'),
  min: z.number(),
  max: z.number(),
  step: z.number(),
  unit: z.string(),
  answer: z.number(),
  tolerance: z.number().describe('允许误差'),
  explain,
});

export const Step = z.discriminatedUnion('kind', [Card, Choice, Judge, Cloze, Match, Order, Slider]);

export const Keyword = z.object({
  term: z.string().describe('一个完整的词或短语，会收进学习者的知识库，单独看也要知道指什么；符号、缩写或代号写成它代表的名称'),
  def: z.string().describe('一句大白话解释，不超过 40 字；不看这节课也能懂，不写「本节」「上面」'),
});

/** 这个知识点以前在哪门课学过（见 library.ts）。of 是那边当时的样子，改过就不算数。
 * off：no 是用户取消了标记；forgot 是复习没通过，照常学，但仍是同一件事。 */
export const Learned = z.object({ course: z.string(), concept: z.string(), of: z.string(), off: z.enum(['no', 'forgot']).optional() });
export type Learned = z.infer<typeof Learned>;

export const Concept = z.object({
  id: z.string(),
  name: z.string(),
  type: z.enum(['memory', 'concept', 'procedure', 'design']),
  summary: z.string(),
  prereqs: z.array(z.string()),
  keywords: z.array(Keyword),
  lesson: z.array(Step).optional(),
  /** 母本带来的第 2、3 级的题，按级。自己出的不放这里。 */
  more: z.record(z.string(), z.array(Step)).optional(),
  /** 改编时留下的原课各级内容，出题时参考；不分享出去。 */
  basis: z.record(z.string(), z.array(Step)).optional(),
  /** 只在自己的课里有，不分享出去：别人不该看到我学过什么。 */
  learned: Learned.optional(),
  /** 前置知识点：不是这门课要教的内容，但不会就学不了。学之前可以先摸底。 */
  prior: z.boolean().optional(),
  /** 依据资料的哪些片段（见 source.ts），at 是给人看的出处。不分享出去。 */
  refs: z.array(z.object({ id: z.string(), at: z.string() })).optional(),
});

/** 建课用的一份资料。只记名字，内容另存。 */
export const Origin = z.object({ name: z.string(), kind: z.enum(['pdf', 'web', 'image']), url: z.string().optional() });
export type Origin = z.infer<typeof Origin>;

export const Module = z.object({
  id: z.string(),
  name: z.string(),
  objective: z.string(),
  concepts: z.array(Concept),
});

/** empty：还在聊，没有树；draft：树画好了，等学习者确认后才出题。 */
export const Build = z.object({
  phase: z.enum(['empty', 'draft', 'lessons', 'ready', 'paused', 'error']),
  message: z.string(),
});

export const Course = z.object({
  format: z.literal('shixue-course@1'),
  id: z.string().regex(/^[a-z0-9-]{3,64}$/),
  title: z.string().min(1),
  subtitle: z.string(),
  topic: z.string(),
  audience: z.string(),
  createdAt: z.string(),
  outlineBy: z.enum(['deeptutor', 'agent', 'human']),
  modules: z.array(Module),
  /** 建议用的插件（见 plugins.ts）。use 没有值表示还没问过学习者。 */
  plugins: z.array(z.object({ id: z.string(), use: z.boolean().optional() })).optional(),
  /** 导入的课：对方当初创建它时说的话。自己建的课不存在这里，要用时从对话里取，免得访客看到。 */
  prompt: z.string().max(4000).optional(),
  /** 母本：作者全部学完后分享的完整课程。收到的人改动后就不再是母本。 */
  master: z.boolean().optional(),
  /** 子本：改编自哪门课（课程名）。 */
  from: z.string().max(200).optional(),
  /** 按哪些资料建的。不分享出去。 */
  source: z.array(Origin).optional(),
  build: Build,
});

export type Step = z.infer<typeof Step>;
export type Exercise = Exclude<Step, { kind: 'card' }>;
export type Keyword = z.infer<typeof Keyword>;
export type Concept = z.infer<typeof Concept>;
export type Module = z.infer<typeof Module>;
export type Course = z.infer<typeof Course>;

/** 上课时说的话出自哪里。visit 是哪一次进的关卡；name、label 照当时的样子记着，课程改过也认得出。 */
export type InLesson = { visit: string; name: string; level: number; again: number; step: number; label: string; time: number };
/** focus 是在说哪个知识点；有 lesson 的是上课时问的。 */
export type Message = { role: 'user' | 'agent'; text: string; /** 可选示意图（SVG 原文），白名单解析后显示。 */ figure?: string; focus?: string; lesson?: InLesson; /** 这条消息改编出的子本的 id。 */ course?: string };

/** 步骤名：讲解，或第几题。存进对话，也会随对话给模型看，所以总是中文；显示时用 labelText。 */
export const stepLabel = (steps: Step[], i: number) => (steps[i].kind === 'card' ? '讲解' : `第 ${steps.slice(0, i + 1).filter(s => s.kind !== 'card').length} 题`);
/** 把 stepLabel 写成当前语言。 */
export const labelText = (label: string): string => {
  const n = /^第 (\d+) 题$/.exec(label)?.[1];
  return n ? t`第 ${n} 题` : label === '讲解' ? t`讲解` : label;
};
/** 界面打开的一次学习。mine 为假时是别人的课：能学，不能改，也看不到对话。thinking 非空表示 agent 正在忙什么。 */
export type Session = { course: Course; mine: boolean; published?: boolean; chat: Message[]; thinking: string | null };
export type Listed = Course & { mine: boolean; /** 凭分享码打开的。 */ joined?: boolean; /** 自己的课，分享码有效。 */ shared?: boolean };

export const allConcepts = (c: Course) => c.modules.flatMap(m => m.concepts);

/** 同一节里排在 step 前面的代码，运行 step 的代码前先跑它们。 */
export const codeBefore = (steps: Step[], step: Step) => steps.slice(0, Math.max(0, steps.indexOf(step))).flatMap(s => ('code' in s && s.code ? [s.code] : []));

/** 创建这门课时说的话；没有就用主题代替。 */
export const promptOf = (c: Course, chat: Message[]) => c.prompt ?? chat.find(m => m.role === 'user' && !m.lesson)?.text ?? c.topic;

/** 分享出去的样子：只有创建提示词和大纲，不带题目。topic 和 audience 是从对话里总结的，也不带；资料的名字和出处也不带。 */
export const outlineOf = ({ master: _, source: __, ...c }: Course, prompt: string): Course => ({
  ...c,
  topic: prompt.trim().slice(0, 120) || c.title,
  audience: '',
  prompt: prompt.trim() || undefined,
  // 用不用插件由对方自己选
  ...(c.plugins && { plugins: c.plugins.map(({ id }) => ({ id })) }),
  modules: c.modules.map(m => ({ ...m, concepts: m.concepts.map(uncited) })),
  build: { phase: 'draft', message: '' },
});
/** 知识点本身，不带任何题目，也不带学过什么。 */
export const bare = ({ lesson: _, more: __, basis: ___, learned: ____, ...c }: Concept): Concept => c;

/** 去掉题目和资料出处。 */
const uncited = (c: Concept): Concept => { const { refs: _, ...k } = bare(c); return k; };
/** 课程本身，不再和资料有关：对方手里没有资料。 */
export const unsourced = ({ source: _, ...c }: Course): Course => ({ ...c, modules: c.modules.map(m => ({ ...m, concepts: m.concepts.map(({ refs: __, ...k }) => k) })) });

/** 彻底学完了：每个知识点三级都过，跳过的不算。 */
export const finished = (c: Course, marks: Record<string, { state: string; levels?: number[] }> = {}) => {
  const all = allConcepts(c);
  return all.length > 0 && all.every(k => k.lesson && marks[k.id]?.state === 'done' && (marks[k.id].levels?.length ?? 0) >= LEVELS.length);
};
/** 题是给知识点的哪个样子出的；知识点改过就对不上了。 */
export const stampOf = (c: Concept) => `${c.name}|${c.summary}`;
/** 母本：学完后分享的完整内容，三级题目都带上。重考的题、难点和从对话里总结的内容不带。 */
export const masterOf = (c: Course, levels: Record<string, MoreLevels | null | undefined>, prompt = ''): Course => ({
  ...outlineOf(c, prompt),
  master: true,
  modules: c.modules.map(m => ({ ...m, concepts: m.concepts.map(k => {
    const saved = levels[k.id]?.of === stampOf(k) ? levels[k.id]!.steps : {};
    const more = Object.fromEntries(['2', '3'].flatMap(n => { const s = saved[n] ?? k.more?.[n]; return s ? [[n, s]] : []; }));
    return { ...uncited(k), lesson: k.lesson, ...(Object.keys(more).length && { more }) };
  }) })),
  build: { phase: 'ready', message: '' },
});

/** 按空切开。空挖在 `代码`、**强调** 或可拆开的 $公式$ 中间时，每段各自补全标记，直接产分段数组避免相邻下划线粘连。 */
export const splitBlanks = (text: string): string[] => splitRich(normalizeRich(text));
function pushParts(out: string[], parts: string[]) {
  out[out.length - 1] += parts[0];
  for (let i = 1; i < parts.length; i++) out.push(parts[i]);
}
function splitRich(text: string): string[] {
  if (!text.includes('___')) return [text];
  const out = [''];
  for (const tok of tokenizeRich(text)) {
    if (tok.kind === 'text') {
      pushParts(out, tok.value.split('___'));
    } else if (tok.kind === 'code') {
      if (!tok.value.includes('___')) out[out.length - 1] += `\`${tok.value}\``;
      else pushParts(out, tok.value.split('___').map(s => (s.trim() ? `\`${s}\`` : s)));
    } else if (tok.kind === 'strong') {
      if (!tok.value.includes('___')) out[out.length - 1] += `**${tok.value}**`;
      else pushParts(out, splitRich(tok.value).map(s => (s.trim() ? `**${s}**` : s)));
    } else if (tok.kind === 'term') {
      if (!tok.value.includes('___')) out[out.length - 1] += `[[${tok.value}]]`;
      else pushParts(out, splitRich(tok.value).map(s => (s.trim() ? `[[${s}]]` : s)));
    } else if (!tok.tex.includes('___')) {
      out[out.length - 1] += `$${tok.tex}$${tok.tail}`;
    } else {
      const parts = tok.tex.split('___');
      // 历史数据里若把空挖在线性公式中（如 $a + ___ = b$），两端都能单独渲染时各自闭合
      const wrapped = parts.every(p => !p.trim() || renderTex(p.trim()) !== null)
        ? parts.map(p => (p.trim() ? `$${p.trim()}$` : ''))
        : tok.raw.split('___');
      wrapped[wrapped.length - 1] += tok.tail;
      pushParts(out, wrapped);
    }
  }
  return out;
}
export const blanks = (text: string) => text.split('___').length - 1;

const normKey = (s: string) => normalizeRich(s).trim();

function richFields(s: Step): string[] {
  switch (s.kind) {
    case 'card': return [s.body, ...(s.analogy ? [s.analogy] : [])];
    case 'choice': return [s.prompt, ...s.options, s.explain];
    case 'judge': return [s.statement, s.explain];
    case 'cloze': return [s.prompt, s.text, ...s.answers, ...s.distractors, s.explain];
    case 'match': return [s.prompt, ...s.pairs.flatMap(p => [p.left, p.right]), s.explain];
    case 'order': return [s.prompt, ...s.items, s.explain];
    case 'slider': return [s.prompt, s.explain];
  }
}

/** 模型偶尔会出「无解」的题。返回 null 表示没问题，否则返回给人看的原因。 */
export function stepProblem(s: Step): string | null {
  switch (s.kind) {
    case 'card':
      if (!s.body.trim()) return t`卡片正文为空`;
      break;
    case 'choice':
      if (s.options.length < 2 || new Set(s.options.map(normKey)).size !== s.options.length) return t`选项过少或重复`;
      if (!Number.isInteger(s.answer) || s.answer < 0 || s.answer >= s.options.length) return t`答案下标越界`;
      break;
    case 'judge':
      if (!s.statement.trim()) return t`陈述为空`;
      break;
    case 'cloze': {
      if (!s.answers.length || blanks(s.text) !== s.answers.length) return t`空的数量与答案不一致`;
      // 空挖在 $公式$ 中间时，两边都不成式子
      if (hasBlankInMath(s.text)) return t`空挖在公式里面`;
      const answerKeys = new Set(s.answers.map(normKey));
      if (s.distractors.some(d => answerKeys.has(normKey(d)))) return t`干扰词与答案重复`;
      break;
    }
    case 'match':
      if (s.pairs.length < 2) return t`配对过少`;
      if (new Set(s.pairs.map(p => normKey(p.left))).size !== s.pairs.length || new Set(s.pairs.map(p => normKey(p.right))).size !== s.pairs.length) {
        return t`配对有歧义`;
      }
      break;
    case 'order':
      if (s.items.length < 2 || new Set(s.items.map(normKey)).size !== s.items.length) return t`步骤过少或重复`;
      break;
    case 'slider': {
      if (![s.min, s.max, s.step, s.answer, s.tolerance].every(Number.isFinite)) return t`数值范围不合法`;
      if (!(s.step > 0 && s.max > s.min && s.answer >= s.min && s.answer <= s.max && s.tolerance >= 0)) return t`数值范围不合法`;
      const eps = 1e-9 * Math.max(1, Math.abs(s.min), Math.abs(s.max), Math.abs(s.step));
      let maxK = Math.floor((s.max - s.min) / s.step + 1e-9);
      while (maxK > 0 && s.min + maxK * s.step > s.max + eps) maxK--;
      if (maxK < 1) return t`数值范围不合法`;
      const k = Math.min(maxK, Math.max(0, Math.round((s.answer - s.min) / s.step)));
      const nearest = s.min + k * s.step;
      if (Math.abs(nearest - s.answer) > s.tolerance + 1e-9) return t`数值范围不合法`;
      break;
    }
  }
  return richFields(s).some(hasBadMath) ? t`公式格式有误` : null;
}

/** 图画坏了只去掉图，讲解照留。返回去掉的原因。 */
export function dropBadFigure(s: Step): string | null {
  if (s.kind !== 'card' || s.figure === undefined) return null;
  const problem = figureProblem(s.figure);
  if (problem) delete s.figure;
  return problem;
}

/** 去掉指向不存在节点、自己或后面节点的先修关系，保证知识图无环。 */
export function cleanPrereqs(modules: Module[]): Module[] {
  const seen = new Set<string>();
  return modules.map(m => ({
    ...m,
    concepts: m.concepts.map(c => {
      const prereqs = [...new Set(c.prereqs)].filter(p => seen.has(p));
      seen.add(c.id);
      return { ...c, prereqs };
    }),
  }));
}

/** readable 里程序加的字。给模型的总是中文，给人看的跟界面语言。 */
const PLAIN = {
  judge: (x: string) => `判断：${x}`, right: '对', wrong: '错', list: '、', pairs: '；',
  within: (answer: string, off: number) => `${answer}（误差 ${off} 以内都算对）`,
};
const shown = (): typeof PLAIN => ({
  judge: x => t`判断：${x}`, right: t`对`, wrong: t`错`, list: t`、`, pairs: t`；`,
  within: (answer, off) => t`${answer}（误差 ${off} 以内都算对）`,
});
type Readable = { ask: string; options?: string[]; answer: string };
/** 同 readable，界面上显示用。 */
export const readableHere = (s: Exercise): Readable => readable(s, shown());
/** 把一道题写成能直接读的文字，放进提示词。顺序和配对题打乱后再列，免得选项就是答案。 */
export function readable(s: Exercise, say = PLAIN): Readable {
  const sorted = (a: string[]) => [...a].sort((x, y) => x.localeCompare(y, 'zh'));
  switch (s.kind) {
    case 'choice': return { ask: s.prompt, options: s.options, answer: s.options[s.answer] };
    case 'judge': return { ask: say.judge(s.statement), answer: s.answer ? say.right : say.wrong };
    case 'cloze': return { ask: s.text.replaceAll('___', '＿＿＿'), options: sorted([...s.answers, ...s.distractors]), answer: s.answers.join(say.list) };
    case 'match': return { ask: s.prompt, options: [...s.pairs.map(p => p.left), ...sorted(s.pairs.map(p => p.right))], answer: s.pairs.map(p => `${p.left} → ${p.right}`).join(say.pairs) };
    case 'order': return { ask: s.prompt, options: sorted(s.items), answer: s.items.join(' → ') };
    case 'slider': return { ask: s.prompt, answer: s.tolerance ? say.within(`${s.answer}${s.unit}`, s.tolerance) : `${s.answer}${s.unit}` };
  }
}

/** 每个知识点分三级。第 1 级就是课程自带的 lesson；后两级在学习者点开时才出题，各存各的，不进课程文件。 */
export const LEVELS = [
  { get name() { return t`初级`; }, get hint() { return t`讲解与基础练习`; } },
  { get name() { return t`中级`; }, get hint() { return t`应用练习`; } },
  { get name() { return t`高级`; }, get hint() { return t`综合练习`; } },
] as const;
/** 给人看的等级名，如「中级」「中级 重考」。 */
export const levelName = (level: number, again?: unknown) => (again ? t`${LEVELS[level - 1].name} 重考` : LEVELS[level - 1].name);
/** 及格线：首次答对率到这个数才过级。 */
export const PASS = 80;
/** 没过的那一级接下来考哪套：第 n 次重考，missed 是上一套里答错的题号。 */
export type Again = { level: number; n: number; missed: number[] };
/** 跳关测试：owners[i] 是第 i 题考的知识点。一次最多测 EXAM_MAX 关。 */
export type Exam = { steps: Exercise[]; owners: string[] };
export const EXAM_MAX = 6;
/** 一组复习最多几个知识点；每个知识点出 REVIEW_PER 题。 */
export const REVIEW_MAX = 4;
export const REVIEW_PER = 2;
/** 查出题进度时，跳关测试和复习用的名字。 */
export const examName = (ids: string[], review = false) => `${review ? '!' : '?'}${ids.join(',')}`;
/** 一套题的名字：「2」是第 2 级原来的题，「2.1」是它第一次重考的题。 */
export const setName = (level: number, again = 0) => (again ? `${level}.${again}` : `${level}`);
/** 一个知识点后两级和各次重考的题，按 setName 存；asked 是跳关测试和复习最近考过的，只用来避免重复。of 记着出题时知识点的样子，知识点改了就作废重出。
 * needs 和 made 只在名为 NEEDS 的那一份里：学习者确认过的难点，以及各套题（「知识点/setName」）出题时已知几条难点，少了就是旧的。 */
export type MoreLevels = { of: string; steps: Record<string, Step[]>; needs?: string[]; made?: Record<string, number> };
export const NEEDS = '~needs';
/** 这一份在数据库里的 id，只用字母、数字、连字符和下划线。 */
export const levelId = (id: string, concept: string) => `${id}--${concept.replace(/[^A-Za-z0-9-]/g, c => `_${c.charCodeAt(0).toString(16)}`)}`;
