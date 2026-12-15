'use client';
import React, { useRef, useState, useCallback, useEffect } from 'react';
import { motion } from 'framer-motion';
import { cn } from '../../lib/utils';

/**
 * TwentyFirstOtpBox — 21st.dev
 *
 * Animated 6-digit OTP input with:
 * - Auto-focus advance on keystroke
 * - Backspace navigation
 * - Paste support (full 6-digit paste)
 * - Focus ring expansion with spring scale
 * - Shake animation on error
 * - Caret blink animation
 */
export function TwentyFirstOtpBox({
  length = 6,
  value = '',
  onChange,
  onComplete,
  hasError = false,
  disabled = false,
  className = '',
  autoFocus = true,
}) {
  const inputRefs = useRef([]);
  const lastKeyRef = useRef(null);
  const [focusedIndex, setFocusedIndex] = useState(-1);
  const safeValue = String(value ?? '').replace(/\D/g, '').slice(0, length);
  const digits = safeValue.split('').concat(Array(length).fill('')).slice(0, length);

  const focusInput = useCallback((index) => {
    if (index >= 0 && index < length && inputRefs.current[index]) {
      inputRefs.current[index].focus();
    }
  }, [length]);

  useEffect(() => {
    if (autoFocus && inputRefs.current[0]) {
      // Small delay to avoid SSR issues
      const t = setTimeout(() => inputRefs.current[0]?.focus(), 50);
      return () => clearTimeout(t);
    }
  }, [autoFocus]);

  const updateValue = useCallback((newDigits) => {
    const newVal = newDigits.join('');
    onChange?.(newVal);
    if (newVal.length === length && newDigits.every(d => d !== '')) {
      onComplete?.(newVal);
    }
  }, [onChange, onComplete, length]);

  const handleChange = useCallback((e, index) => {
    if (disabled) return;
    const raw = e.target.value;
    const clean = raw.replace(/\D/g, '');

    if (raw === '') {
      const newDigits = [...digits];
      if (newDigits[index]) {
        newDigits[index] = '';
        updateValue(newDigits);
        if (lastKeyRef.current === 'Unidentified' && index > 0) {
          focusInput(index - 1);
        }
      } else if (index > 0) {
        newDigits[index - 1] = '';
        updateValue(newDigits);
        focusInput(index - 1);
      }
      lastKeyRef.current = null;
      return;
    }

    if (!clean) {
      lastKeyRef.current = null;
      return;
    }

    // Handle multi-digit input (e.g. SMS one-time-code autofill or replacing an existing digit)
    if (clean.length > 1) {
      if (digits[index] && clean.length === 2) {
        const char = clean[0] === digits[index] ? clean[1] : clean[0];
        const newDigits = [...digits];
        newDigits[index] = char;
        updateValue(newDigits);
        if (index < length - 1) {
          focusInput(index + 1);
        }
      } else {
        const startIdx = clean.length >= length ? 0 : index;
        const newDigits = [...digits];
        for (let i = 0; i < clean.length && startIdx + i < length; i++) {
          newDigits[startIdx + i] = clean[i];
        }
        updateValue(newDigits);
        focusInput(Math.min(startIdx + clean.length, length - 1));
      }
      lastKeyRef.current = null;
      return;
    }

    const newDigits = [...digits];
    newDigits[index] = clean;
    updateValue(newDigits);
    lastKeyRef.current = null;

    if (index > safeValue.length) {
      focusInput(Math.min(newDigits.join('').length, length - 1));
    } else if (index < length - 1) {
      focusInput(index + 1);
    }
  }, [disabled, digits, safeValue.length, length, focusInput, updateValue]);

  const handleKeyDown = useCallback((e, index) => {
    if (disabled) return;
    lastKeyRef.current = e.key;
    if (e.key === 'Backspace') {
      e.preventDefault();
      const newDigits = [...digits];
      if (newDigits[index]) {
        newDigits[index] = '';
        updateValue(newDigits);
      } else if (index > 0) {
        newDigits[index - 1] = '';
        updateValue(newDigits);
        focusInput(index - 1);
      }
    } else if (e.key === 'ArrowLeft' && index > 0) {
      e.preventDefault();
      focusInput(index - 1);
    } else if (e.key === 'ArrowRight' && index < length - 1) {
      e.preventDefault();
      focusInput(index + 1);
    }
  }, [disabled, digits, length, focusInput, updateValue]);

  const handlePaste = useCallback((e) => {
    if (disabled) return;
    e.preventDefault();
    const pasted = e.clipboardData.getData('text').replace(/\D/g, '').slice(0, length);
    if (!pasted) return;

    const newDigits = Array(length).fill('');
    for (let i = 0; i < pasted.length; i++) {
      newDigits[i] = pasted[i];
    }
    updateValue(newDigits);
    focusInput(Math.min(pasted.length, length - 1));
  }, [disabled, length, focusInput, updateValue]);

  return (
    <motion.div
      className={cn('flex w-full items-center justify-center gap-1.5', className)}
      animate={hasError ? { x: [0, -8, 8, -6, 6, -3, 3, 0] } : { x: 0 }}
      transition={hasError ? { duration: 0.4, ease: 'easeInOut' } : { duration: 0.15 }}
    >
      {Array.from({ length }).map((_, i) => {
        const isFocused = focusedIndex === i;
        const hasDigit = !!digits[i];

        return (
          <motion.div
            key={i}
            className="relative flex-1 min-w-0 max-w-[46px]"
            animate={{
              scale: isFocused ? 1.06 : 1,
            }}
            transition={{ type: 'spring', stiffness: 500, damping: 30 }}
          >
            <input
              ref={(el) => { inputRefs.current[i] = el; }}
              type="text"
              inputMode="numeric"
              pattern="\d*"
              value={digits[i]}
              onChange={(e) => handleChange(e, i)}
              onKeyDown={(e) => handleKeyDown(e, i)}
              onPaste={handlePaste}
              onFocus={() => setFocusedIndex(i)}
              onBlur={() => setFocusedIndex(-1)}
              disabled={disabled}
              autoComplete="one-time-code"
              aria-label={`Digit ${i + 1} of ${length}`}
              className={cn(
                'w-full h-12 p-0 text-center text-xl font-bold leading-none rounded-xl',
                'border-2 border-solid bg-white outline-none transition-all duration-200',
                'text-[#1e2824] placeholder:text-gray-300',
                'disabled:opacity-50 disabled:cursor-not-allowed',
                isFocused
                  ? 'border-[#1e5038]'
                  : hasError
                    ? 'border-red-400'
                    : hasDigit
                      ? 'border-[#708c80]/70'
                      : 'border-gray-300 hover:border-gray-400',
              )}
              style={{ caretColor: hasDigit ? '#1e5038' : 'transparent' }}
            />
            {/* Caret blink when focused and empty */}
            {isFocused && !hasDigit && (
              <motion.div
                className="pointer-events-none absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[2px] h-6 bg-[#1e5038] rounded-full"
                animate={{ opacity: [1, 1, 0, 0] }}
                transition={{ duration: 1, repeat: Infinity, ease: 'linear', times: [0, 0.49, 0.5, 0.99] }}
              />
            )}
          </motion.div>
        );
      })}
    </motion.div>
  );
}

export default TwentyFirstOtpBox;
