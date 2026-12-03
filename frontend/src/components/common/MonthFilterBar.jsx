'use client';
import React, { useState, useRef, useEffect } from 'react';
import { safeShowPicker } from '../../utils/appleCompat';
import useIsMobile from '../../hooks/useIsMobile';
import { Icons } from './DashboardIcons';
import { PAYMENT_RANGE_OPTIONS } from '../dashboard/shared/constants';

/**
 * MonthFilterBar — Native month picker with Apple/Safari safeShowPicker() and 44px mobile touch targets.
 */
export default function MonthFilterBar({
  id = 'dz-month-filter',
  value = '',
  onChange,
  onClear,
  clearValue = '',
  clearLabel = 'All Months',
  label = 'Month:',
  placeholder = 'Select Month',
  extraActions = null,
  isMobile,
  className = '',
  style,
}) {
  const detectedMobile = useIsMobile();
  const mobile = isMobile !== undefined ? isMobile : Boolean(detectedMobile);
  const inputValue = value && value !== clearValue ? value : '';
  const hasSelection = Boolean(inputValue);
  const minH = mobile ? '44px' : '36px';

  const handleClear = () => {
    if (onClear) onClear();
    else onChange?.(clearValue);
  };

  return (
    <div
      className={className}
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: '8px',
        flexWrap: 'wrap',
        ...style,
      }}
    >
      {label ? (
        <label
          htmlFor={id}
          style={{
            fontSize: mobile ? '0.82rem' : '0.8rem',
            fontWeight: 600,
            color: '#4a7060',
            whiteSpace: 'nowrap',
          }}
        >
          {label}
        </label>
      ) : null}

      <input
        id={id}
        type="month"
        value={inputValue}
        placeholder={placeholder}
        aria-label={placeholder || 'Select Month'}
        data-empty={!hasSelection}
        onClick={safeShowPicker}
        onChange={(e) => onChange?.(e.target.value || clearValue)}
        style={{
          border: '1px solid var(--dz-color-border-strong, #c2dcd0)',
          borderRadius: '8px',
          padding: mobile ? '6px 10px' : '4px 10px',
          fontSize: mobile ? '0.84rem' : '0.8rem',
          fontWeight: 600,
          color: 'var(--dz-color-text-forest, #1a3028)',
          background: '#ffffff',
          cursor: 'pointer',
          minHeight: minH,
          boxSizing: 'border-box',
        }}
      />

      {hasSelection && (
        <button
          type="button"
          onClick={handleClear}
          style={{
            background: '#f0f5f2',
            border: '1px solid #d4e3db',
            borderRadius: '8px',
            padding: mobile ? '8px 12px' : '5px 10px',
            fontSize: '0.78rem',
            color: '#4a7060',
            cursor: 'pointer',
            fontWeight: 600,
            minHeight: minH,
            display: 'inline-flex',
            alignItems: 'center',
          }}
        >
          {clearLabel}
        </button>
      )}

      {extraActions}
    </div>
  );
}

/**
 * RangeFilterMenu — Compact filter icon button + popover for 1M / 3M / 6M / 1Y / All Time
 * (plus optional specific month picker when onMonthChange is provided).
 */
export function RangeFilterMenu({
  rangeValue = 'all',
  onRangeChange,
  monthValue = '',
  onMonthChange,
  isMobile,
  ariaLabel = 'Filter by time period',
  fullWidth = false,
}) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef(null);
  const detectedMobile = useIsMobile();
  const mobile = isMobile !== undefined ? isMobile : Boolean(detectedMobile);
  const minH = mobile ? '44px' : '36px';

  useEffect(() => {
    if (!open) return;
    const onOutside = (e) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target)) setOpen(false);
    };
    const onKey = (e) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', onOutside);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onOutside);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const activeRange = monthValue ? '' : (rangeValue || 'all');
  const activeLabel = monthValue
    ? monthValue
    : (PAYMENT_RANGE_OPTIONS.find((o) => o.key === activeRange)?.label || 'All Time');
  const isFiltered = Boolean(monthValue) || (activeRange && activeRange !== 'all');

  return (
    <div ref={wrapRef} style={{ position: 'relative', width: fullWidth ? '100%' : 'auto' }}>
      <button
        type="button"
        aria-label={ariaLabel}
        aria-expanded={open}
        aria-haspopup="menu"
        onClick={() => setOpen((v) => !v)}
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: fullWidth ? 'space-between' : 'center',
          gap: '7px',
          width: fullWidth ? '100%' : 'auto',
          minHeight: minH,
          padding: mobile ? '8px 12px' : '6px 11px',
          borderRadius: '8px',
          border: isFiltered ? '1px solid rgba(30, 80, 56, 0.35)' : '1px solid var(--dz-color-border-strong, #c2dcd0)',
          background: isFiltered ? '#e8f5ee' : '#f8faf9',
          color: isFiltered ? '#1e5038' : 'var(--dz-color-text-forest, #1a3028)',
          fontSize: mobile ? '0.82rem' : '0.78rem',
          fontWeight: 600,
          cursor: 'pointer',
          whiteSpace: 'nowrap',
        }}
      >
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
          {Icons.filter(14)}
          <span>{activeLabel}</span>
        </span>
        {Icons.chevronDown(13, 2.2)}
      </button>

      {open && (
        <div
          role="menu"
          style={{
            position: 'absolute',
            right: 0,
            top: 'calc(100% + 6px)',
            minWidth: onMonthChange ? '215px' : '180px',
            background: '#ffffff',
            border: '1px solid #d0ded6',
            borderRadius: '12px',
            boxShadow: '0 10px 26px rgba(26, 48, 40, 0.14)',
            padding: '6px',
            zIndex: 50,
            display: 'flex',
            flexDirection: 'column',
            gap: '2px',
          }}
        >
          {PAYMENT_RANGE_OPTIONS.map((opt) => {
            const selected = activeRange === opt.key;
            return (
              <button
                key={opt.key}
                type="button"
                role="menuitemradio"
                aria-checked={selected}
                onClick={() => {
                  onRangeChange?.(opt.key);
                  setOpen(false);
                }}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  width: '100%',
                  textAlign: 'left',
                  padding: mobile ? '10px 10px' : '7px 10px',
                  minHeight: mobile ? '40px' : '32px',
                  border: 'none',
                  borderRadius: '8px',
                  background: selected ? '#1e5038' : 'transparent',
                  color: selected ? '#ffffff' : '#1a3028',
                  fontSize: '0.8rem',
                  fontWeight: 600,
                  cursor: 'pointer',
                }}
              >
                <span>{opt.label}</span>
                {selected && Icons.check(13, 2.5)}
              </button>
            );
          })}

          {typeof onMonthChange === 'function' && (
            <div style={{ borderTop: '1px solid #e8f0ec', marginTop: '4px', paddingTop: '8px', padding: '8px 6px 4px' }}>
              <label style={{ display: 'block', fontSize: '0.72rem', fontWeight: 700, color: '#708c80', marginBottom: '4px' }}>
                Specific Month
              </label>
              <input
                type="month"
                value={monthValue || ''}
                aria-label="Select Specific Month"
                onClick={safeShowPicker}
                onChange={(e) => {
                  onMonthChange(e.target.value);
                  setOpen(false);
                }}
                style={{
                  width: '100%',
                  boxSizing: 'border-box',
                  border: '1px solid #c2dcd0',
                  borderRadius: '7px',
                  padding: '6px 8px',
                  minHeight: mobile ? '40px' : '32px',
                  fontSize: '0.78rem',
                  fontWeight: 600,
                  color: '#1a3028',
                  background: '#f8faf9',
                  cursor: 'pointer',
                }}
              />
            </div>
          )}
        </div>
      )}
    </div>
  );
}
