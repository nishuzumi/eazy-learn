import { z } from 'zod';
import { allConcepts, Concept, Course, Step, stepProblem } from '../shared/course.ts';
import { generateObject } from './agent.ts';
import { save } from './store.ts';

const CONCURRENCY = Number(process.env.BUILD_CONCURRENCY ?? 3);

const Lesson = z.object({ steps: z.array(Step) });

const LESSON_RULES = `你是互动微课设计师。为一个知识点设计一节 5 分钟的闯关课，靠做题学会，不靠长文。
- 共 7-8 步：2-3 张 card 与 5 道题交错排列。第一步是 card，先讲后考，题目只考已讲过的内容或合理的一步推理。
- 5 道题至少用 4 种题型。只有答案天然是数值时才用 slider；只有顺序唯一时才用 order。
- 由易到难。干扰项要对应真实的常见误解，不要凑数。
- 紧扣学习者的背景打比方，但比方若有失真要点明。
- 事实、公式、代码必须正确。没把握就换一个角度出题。
- 数学符号用 Unicode（|0⟩、√2、α²、⊗），不要用 LaTeX。代码片段不超过 8 行。
- 正文标记只有 [[术语]]、\`代码\`、**强调**，不要其他 markdown。`;

const running = new Set<string>();
export const isBuilding = (id: string) => running.has(id);

/** 在后台给每个知识点出题，每完成一步就落盘；中断后再次调用会从缺的地方继续。返回时「正在出题」已经存盘。 */
export async function startBuild(course: Course) {
  if (running.has(course.id)) return;
  running.add(course.id);
  try {
    await report(course);
  } catch (e) {
    running.delete(course.id);
    throw e;
  }
  buildLessons(course)
    .catch(async e => {
      console.error(`[${course.id}]`, e);
      course.build = { phase: 'error', message: e instanceof Error ? e.message : String(e) };
      await save(course);
    })
    .finally(() => running.delete(course.id));
}

function report(course: Course) {
  const all = allConcepts(course);
  course.build = { phase: 'lessons', message: `正在出题：${all.filter(c => c.lesson).length}/${all.length}` };
  return save(course);
}

async function buildLessons(course: Course) {
  const todo = allConcepts(course).filter(c => !c.lesson);
  const failed: string[] = [];

  const worker = async () => {
    for (let c = todo.shift(); c; c = todo.shift()) {
      try {
        c.lesson = await buildLesson(course, c);
        await report(course);
      } catch (e) {
        failed.push(c.name);
        console.error(`[${course.id}] ${c.name} 出题失败:`, e);
      }
    }
  };
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));

  course.build = failed.length
    ? { phase: 'error', message: `${failed.length} 个知识点没有生成成功：${failed.join('、')}` }
    : { phase: 'ready', message: '' };
  await save(course);
}

async function buildLesson(course: Course, c: Concept): Promise<Step[]> {
  const before = allConcepts(course);
  const learned = before.slice(0, before.indexOf(c)).map(x => x.name);
  const { steps } = await generateObject({
    schema: Lesson,
    instructions: LESSON_RULES,
    prompt: `课程：${course.title}（${course.topic}）
学习者：${course.audience}
已学过：${learned.join('、') || '无'}
本节知识点：${c.name} —— ${c.summary}
本节术语：${c.keywords.map(k => `${k.term}（${k.def}）`).join('；')}`,
  });
  const good = steps.filter(s => {
    const problem = stepProblem(s);
    if (problem) console.warn(`[${course.id}] ${c.name}: 丢弃一道 ${s.kind}（${problem}）`);
    return !problem;
  });
  if (good.filter(s => s.kind !== 'card').length < 3) throw new Error('有效题目太少');
  return good;
}
