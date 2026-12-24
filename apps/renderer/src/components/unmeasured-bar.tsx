import type { ReactNode } from 'react';
import { cn } from '@/lib/cn.ts';

// Movement without a measure, inside a progress bar. With reduced motion it does not move, and a
// quarter standing still would read as 25 % done: the whole line is dashed instead (#537).
export function UnmeasuredBar({ fill }: { readonly fill: string }): ReactNode {
  return (
    <div
      className={cn(
        'h-full w-1/4 animate-indeterminate rounded-full motion-reduce:w-full motion-reduce:animate-none motion-reduce:[mask-image:repeating-linear-gradient(90deg,black_0_0.375rem,transparent_0_0.75rem)]',
        fill,
      )}
    />
  );
}
