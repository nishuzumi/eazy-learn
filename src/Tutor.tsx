import { useState } from 'react';
import type { Exercise, Message } from '../shared/course.ts';
import { adapt, ask, getSession, say } from './api.ts';
import { Composer, Messages, Talk } from './Chat.tsx';
import type { Coached } from '../shared/coach.ts';
import { t } from '../shared/i18n/index.ts';
import { Rich } from './Rich.tsx';
import { X } from 'lucide-react';
import { Button } from './ui/button.tsx';

type Scene = { /** 这一次进关卡的编号。 */ visit: string; name: string; label: string; course: string; concept: string; level: number; again: number; step: number; order?: number[]; /** 正在做的铺垫题。 */ lead?: Exercise; card: boolean; state: 'open' | 'right' | 'wrong' };

const why = (e: unknown) => (e instanceof Error ? e.message : String(e));

const QUICK = {
  card: [t`换种方式解释`, t`举例说明`, t`内容太难`],
  open: [t`给出提示`, t`解释题意`, t`题目太难`],
  right: [t`解析答案`, t`常见错误`],
  wrong: [t`分析错误`, t`解析答案`, t`题目太难`],
};

/** 上课时的助教。自己的课，问答记进课程的对话；别人的课没有地方存，退出就没了。
 * earlier 是以前在这个知识点上的问答，没有就是不保存。hidden 是其中还不能看的：会透露没做的题。
 * 学习者觉得太难时，助教说出难点，由他决定要不要加铺垫题（onLead，返回是否加上了）、调整后面的题（onAdjust）；助教判断整门课不适合他时，自己定方案改成子本。 */
export function Tutor({ scene, earlier, hidden, onSaved, onAdapted, canLead, onLead, onAdjust, onClose }: { scene: Scene; earlier?: Message[]; hidden: number; onSaved: () => void; /** 改出子本后告诉外面；不给就是不能另存。 */ onAdapted?: () => void; canLead: boolean; onLead: (hard: string) => Promise<boolean>; onAdjust: (hard: string) => Promise<void>; onClose: () => void }) {
  const [chat, setChat] = useState<Message[]>([]);
  const [waiting, setWaiting] = useState(false);
  const [lost, setLost] = useState(false);
  const [reworking, setReworking] = useState(false);
  const [hard, setHard] = useState<{ text: string; step: number; adjusted?: boolean } | null>(null);
  const [version, setVersion] = useState(''); // 这次对话改出的子本，再提意见就接着改它
  const [busy, setBusy] = useState<'lead' | 'adjust' | null>(null);
  const leadable = canLead && hard?.step === scene.step;
  const holding = !scene.card && scene.state === 'open';

  /** 现在说的话出自哪一题。 */
  const here = () => ({ focus: scene.concept, lesson: { visit: scene.visit, name: scene.name, level: scene.level, again: scene.again, step: scene.step, label: scene.label, time: Date.now() } });
  const send = async (text: string) => {
    if (waiting) return;
    const { course, card: _, name: __, label: ___, ...where } = scene;
    const at = here();
    const next: Message[] = [...chat, { role: 'user', text, ...at }];
    setChat(next);
    setWaiting(true);
    // 不等结果：让输入框马上清空，回复到了再补上
    void ask(course, { ...where, chat: next.slice(-12).map(({ role, text, figure }) => ({ role, text, ...(figure && { figure }) })) })
      .then(r => { setLost(!!earlier && !r.saved); onSaved(); return r; }, (e): Coached => ({ reply: t`回复失败：${why(e)}` }))
      .then(({ reply, figure, hard, remake }) => {
        tell(reply, undefined, at, figure);
        // 整门课都要改了，就不再问要不要调整题目
        setHard(h => (remake ? null : hard ? { text: hard, step: scene.step } : h));
        if (remake) return rework(remake);
      })
      .finally(() => setWaiting(false));
  };
  const tell = (text: string, course?: string, at = here(), figure?: string) => setChat(c => [...c, { role: 'agent', text, ...at, ...(figure && { figure }), ...(course && { course }) }]);
  /** 助教判断这门课不适合他：照它的方案改，另存为子本，改完说明改了什么。 */
  const rework = async (wish: string) => {
    if (!onAdapted) return tell(t`当前账号无法保存改编后的课程。`);
    setReworking(true);
    try {
      const { id } = await (version ? say(version, wish) : adapt(scene.course, wish));
      setVersion(id);
      onAdapted();
      let s = await getSession(id);
      while (s.thinking) {
        await new Promise(r => setTimeout(r, 1000));
        s = await getSession(id);
      }
      tell(`${version ? t`子本已更新。` : t`已另存为子本，原课程不变。`}\n${s.chat.at(-1)?.text ?? ''}`, id);
      onAdapted();
    } catch (e) {
      tell(t`改编失败：${why(e)}`);
    }
    setReworking(false);
  };
  const act = async (what: 'lead' | 'adjust') => {
    const { text } = hard!;
    setBusy(what);
    try {
      if (what === 'lead') tell(await onLead(text) ? t`已加入铺垫题，完成后返回原题。` : t`本题已作答，未加入铺垫题。`);
      else {
        await onAdjust(text);
        setHard(h => h?.text === text ? { ...h, adjusted: true } : h);
        tell(t`已记录难点，后续题目将据此调整。等级标准不变。`);
      }
    } catch (e) {
      tell(t`操作失败：${why(e)}`);
    }
    setBusy(null);
  };

  return (
    <aside className="tutor" aria-label={t`助教`}>
      <header>
        <div><h2>{t`助教`}</h2><p>{holding ? t`${scene.name}，作答前仅提供提示` : t`${scene.name}，解答本节疑问`}</p></div>
        <Button variant="ghost" size="icon" aria-label={t`收起助教`} onClick={onClose}><X /></Button>
      </header>
      <Messages count={chat.length} thinking={reworking ? t`正在改编课程` : waiting ? t`思考中` : null} empty={earlier ? t`可针对本节内容提问。` : t`可针对本节内容提问。退出后对话将清空。`}>
        {earlier && earlier.length > 0 && <details className="visit"><summary>{t`之前的 ${earlier.filter(m => m.role === 'user').length} 个提问`}</summary><div><Talk chat={earlier} /></div></details>}
        {hidden > 0 && <p className="note">{t`另有 ${hidden} 个提问，作答后显示`}</p>}
        <Talk chat={chat} />
        {hard && (leadable || !hard.adjusted) && (
          <div className="hard" role="group" aria-label={t`调整题目`}>
            <p>{t`难点：`}<Rich text={hard.text} /></p>
            {leadable && <Button size="sm" disabled={!!busy} onClick={() => void act('lead')}>{busy === 'lead' ? t`生成中` : t`先做铺垫题`}</Button>}
            {!hard.adjusted && <Button variant="outline" size="sm" disabled={!!busy} onClick={() => void act('adjust')}>{busy === 'adjust' ? t`保存中` : t`调整后续题目`}</Button>}
          </div>
        )}
      </Messages>
      {lost && <p className="error" role="alert">{t`最近的对话未能保存`}</p>}
      <div className="quick">{QUICK[scene.card ? 'card' : scene.state].map(q => <Button key={q} variant="outline" size="sm" className="rounded-full" disabled={waiting} onClick={() => void send(q)}>{q}</Button>)}</div>
      <Composer temporary disabled={waiting} placeholder={scene.card ? t`针对讲解提问` : t`针对本题提问`} onSend={send} />
    </aside>
  );
}
