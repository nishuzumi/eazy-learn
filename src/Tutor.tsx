import { useState } from 'react';
import type { Message } from '../shared/course.ts';
import { ask } from './api.ts';
import { Composer, Messages } from './Chat.tsx';
import { X } from 'lucide-react';
import { Button } from './ui/button.tsx';

type Scene = { course: string; concept: string; level: number; again: number; step: number; order?: number[]; card: boolean; state: 'open' | 'right' | 'wrong' };

const QUICK = {
  card: ['换个说法讲一遍', '举个具体的例子'],
  open: ['给我一点提示', '这道题在问什么？'],
  right: ['为什么是这个答案？', '还有什么容易搞错？'],
  wrong: ['我错在哪？', '为什么是这个答案？'],
};

/** 上课时旁边的助教。对话只在这一节里，退出就没了。 */
export function Tutor({ scene, onClose }: { scene: Scene; onClose: () => void }) {
  const [chat, setChat] = useState<Message[]>([]);
  const [waiting, setWaiting] = useState(false);
  const holding = !scene.card && scene.state === 'open';

  const send = async (text: string) => {
    if (waiting) return;
    const next: Message[] = [...chat, { role: 'user', text }];
    setChat(next);
    setWaiting(true);
    const { course, card: _, ...where } = scene;
    // 不等结果：让输入框马上清空，回复到了再补上
    void ask(course, { ...where, chat: next.slice(-12).map(({ role, text }) => ({ role, text })) })
      .catch(e => `没有回复成功：${e instanceof Error ? e.message : String(e)}`)
      .then(reply => { setChat([...next, { role: 'agent', text: reply }]); setWaiting(false); });
  };

  return (
    <aside className="tutor" aria-label="助教">
      <header>
        <div><h2>助教</h2><p>{holding ? '答题前只给提示，不说答案' : '有疑问随时问'}</p></div>
        <Button variant="ghost" size="icon" aria-label="收起助教" onClick={onClose}><X /></Button>
      </header>
      <Messages chat={chat} thinking={waiting ? '正在想' : null} nameOf={() => undefined} empty="哪里没懂，直接问。这里的对话只留在这一节，退出就清空。" />
      <div className="quick">{QUICK[scene.card ? 'card' : scene.state].map(q => <Button key={q} variant="outline" size="sm" className="rounded-full" disabled={waiting} onClick={() => void send(q)}>{q}</Button>)}</div>
      <Composer temporary disabled={waiting} placeholder={scene.card ? '问问这段讲解' : '问问这道题'} onSend={send} />
    </aside>
  );
}
