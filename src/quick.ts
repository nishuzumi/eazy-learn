import type { Course } from '../shared/course.ts';
import { langOf, translator, type Lang } from '../shared/i18n/index.ts';

/** 中文课的标题和术语名可能全是英文，副标题、章节和知识点也要看。 */
export function courseLang(course: Course): Lang {
  if (langOf(course.title) === 'zh' || langOf(course.subtitle) === 'zh') return 'zh';
  return course.modules.some(m => langOf(m.name) === 'zh' || m.concepts.some(c => langOf(c.name) === 'zh')) ? 'zh' : 'en';
}

/** 快捷按钮替学习者说话，显示、发送和填入草稿都用课程语言。 */
function quick(lang: Lang) {
  const t = translator(lang);
  return {
    study: [t`降低难度`, t`增加实战章节`],
    card: [t`换种方式解释`, t`举例说明`, t`内容太难`],
    open: [t`给出提示`, t`解释题意`, t`题目太难`],
    right: [t`解析答案`, t`常见错误`],
    wrong: [t`分析错误`, t`解析答案`, t`题目太难`],
  };
}

export const QUICK = { zh: quick('zh'), en: quick('en') };
