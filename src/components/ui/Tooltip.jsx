import React from 'react';
import * as TooltipPrimitive from '@radix-ui/react-tooltip';
import './ui-primitives.css';

/**
 * 暖黑金可复用 Tooltip 原语（基于项目已安装的 @radix-ui/react-tooltip，零新依赖）。
 */
export function TooltipProvider({ delayDuration = 180, skipDelayDuration = 120, children, ...props }) {
  return (
    <TooltipPrimitive.Provider
      delayDuration={delayDuration}
      skipDelayDuration={skipDelayDuration}
      {...props}
    >
      {children}
    </TooltipPrimitive.Provider>
  );
}

export function Tooltip({
  content,
  side = 'right',
  sideOffset = 10,
  align = 'center',
  disabled = false,
  children,
}) {
  if (!content || disabled) return children;
  return (
    <TooltipPrimitive.Root>
      <TooltipPrimitive.Trigger asChild>{children}</TooltipPrimitive.Trigger>
      <TooltipPrimitive.Portal>
        <TooltipPrimitive.Content
          side={side}
          sideOffset={sideOffset}
          align={align}
          className="hg-ui-tooltip"
        >
          {content}
          <TooltipPrimitive.Arrow className="hg-ui-tooltip-arrow" width={10} height={5} />
        </TooltipPrimitive.Content>
      </TooltipPrimitive.Portal>
    </TooltipPrimitive.Root>
  );
}

export default Tooltip;
