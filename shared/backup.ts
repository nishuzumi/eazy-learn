import { z } from 'zod';
import { Course, type Message, type MoreLevels } from './course.ts';

/** 本地版导出的全部数据：课程、对话、第 2、3 级的题和进度。不含设置和密钥。 */
export const Backup = z.object({
  shixue: z.literal('backup'),
  courses: z.array(Course),
  chats: z.record(z.string(), z.array(z.custom<Message>(m => !!m && typeof m === 'object' && 'role' in m))),
  /** 课程 id → 知识点 id → 各套题 */
  levels: z.record(z.string(), z.record(z.string(), z.custom<MoreLevels>(v => !!v && typeof v === 'object' && 'steps' in v))),
  progress: z.object({ marks: z.record(z.string(), z.record(z.string(), z.unknown())).default({}), xp: z.number().default(0), days: z.array(z.string()).default([]) }).loose(),
});
export type Backup = z.infer<typeof Backup>;
export const isBackup = (raw: unknown) => !!raw && typeof raw === 'object' && (raw as { shixue?: unknown }).shixue === 'backup';
