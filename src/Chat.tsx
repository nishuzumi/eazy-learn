import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { Message } from '../shared/course.ts';
import { Fruit } from './Fruit.tsx';
import { Rich } from './Rich.tsx';
import { ArrowUp } from 'lucide-react';
import { Button } from './ui/button.tsx';
import { Textarea } from './ui/surface.tsx';

/** 没发出去的草稿。云端网页更新时会重新加载，靠它把草稿放回来。 */
export const draft = { text: '' };

/** 输入框：回车发送，Shift+回车换行。发送失败时保留文字。 */
export function Composer({ placeholder, disabled, autoFocus, temporary, tag, onSend }: {
  placeholder: string;
  disabled?: boolean;
  autoFocus?: boolean;
  /** 临时对话：不碰主对话的草稿。 */
  temporary?: boolean;
  tag?: ReactNode;
  onSend: (text: string) => Promise<unknown>;
}) {
  const [text, write] = useState(temporary ? '' : draft.text);
  const setText = (t: string) => { if (!temporary) draft.text = t; write(t); };
  const [error, setError] = useState('');
  const [sending, setSending] = useState(false);
  const off = disabled || sending || !text.trim();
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
    <form className="composer" onSubmit={e => { e.preventDefault(); void send(); }}>
      {tag}
      <Textarea aria-label={placeholder} rows={2} value={text} maxLength={4000} placeholder={placeholder} autoFocus={autoFocus}
        onChange={e => setText(e.target.value)}
        onKeyDown={e => {
          // isComposing：中文输入法选字时的回车不算发送。
          if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault();
            void send();
          }
        }} />
      <Button size="icon" className="send" aria-label="发送" disabled={off}><ArrowUp strokeWidth={3} /></Button>
      {error && <p className="error" role="alert">{error}</p>}
    </form>
  );
}

export function Messages({ chat, thinking, nameOf, empty = '可以问任何知识点，也可以让我改这张图，比如「再浅一点」「加一章讲实战」。' }: { chat: Message[]; thinking: string | null; empty?: string; nameOf: (id: string) => string | undefined }) {
  const end = useRef<HTMLDivElement>(null);
  // 花括号不能省：新版浏览器的 scrollIntoView 会返回 Promise，React 会把它当成清理函数。
  useEffect(() => { end.current?.scrollIntoView({ block: 'end' }); }, [chat.length, thinking]);
  return (
    <div className="messages" aria-live="polite">
      {!chat.length && !thinking && <p className="note">{empty}</p>}
      {chat.map((m, i) => (
        <div key={i} className={`msg ${m.role}`}>
          {m.role === 'agent' && <Fruit state="done" mood="happy" size={28} />}
          <div>
            {m.focus && nameOf(m.focus) && <small>关于「{nameOf(m.focus)}」</small>}
            {m.text.split(/\n+/).map((p, k) => <p key={k}><Rich text={p} /></p>)}
          </div>
        </div>
      ))}
      {thinking && <div className="msg agent busy"><Fruit state="open" mood="happy" size={28} /><div><p>{thinking}…</p></div></div>}
      <div ref={end} />
    </div>
  );
}
