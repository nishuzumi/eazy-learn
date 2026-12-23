import { useState } from 'react';
import type { Message } from '../shared/course.ts';
import { ask } from './api.ts';
import { Composer, Messages } from './Chat.tsx';
import { X } from 'lucide-react';
import { Button } from './ui/button.tsx';

type Scene = { course: string; concept: string; level: number; again: number; step: number; order?: number[]; card: boolean; state: 'open' | 'right' | 'wrong' };

const QUICK = {
  card: ['换种方式解释', '举例说明'],
  open: ['给出提示', '解释题意'],
  right: ['解析答案', '常见错误'],
  wrong: ['分析错误', '解析答案'],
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
      .catch(e => `回复失败：${e instanceof Error ? e.message : String(e)}`)
      .then(reply => { setChat([...next, { role: 'agent', text: reply }]); setWaiting(false); });
  };

  return (
    <aside className="tutor" aria-label="助教">
      <header>
        <div><h2>助教</h2><p>{holding ? '作答前仅提供提示' : '解答本节疑问'}</p></div>
        <Button variant="ghost" size="icon" aria-label="收起助教" onClick={onClose}><X /></Button>
      </header>
      <Messages chat={chat} thinking={waiting ? '思考中' : null} nameOf={() => undefined} empty="可针对本节内容提问。退出后对话将清空。" />
      <div className="quick">{QUICK[scene.card ? 'card' : scene.state].map(q => <Button key={q} variant="outline" size="sm" className="rounded-full" disabled={waiting} onClick={() => void send(q)}>{q}</Button>)}</div>
      <Composer temporary disabled={waiting} placeholder={scene.card ? '针对讲解提问' : '针对本题提问'} onSend={send} />
    </aside>
  );
}
