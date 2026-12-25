import * as Tooltip from '@radix-ui/react-tooltip';

/**
 * 播放器工具提示：400ms 首次出现，150ms 内移到相邻控件即时出现。
 * 原生 title 的延迟由操作系统决定（通常 500ms 以上），这里统一成可预期的节奏。
 */
export function HintProvider({ children }) {
  return (
    <Tooltip.Provider delayDuration={400} skipDelayDuration={150}>
      {children}
    </Tooltip.Provider>
  );
}

export default function PlayerHint({ label, shortcut = '', side = 'top', enabled = true, children }) {
  if (!enabled || !label) return children;
  return (
    <Tooltip.Root>
      <Tooltip.Trigger asChild>{children}</Tooltip.Trigger>
      <Tooltip.Portal>
        <Tooltip.Content className="hg-ui-tooltip player-hint" side={side} sideOffset={8} collisionPadding={8}>
          <span>{label}</span>
          {shortcut ? <kbd style={{ marginLeft: 6, opacity: 0.7, fontSize: 11 }}>{shortcut}</kbd> : null}
        </Tooltip.Content>
      </Tooltip.Portal>
    </Tooltip.Root>
  );
}
