import { Popover as P } from 'radix-ui';
import { allConcepts, type Course } from '../shared/course.ts';
import { t } from '../shared/i18n/index.ts';
import { Rich } from './Rich.tsx';

/** 正文里的关键词：点一下，释义从词上弹出来，不挤动正文；点别处、按 Esc 或再点一下就收起。here 是正在学的知识点，别处的词才注明出处。 */
export function Term({ course, here, term }: { course: Course; here: string; term: string }) {
  const known = lookup(course, term);
  return (
    <P.Root>
      <P.Trigger className="term"><Rich text={term} /></P.Trigger>
      <P.Portal>
        <P.Content className="pop" side="top" sideOffset={10} collisionPadding={16} aria-label={t`关键词释义`}>
          <b><Rich text={term} /></b>
          <p>{known ? <Rich text={known.def} /> : t`释义见本节正文。`}</p>
          {known && known.concept.id !== here && <small>{t`出自「${known.concept.name}」`}</small>}
          <P.Arrow className="tip" width={18} height={9} />
        </P.Content>
      </P.Portal>
    </P.Root>
  );
}

function lookup(course: Course, term: string) {
  for (const concept of allConcepts(course)) {
    const k = concept.keywords.find(k => k.term === term);
    if (k) return { concept, def: k.def };
  }
  return null;
}
