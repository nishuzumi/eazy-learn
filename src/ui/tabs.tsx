import { Tabs as T } from 'radix-ui';
import type { ComponentProps } from 'react';
import { cn } from './cn.ts';

export const Tabs = T.Root;
export const TabsList = ({ className, ...props }: ComponentProps<typeof T.List>) =>
  <T.List className={cn('flex rounded-2xl bg-muted p-1', className)} {...props} />;
/** 内容不放在 Tabs 里面，所以不声明 aria-controls。 */
export const TabsTrigger = ({ className, ...props }: ComponentProps<typeof T.Trigger>) => (
  <T.Trigger aria-controls={undefined} className={cn("inline-flex min-h-10 flex-auto items-center justify-center gap-2 rounded-xl px-3.5 font-extrabold whitespace-nowrap text-muted-foreground transition-colors hover:text-foreground data-[state=active]:bg-background data-[state=active]:text-foreground data-[state=active]:shadow-sm [&_svg]:size-[18px] [&_svg]:shrink-0", className)} {...props} />
);
