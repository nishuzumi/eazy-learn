import { X } from 'lucide-react';
import { Dialog as D } from 'radix-ui';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { t } from '../../shared/i18n/index.ts';
import { Button } from './button.tsx';
import { cn } from './cn.ts';

/** 包住弹窗里的按钮：点了就带着动画关上。 */
export const DialogClose = D.Close;

/** 弹窗：焦点锁在里面，按 Esc 或点外面关闭。先播完退场动画，再告诉外面关了。 */
export function Dialog({ title, onClose, children, picture, className }: { title: string; onClose: () => void; children: ReactNode; picture?: ReactNode; className?: string }) {
  const [open, setOpen] = useState(true);
  const tell = useRef(onClose);
  tell.current = onClose;
  // 比 styles.css 里 .sheet 的退场（.16s）略长
  useEffect(() => {
    if (open) return;
    const t = setTimeout(() => tell.current(), 180);
    return () => clearTimeout(t);
  }, [open]);
  return (
    <D.Root open={open} onOpenChange={setOpen}>
      <D.Portal>
        <D.Overlay className="veil fixed inset-0 z-50 bg-black/55" />
        <D.Content aria-describedby={undefined}
          // 里面的下拉列表开着时，Esc 只收起列表
          onEscapeKeyDown={e => { if (document.activeElement?.matches('[role=combobox][aria-expanded=true]')) e.preventDefault(); }}
          className={cn('sheet fixed top-1/2 left-1/2 z-50 grid max-h-[calc(100%-2rem)] w-[min(440px,calc(100%-2rem))] -translate-x-1/2 -translate-y-1/2 gap-3.5 overflow-y-auto rounded-3xl bg-popover p-7 text-popover-foreground shadow-xl', className)}>
          {picture && <div className="grid justify-items-center">{picture}</div>}
          <D.Title className="pr-8 text-2xl">{title}</D.Title>
          {children}
          <D.Close asChild><Button variant="ghost" size="icon" className="absolute top-4 right-4" aria-label={t`关闭`}><X /></Button></D.Close>
        </D.Content>
      </D.Portal>
    </D.Root>
  );
}
