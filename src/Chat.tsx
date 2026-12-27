import { Fragment, useEffect, useRef, useState, type ClipboardEvent, type ReactNode } from 'react';
import { labelText, levelName, type Message } from '../shared/course.ts';
import { lang, t } from '../shared/i18n/index.ts';
import { Figure } from './Figure.tsx';
import { Fruit } from './Fruit.tsx';
import { Rich } from './Rich.tsx';
import { ArrowUp } from 'lucide-react';
import { Button } from './ui/button.tsx';
import { Textarea } from './ui/surface.tsx';

/** 没发出去的草稿。云端网页更新时会重新加载，靠它把草稿放回来。 */
export const draft = { text: '' };

/** 输入框：回车发送，Shift+回车换行。发送失败时保留文字。 */
export function Composer({ placeholder, disabled, locked, autoFocus, temporary, tag, tools, ready, onPaste, onSend }: {
  placeholder: string;
  disabled?: boolean;
  /** 现在用不了：整个变灰，也不能输入。disabled 只是暂时不能发送。 */
  locked?: boolean;
  autoFocus?: boolean;
  /** 临时对话：不碰主对话的草稿。 */
  temporary?: boolean;
  tag?: ReactNode;
  /** 放在输入框下面的按钮。 */
  tools?: ReactNode;
  /** 不输入文字也能发送。 */
  ready?: boolean;
  onPaste?: (e: ClipboardEvent) => void;
  onSend: (text: string) => Promise<unknown>;
}) {
  const [text, write] = useState(temporary ? '' : draft.text);
  const setText = (t: string) => { if (!temporary) draft.text = t; write(t); };
  const [error, setError] = useState('');
  const [sending, setSending] = useState(false);
  const off = locked || disabled || sending || !(text.trim() || ready);
  const send = async () => {
    if (off) return;
    setSending(true);
    setError('');
    try {
      await onSend(text.trim());
      setText('');
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
    setSending(false);
  };
  return (
    <form className={`composer${locked ? ' locked' : ''}`} onSubmit={e => { e.preventDefault(); void send(); }}>
      {tag}
      <Textarea aria-label={placeholder} rows={2} value={text} maxLength={4000} placeholder={placeholder} disabled={locked} autoFocus={autoFocus} onPaste={onPaste}
        onChange={e => setText(e.target.value)}
        onKeyDown={e => {
          // isComposing：中文输入法选字时的回车不算发送。
          if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault();
            void send();
          }
        }} />
      {tools}
      <Button size="icon" className="send" aria-label={t`发送`} disabled={off}><ArrowUp strokeWidth={3} /></Button>
      {error && <p className="error" role="alert">{error}</p>}
    </form>
  );
}

type NameOf = (id: string) => string | undefined;

function Bubble({ m, about }: { m: Message; about?: string }) {
  return (
    <div className={`msg ${m.role}`}>
      {m.role === 'agent' && <Fruit state="done" size={26} />}
      <div>
        {about && <small>{t`关于「${about}」`}</small>}
        {m.text.split(/\n+/).map((p, k) => <p key={k}><Rich text={p} /></p>)}
        {m.figure && <Figure svg={m.figure} />}
        {m.course && <Button variant="outline" size="sm" className="mt-2 w-fit" onClick={() => { location.hash = `c-${m.course}`; }}>{t`打开子本`}</Button>}
      </div>
    </div>
  );
}

/** 上课时的问答，换一题就隔开。 */
export const Talk = ({ chat }: { chat: Message[] }) => chat.map((m, i) => (
  <Fragment key={i}>
    {m.lesson && m.lesson.label !== chat[i - 1]?.lesson?.label && <p className="at">{labelText(m.lesson.label)}</p>}
    <Bubble m={m} />
  </Fragment>
));

const when = (time: number) => {
  const d = new Date(time);
  const zh = lang() === 'zh';
  const clock = zh ? d.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false }) : d.toLocaleTimeString('en', { hour: 'numeric', minute: '2-digit' });
  const month = zh ? d.getMonth() + 1 : d.toLocaleDateString('en', { month: 'short' });
  return `${d.toDateString() === new Date().toDateString() ? t`今天` : t`${month} 月 ${d.getDate()} 日`} ${clock}`;
};
const asked = (chat: Message[]) => chat.filter(m => m.role === 'user').length;

/** 同一次进关卡的问答收在一起，放在第一次提问的位置。 */
export function byVisit(chat: Message[]): (Message | Message[])[] {
  const visits = new Map<string, Message[]>();
  return chat.flatMap<Message | Message[]>(m => {
    if (!m.lesson) return [m];
    const visit = visits.get(m.lesson.visit);
    if (visit) { visit.push(m); return []; }
    const first = [m];
    visits.set(m.lesson.visit, first);
    return [first];
  });
}

/** 一次上课的问答，默认收起。 */
export function Visit({ chat, nameOf }: { chat: Message[]; nameOf: NameOf }) {
  const { name, level, again, time } = chat[0].lesson!;
  return (
    <details className="visit">
      <summary><b>{nameOf(chat[0].focus!) ?? name}</b> {levelName(level, again)}<small>{t`${asked(chat)} 个提问，${when(time)}`}</small></summary>
      <div><Talk chat={chat} /></div>
    </details>
  );
}

/** 某个知识点的全部提问：上课时的按次收起，在地图上针对它问的合成一组。 */
export function History({ chat, concept, nameOf }: { chat: Message[]; concept: string; nameOf: NameOf }) {
  const visits = byVisit(chat.filter(m => m.lesson && m.focus === concept)) as Message[][];
  const talk = chat.filter(m => !m.lesson);
  const onMap = talk.flatMap((m, i) => (m.role === 'user' && m.focus === concept ? [m, ...(talk[i + 1]?.role === 'agent' ? [talk[i + 1]] : [])] : []));
  if (!visits.length && !onMap.length) return null;
  return (
    <>
      <h3>{t`提问记录`}</h3>
      <div className="history">
        {onMap.length > 0 && <details className="visit"><summary><b>{t`课程对话`}</b><small>{t`${asked(onMap)} 个提问`}</small></summary><div>{onMap.map((m, i) => <Bubble key={i} m={m} />)}</div></details>}
        {visits.map(v => <Visit key={v[0].lesson!.visit} chat={v} nameOf={nameOf} />)}
      </div>
    </>
  );
}

export function Messages({ count, thinking, empty, children }: { /** 变了就滚到底。 */ count: number; thinking: string | null; empty: string; children: ReactNode }) {
  const end = useRef<HTMLDivElement>(null);
  // 花括号不能省：新版浏览器的 scrollIntoView 会返回 Promise，React 会把它当成清理函数。
  useEffect(() => { end.current?.scrollIntoView({ block: 'end' }); }, [count, thinking]);
  return (
    <div className="messages" aria-live="polite">
      {!count && !thinking && <p className="note">{empty}</p>}
      {children}
      {thinking && <div className="msg agent busy"><Fruit state="open" size={26} /><div><p>{thinking}…</p></div></div>}
      <div ref={end} />
    </div>
  );
}

/** 关于整门课的对话。上课时的提问收成卡片，不混在里面。 */
export const CourseTalk = ({ chat, nameOf }: { chat: Message[]; nameOf: NameOf }) => byVisit(chat).map((m, i) => (
  Array.isArray(m) ? <Visit key={m[0].lesson!.visit} chat={m} nameOf={nameOf} /> : <Bubble key={i} m={m} about={m.focus && nameOf(m.focus)} />
));
