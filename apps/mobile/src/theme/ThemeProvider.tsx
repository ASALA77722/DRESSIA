import AsyncStorage from '@react-native-async-storage/async-storage';
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useColorScheme } from 'react-native';
import { ACCENTS, buildPalette, type Palette, type ThemeMode } from './tokens';

interface ThemeContextValue {
  mode: ThemeMode;
  accent: string;
  isDark: boolean;
  colors: Palette;
  setMode: (mode: ThemeMode) => void;
  setAccent: (slug: string) => void;
}

const STORAGE_KEY = 'ourlet.theme';

const ThemeContext = createContext<ThemeContextValue | null>(null);

export function ThemeProvider({ children }: { children: ReactNode }) {
  const system = useColorScheme();
  const [mode, setModeState] = useState<ThemeMode>('system');
  const [accent, setAccentState] = useState<string>(ACCENTS[0]!.slug);

  useEffect(() => {
    AsyncStorage.getItem(STORAGE_KEY)
      .then((raw) => {
        if (!raw) return;
        const parsed = JSON.parse(raw) as { mode?: ThemeMode; accent?: string };
        if (parsed.mode) setModeState(parsed.mode);
        if (parsed.accent && ACCENTS.some((a) => a.slug === parsed.accent)) setAccentState(parsed.accent);
      })
      .catch(() => undefined);
  }, []);

  const persist = useCallback((next: { mode: ThemeMode; accent: string }) => {
    AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(next)).catch(() => undefined);
  }, []);

  const setMode = useCallback(
    (next: ThemeMode) => {
      setModeState(next);
      persist({ mode: next, accent });
    },
    [accent, persist]
  );

  const setAccent = useCallback(
    (slug: string) => {
      setAccentState(slug);
      persist({ mode, accent: slug });
    },
    [mode, persist]
  );

  const isDark = mode === 'dark' || (mode === 'system' && system === 'dark');
  const colors = useMemo(() => buildPalette(isDark ? 'dark' : 'light', accent), [isDark, accent]);
  const value = useMemo(() => ({ mode, accent, isDark, colors, setMode, setAccent }), [mode, accent, isDark, colors, setMode, setAccent]);

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme(): ThemeContextValue {
  const ctx = useContext(ThemeContext);
  if (!ctx) throw new Error('useTheme doit être utilisé dans ThemeProvider.');
  return ctx;
}
