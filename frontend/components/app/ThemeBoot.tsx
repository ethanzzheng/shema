'use client';

/**
 * Keeps the remembered light or dark choice applied for as long as the listen
 * routes are mounted, and hands the page back to the device's setting when
 * they leave. The inline script in app/listen/layout.tsx did the first paint;
 * this covers what comes after hydration, on every listen route, with or
 * without a listener on it.
 */

import { useEffect } from 'react';
import { applyTheme, clearTheme, readTheme } from '@/lib/theme';

export default function ThemeBoot() {
  useEffect(() => {
    applyTheme(readTheme());
    return clearTheme;
  }, []);
  return null;
}
