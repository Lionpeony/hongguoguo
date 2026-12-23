import React from 'react';
import './ui-primitives.css';

/**
 * 暖黑金可复用 Switch 原语（遵循 WAI-ARIA role="switch" 与 shadcn/ui 规范，零新依赖）。
 */
export const Switch = React.forwardRef(function Switch(
  {
    checked = false,
    onCheckedChange,
    disabled = false,
    size = 'md',
    className = '',
    ...props
  },
  ref,
) {
  return (
    <button
      ref={ref}
      type="button"
      role="switch"
      aria-checked={Boolean(checked)}
      disabled={disabled}
      data-state={checked ? 'checked' : 'unchecked'}
      data-size={size}
      className={`hg-ui-switch${className ? ` ${className}` : ''}`}
      onClick={() => {
        if (!disabled) onCheckedChange?.(!checked);
      }}
      {...props}
    >
      <span className="hg-ui-switch-thumb" aria-hidden="true" />
    </button>
  );
});

export default Switch;
