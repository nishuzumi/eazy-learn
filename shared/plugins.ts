import { t } from './i18n/index.ts';

/**
 * 插件：给课程代码增加能用的库。只有这里列出的官方插件，模型和课程文件都不能自己添加。
 * 装没装由管理员决定，记在服务器上，对所有人生效；一门课出题时用不用，记在课程的 plugins 里。
 */
export type Plugin = {
  id: string;
  name: string;
  /** 给学习者看的说明。 */
  about: string;
  /** 告诉模型什么时候需要它。 */
  when: string;
  /** 告诉模型怎么用。 */
  how: string;
  /** 代码里 import 的名字。 */
  modules: string[];
};
export const PLUGINS: readonly Plugin[] = [
  { id: 'numpy', name: 'NumPy', get about() { return t`矩阵和向量运算`; }, when: '课程代码要反复做矩阵、向量或大批数值运算', how: 'NumPy（写 import numpy as np），只在矩阵、向量运算时用，标准库写得清楚就不用', modules: ['numpy'] },
];

/** 课程建议用的插件。use 没有值表示还没问过学习者。 */
export type Pick = { id: string; use?: boolean };

export const pluginOf = (module: string) => PLUGINS.find(p => p.modules.includes(module));
export const modulesOf = (ids: readonly string[]) => PLUGINS.filter(p => ids.includes(p.id)).flatMap(p => p.modules);
/** 出题时真正能用的：选了用，而且现在还装着。 */
export const usedPlugins = (picks: Pick[] = [], installed: readonly string[]) => PLUGINS.filter(p => installed.includes(p.id) && picks.some(x => x.id === p.id && x.use));

/** 这些代码里直接导入了哪些插件的库。 */
export const importedPlugins = (codes: string[]) => PLUGINS.filter(p => p.modules.some(m => {
  const at = new RegExp(`^\\s*(from\\s+${m}[\\s.]|import\\s+([^#\\n]*,\\s*)?${m}\\b)`, 'm');
  return codes.some(c => at.test(c));
}));

/** 换了知识图：问过的保留，新建议的等着问，列表里没有的不要。 */
export function mergePicks(old: Pick[] = [], wanted: string[] = []): Pick[] {
  const asked = old.filter(p => p.use !== undefined);
  return [...asked, ...PLUGINS.filter(p => wanted.includes(p.id) && !asked.some(a => a.id === p.id)).map(p => ({ id: p.id }))];
}

/** 出题前看还差什么：turnOn 是已安装、可以直接用的；ask 是没安装也没问过的。以前选了不用、后来又安装的，也算直接用。只有能安装的人才需要问。 */
export function pending(picks: Pick[] = [], installed: readonly string[]) {
  const left = PLUGINS.filter(p => picks.some(x => x.id === p.id && !x.use));
  return {
    turnOn: left.filter(p => installed.includes(p.id)),
    ask: left.filter(p => !installed.includes(p.id) && picks.some(x => x.id === p.id && x.use === undefined)),
  };
}
