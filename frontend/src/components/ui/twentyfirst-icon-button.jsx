import React from 'react';

/**
 * TwentyFirstIconButton — 21st.dev Micro-Interactive Icon Action Button
 *
 * Designed with Ponytail minimalism & Impeccable human craft:
 * - Zero text rendered inside (Icon Only)
 * - Dentzy Forest Green palette (#1e5038, #174230, #e8f5ee)
 * - 21st.dev subtle elevation box-shadows (no harsh or colored accent lines)
 * - Minimum 44px mobile touch targets (Rule 7 compliance)
 * - Micro-interaction feedback (spring hover lift, active press scale-down)
 * - Full accessibility (aria-label + native tooltip title)
 */
export const TwentyFirstIconButton = ({
  icon,
  children,
  onClick,
  title,
  ariaLabel,
  variant = 'secondary', // 'primary' | 'soft' | 'secondary' | 'ghost' | 'success' | 'danger'
  size = 'md',          // 'sm' (32px/desktop compact) | 'md' (40px) | 'lg' (44px mobile target)
  rounded = 'md',       // 'md' (10px) | 'lg' (14px) | 'full' (circle)
  disabled = false,
  loading = false,
  className = '',
  style = {},
  type = 'button',
  ...props
}) => {
  const accessibleLabel = ariaLabel || title || 'Action';
  const [isMobileViewport, setIsMobileViewport] = React.useState(false);

  React.useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(max-width: 767px)');
    const update = (e) => setIsMobileViewport(e.matches);
    setIsMobileViewport(mq.matches);
    mq.addEventListener('change', update);
    return () => mq.removeEventListener('change', update);
  }, []);

  // Size styling (enforce 44x44px touch target floor on < 768px mobile viewports)
  const dim = { sm: 34, md: 40, lg: 44 }[size] || 40;
  const minDimension = isMobileViewport ? Math.max(dim, 44) : dim;
  const sizeStyles = {
    width: `${minDimension}px`,
    height: `${minDimension}px`,
    minWidth: `${minDimension}px`,
    minHeight: `${minDimension}px`,
  };

  // Radius styling
  const radiusMap = {
    sm: '8px',
    md: '10px',
    lg: '14px',
    full: '9999px',
  };
  const borderRadius = radiusMap[rounded] || '10px';

  // Palette Variants
  const variantStyles = {
    primary: {
      background: '#1e5038',
      color: '#ffffff',
      border: 'none',
      boxShadow: '0 2px 6px -1px rgba(30, 80, 56, 0.3), 0 1px 3px rgba(0, 0, 0, 0.05)',
    },
    soft: {
      background: '#e8f5ee',
      color: '#1e5038',
      border: '1px solid rgba(30, 80, 56, 0.12)',
      boxShadow: '0 1px 3px rgba(0, 0, 0, 0.03)',
    },
    secondary: {
      background: '#ffffff',
      color: '#374151',
      border: '1px solid #e5e7eb',
      boxShadow: '0 1px 3px rgba(0, 0, 0, 0.05), 0 1px 2px -1px rgba(0, 0, 0, 0.04)',
    },
    ghost: {
      background: 'transparent',
      color: '#4b5563',
      border: 'none',
      boxShadow: 'none',
    },
    success: {
      background: '#dcfce7',
      color: '#15803d',
      border: '1px solid #bbf7d0',
      boxShadow: '0 1px 3px rgba(21, 128, 61, 0.08)',
    },
    danger: {
      background: '#fee2e2',
      color: '#dc2626',
      border: '1px solid #fecaca',
      boxShadow: '0 1px 3px rgba(220, 38, 38, 0.08)',
    },
  }[variant] || {};

  const baseStyle = {
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 0,
    cursor: disabled || loading ? 'not-allowed' : 'pointer',
    opacity: disabled ? 0.45 : 1,
    borderRadius,
    transition: 'all 0.16s cubic-bezier(0.16, 1, 0.3, 1)',
    position: 'relative',
    userSelect: 'none',
    flexShrink: 0,
    outline: 'none',
    ...sizeStyles,
    ...variantStyles,
    ...style,
  };

  const [isHovered, setIsHovered] = React.useState(false);
  const [isActive, setIsActive] = React.useState(false);

  // Compute micro-interaction transformations on hover/active
  let computedTransform = 'none';
  let computedBoxShadow = baseStyle.boxShadow;

  if (!disabled && !loading) {
    if (isActive) {
      computedTransform = 'scale(0.95)';
    } else if (isHovered) {
      computedTransform = 'translateY(-1px)';
      if (variant === 'primary') {
        computedBoxShadow = '0 4px 12px -2px rgba(30, 80, 56, 0.4)';
      } else if (variant === 'secondary' || variant === 'soft') {
        computedBoxShadow = '0 3px 10px -2px rgba(0, 0, 0, 0.09)';
      }
    }
  }

  // Hover background override
  let hoverBg = baseStyle.background;
  if (isHovered && !disabled && !loading) {
    if (variant === 'primary') hoverBg = '#174230';
    else if (variant === 'soft') hoverBg = '#dcf2e5';
    else if (variant === 'secondary') hoverBg = '#f9fafb';
    else if (variant === 'ghost') hoverBg = '#f3f4f6';
    else if (variant === 'success') hoverBg = '#bbf7d0';
    else if (variant === 'danger') hoverBg = '#fecaca';
  }

  const activeStyle = {
    ...baseStyle,
    background: hoverBg,
    transform: computedTransform,
    boxShadow: computedBoxShadow,
  };

  return (
    <button
      type={type}
      aria-label={accessibleLabel}
      title={title || accessibleLabel}
      onClick={onClick}
      disabled={disabled || loading}
      onMouseEnter={() => setIsHovered(true)}
      onMouseLeave={() => { setIsHovered(false); setIsActive(false); }}
      onMouseDown={() => setIsActive(true)}
      onMouseUp={() => setIsActive(false)}
      className={`twentyfirst-icon-btn ${className}`}
      style={activeStyle}
      {...props}
    >
      {loading ? (
        <span className="dz-spinner dz-spinner--sm" aria-hidden="true" />
      ) : (
        icon || children
      )}
    </button>
  );
};

export default TwentyFirstIconButton;
