import React from 'react';
import { Drawer } from 'vaul';

// 基于 vaul 的窄屏/移动端暖黑金底部抽屉：用于选集、评论、筛选等按需浮层。
export function FeedMobileSheet({
  open,
  onOpenChange,
  title,
  description,
  children,
}) {
  return (
    <Drawer.Root open={open} onOpenChange={onOpenChange}>
      <Drawer.Portal>
        <Drawer.Overlay
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(11, 9, 6, 0.72)',
            zIndex: 90,
          }}
        />
        <Drawer.Content
          style={{
            position: 'fixed',
            left: 0,
            right: 0,
            bottom: 0,
            maxHeight: '82vh',
            display: 'flex',
            flexDirection: 'column',
            background: 'linear-gradient(180deg, #121215, #0b0b0d)',
            borderTop: '1px solid rgba(255, 255, 255, 0.12)',
            borderRadius: '16px 16px 0 0',
            color: '#f5f5f7',
            zIndex: 91,
            outline: 'none',
          }}
        >
          <div
            aria-hidden="true"
            style={{
              width: 36,
              height: 4,
              borderRadius: 999,
              background: '#4a4236',
              margin: '10px auto 6px',
              flexShrink: 0,
            }}
          />
          {title && (
            <Drawer.Title
              style={{
                fontSize: 15,
                fontWeight: 600,
                padding: '6px 16px 10px',
                borderBottom: '1px solid rgba(255, 255, 255, 0.10)',
                margin: 0,
              }}
            >
              {title}
            </Drawer.Title>
          )}
          {description && (
            <Drawer.Description
              style={{
                fontSize: 12,
                color: 'rgba(245, 245, 247, 0.68)',
                padding: '0 16px 8px',
                margin: 0,
              }}
            >
              {description}
            </Drawer.Description>
          )}
          <div style={{ flex: 1, overflowY: 'auto', padding: '12px 16px 20px' }}>
            {children}
          </div>
        </Drawer.Content>
      </Drawer.Portal>
    </Drawer.Root>
  );
}
