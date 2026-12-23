import { useState } from 'react';
import type { Message } from '../shared/course.ts';
import { ask } from './api.ts';
import { Composer, Messages, Talk } from './Chat.tsx';
import { X } from 'lucide-react';
import { Button } from './ui/button.tsx';

type Scene = { /** 这一次进关卡的编号。 */ visit: string; name: string; label: string; course: string; concept: string; level: number; again: number; step: number; order?: number[]; card: boolean; state: 'open' | 'right' | 'wrong' };

const QUICK = {
  card: ['换种方式解释', '举例说明'],
  open: ['给出提示', '解释题意'],
  right: ['解析答案', '常见错误'],
  wrong: ['分析错误', '解析答案'],
};

/** 上课时的助教。自己的课，问答记进课程的对话；别人的课没有地方存，退出就没了。
 * earlier 是以前在这个知识点上的问答，没有就是不保存。hidden 是其中还不能看的：会透露没做的题。 */
export function Tutor({ scene, earlier, hidden, onSaved, onClose }: { scene: Scene; earlier?: Message[]; hidden: number; onSaved: () => void; onClose: () => void }) {
  const [chat, setChat] = useState<Message[]>([]);
  const [waiting, setWaiting] = useState(false);
  const [lost, setLost] = useState(false);
  const holding = !scene.card && scene.state === 'open';

  const send = async (text: string) => {
    if (waiting) return;
    const { course, card: _, name, label, ...where } = scene;
    const at = { focus: scene.concept, lesson: { visit: scene.visit, name, level: scene.level, again: scene.again, step: scene.step, label, time: Date.now() } };
    const next: Message[] = [...chat, { role: 'user', text, ...at }];
    setChat(next);
    setWaiting(true);
    // 不等结果：让输入框马上清空，回复到了再补上
    void ask(course, { ...where, chat: next.slice(-12).map(({ role, text }) => ({ role, text })) })
      .then(({ reply, saved }) => { setLost(!!earlier && !saved); onSaved(); return reply; }, e => `回复失败：${e instanceof Error ? e.message : String(e)}`)
      .then(reply => { setChat([...next, { role: 'agent', text: reply, ...at }]); setWaiting(false); });
  };

  return (
    <aside className="tutor" aria-label="助教">
      <header>
        <div><h2>助教</h2><p>{scene.name}，{holding ? '作答前仅提供提示' : '解答本节疑问'}</p></div>
        <Button variant="ghost" size="icon" aria-label="收起助教" onClick={onClose}><X /></Button>
      </header>
      <Messages count={chat.length} thinking={waiting ? '思考中' : null} empty={`可针对本节内容提问。${earlier ? '' : '退出后对话将清空。'}`}>
        {earlier && earlier.length > 0 && <details className="visit"><summary>之前的 {earlier.filter(m => m.role === 'user').length} 个提问</summary><div><Talk chat={earlier} /></div></details>}
        {hidden > 0 && <p className="note">另有 {hidden} 个提问，作答后显示</p>}
        <Talk chat={chat} />
      </Messages>
      {lost && <p className="error" role="alert">最近的对话未能保存</p>}
      <div className="quick">{QUICK[scene.card ? 'card' : scene.state].map(q => <Button key={q} variant="outline" size="sm" className="rounded-full" disabled={waiting} onClick={() => void send(q)}>{q}</Button>)}</div>
      <Composer temporary disabled={waiting} placeholder={scene.card ? '针对讲解提问' : '针对本题提问'} onSend={send} />
    </aside>
  );
}
