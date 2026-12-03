import React, { createContext, useContext, useState, useEffect, useCallback, useMemo } from 'react';
import { apiFetch, getAuthUrl, getDashUrl } from '../api/client';
import { isAppleTouchDevice } from '../utils/appleCompat';

export const AuthContext = createContext(null);

export const AuthProvider = ({ children }) => {
  const [user, setUser]       = useState(null);
  const [loading, setLoading] = useState(true);
  const API_URL               = useMemo(() => getAuthUrl(), []);
  const DASH_URL              = useMemo(() => getDashUrl(), []);

  // Restore session on mount — hydrate from cookie-authenticated /me
  useEffect(() => {
    let isMounted = true;

    const hydrate = async () => {
      const savedUser = typeof window !== 'undefined' ? localStorage.getItem('dentzy_user') : null;
      const onDashPath = typeof window !== 'undefined' && window.location.pathname.startsWith('/dashboard');

      const isSafariWebKit =
        (typeof navigator !== 'undefined' &&
          /Safari/.test(navigator.userAgent) &&
          !/Chrome|Chromium|CriOS|FxiOS|EdgiOS|Edg|Android/.test(navigator.userAgent)) ||
        isAppleTouchDevice();

      // Fast path: fresh visitor with no stored session — skip the network call entirely on non-Safari browsers
      // unless already navigating directly to /dashboard.
      if (!savedUser && !isSafariWebKit && !onDashPath) {
        if (isMounted) setLoading(false);
        return;
      }

      // ponytail: Never commit localStorage user state before /me verifies the HttpOnly session (blocks F12 UI spoofing)
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 8000);

      try {
        const res = await fetch(`${getAuthUrl()}/me`, {
          signal: controller.signal,
          headers: { 'Content-Type': 'application/json' },
          credentials: 'include',
        });

        clearTimeout(timeoutId);

        if (res.ok) {
          const data = await res.json();
          if (data.user && isMounted) {
            const fresh = {
              id:         data.user._id || data.user.id,
              name:       data.user.name,
              email:      data.user.email,
              dob:        data.user.dob        || null,
              phone:      data.user.phone      || '',
              clinicName: data.user.clinicName || '',
              address:    data.user.address    || '',
              createdAt:  data.user.createdAt,
            };
            localStorage.setItem('dentzy_user', JSON.stringify(fresh));
            setUser(fresh);
          }
        } else if (res.status === 503) {
          try {
            const data = await res.json();
            if (data?.code === 'MAINTENANCE_MODE' || data?.maintenance) {
              if (typeof window !== 'undefined') {
                window.dispatchEvent(new CustomEvent('dentzy:maintenance', { detail: data }));
              }
            }
          } catch {}
          if (isMounted) setUser(null);
        } else {
          if (typeof window !== 'undefined') {
            localStorage.removeItem('dentzy_user');
          }
          if (isMounted) setUser(null);
        }
      } catch {
        clearTimeout(timeoutId);
        // ponytail: Fail closed when /me cannot be reached so DevTools offline/blocking cannot bypass login
        if (isMounted) setUser(null);
      } finally {
        if (isMounted) setLoading(false);
      }
    };

    hydrate();
    return () => { isMounted = false; };
  }, []);

  // Authenticated fetch for /api/dashboard/* routes
  const authFetch = useCallback(async (url, options = {}) => {
    try {
      const res = await fetch(url, {
        ...options,
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          ...(options.headers || {}),
        },
      });

      if (res.status === 401 || res.status === 403) {
        if (typeof window !== 'undefined') {
          localStorage.removeItem('dentzy_user');
        }
        // Don't call setUser here — it causes an infinite re-render loop.
        // Let the dashboard page's own useEffect handle the redirect.
      }

      return res;
    } catch (err) {
      return { ok: false, status: 0, json: async () => ({ message: 'Network error' }) };
    }
  }, []);

  // Register Step 1: Send email verification OTP
  const sendRegisterOtp = useCallback(async (name, email, password, recaptchaToken) => {
    const data = await apiFetch(`${getAuthUrl()}/register/send-otp`, {
      method: 'POST',
      body: JSON.stringify({ name, email, password, recaptchaToken }),
    });
    return data; // { success, otpToken, expiresIn }
  }, []);

  // Resend registration OTP (no captcha needed)
  const resendRegisterOtp = useCallback(async (email, otpToken) => {
    const data = await apiFetch(`${getAuthUrl()}/register/resend-otp`, {
      method: 'POST',
      body: JSON.stringify({ email, otpToken }),
    });
    return data; // { success, otpToken, expiresIn }
  }, []);

  // Register Step 2: Verify OTP and create account
  const register = useCallback(async (name, email, password, otp, otpToken) => {
    const data = await apiFetch(`${getAuthUrl()}/register/verify-otp`, {
      method: 'POST',
      body: JSON.stringify({ name, email, password, otp, otpToken }),
    });
    if (data.pending) {
      return { pending: true, message: data.message, user: data.user };
    }
    if (data.user) {
      localStorage.setItem('dentzy_user', JSON.stringify(data.user));
      setUser(data.user);
    }
    return data.user;
  }, []);

  // Login function
  const login = useCallback(async (email, password, rememberMe = false) => {
    const data = await apiFetch(`${getAuthUrl()}/login`, {
      method: 'POST',
      body: JSON.stringify({ email, password, rememberMe }),
    });
    if (data.user) {
      localStorage.setItem('dentzy_user', JSON.stringify(data.user));
      setUser(data.user);
    }
    return data.user;
  }, []);

  // Google OAuth Login / Auto-Registration
  const googleLogin = useCallback(async (credential, mode = 'login') => {
    const data = await apiFetch(`${getAuthUrl()}/google`, {
      method: 'POST',
      body: JSON.stringify({ credential, mode }),
    });
    if (data.user) {
      localStorage.setItem('dentzy_user', JSON.stringify(data.user));
      setUser(data.user);
    }
    return data;
  }, []);

  // Logout
  const logout = useCallback(async () => {
    try {
      await apiFetch(`${getAuthUrl()}/logout`, { method: 'POST' });
    } catch { /* ignore */ }
    if (typeof window !== 'undefined') {
      localStorage.removeItem('dentzy_user');
      localStorage.removeItem('dentzy_offline_queue');
    }
    setUser(null);
  }, []);

  // Update the local user state and persist to localStorage.
  const updateUserState = useCallback((updatedUser) => {
    setUser(prev => {
      const merged = { ...prev, ...updatedUser };
      if (typeof window !== 'undefined') {
        localStorage.setItem('dentzy_user', JSON.stringify(merged));
      }
      return merged;
    });
  }, []);

  const value = useMemo(() => ({
    user,
    loading,
    login,
    googleLogin,
    sendRegisterOtp,
    resendRegisterOtp,
    register,
    logout,
    authFetch,
    updateUserState,
    API_URL,
    DASH_URL,
  }), [user, loading, login, googleLogin, sendRegisterOtp, resendRegisterOtp, register, logout, authFetch, updateUserState, API_URL, DASH_URL]);

  return (
    <AuthContext.Provider value={value}>
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
};
