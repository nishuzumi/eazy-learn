import { X } from 'lucide-react';
import { Dialog as D } from 'radix-ui';
import type { ReactNode } from 'react';
import { Button } from './button.tsx';

/** 弹窗：焦点锁在里面，按 Esc 或点外面关闭。 */
export function Dialog({ title, onClose, children, picture }: { title: string; onClose: () => void; children: ReactNode; picture?: ReactNode }) {
  return (
    <D.Root open onOpenChange={open => { if (!open) onClose(); }}>
      <D.Portal>
        <D.Overlay className="fixed inset-0 z-50 bg-black/55" />
        <D.Content aria-describedby={undefined}
          // 里面的下拉列表开着时，Esc 只收起列表
          onEscapeKeyDown={e => { if (document.activeElement?.matches('[role=combobox][aria-expanded=true]')) e.preventDefault(); }}
          className="fixed top-1/2 left-1/2 z-50 grid max-h-[calc(100%-2rem)] w-[min(440px,calc(100%-2rem))] -translate-x-1/2 -translate-y-1/2 gap-3.5 overflow-y-auto rounded-3xl bg-popover p-7 text-popover-foreground shadow-xl">
          {picture && <div className="grid justify-items-center">{picture}</div>}
          <D.Title className="pr-8 text-2xl">{title}</D.Title>
          {children}
          <D.Close asChild><Button variant="ghost" size="icon" className="absolute top-4 right-4" aria-label="关闭"><X /></Button></D.Close>
        </D.Content>
      </D.Portal>
    </D.Root>
  );
}
