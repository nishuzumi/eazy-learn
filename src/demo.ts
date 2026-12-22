import type { Course } from '../shared/course.ts';

export const courses = Object.values(
  import.meta.glob<Course>('../data/courses/*.json', { eager: true, import: 'default' }),
).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
