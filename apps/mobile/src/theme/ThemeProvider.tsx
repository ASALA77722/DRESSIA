import AsyncStorage from '@react-native-async-storage/async-storage';
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Platform, useColorScheme } from 'react-native';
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
  // Base sombre par défaut pour une immersion cohérente dès le premier affichage.
  const [mode, setModeState] = useState<ThemeMode>('dark');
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
      const normalized = ACCENTS.some((a) => a.slug === slug) ? slug : ACCENTS[0]!.slug;
      setAccentState(normalized);
      persist({ mode, accent: normalized });
    },
    [mode, persist]
  );

  const isDark = mode === 'dark' || (mode === 'system' && system === 'dark');
  const colors = useMemo(() => buildPalette(isDark ? 'dark' : 'light', accent), [isDark, accent]);

  useEffect(() => {
    if (Platform.OS === 'web' && typeof document !== 'undefined') {
      document.documentElement.style.backgroundColor = colors.background;
      document.documentElement.style.colorScheme = isDark ? 'dark' : 'light';
      document.body.style.backgroundColor = colors.background;
      const metaTheme = document.querySelector('meta[name="theme-color"]');
      if (metaTheme) metaTheme.setAttribute('content', colors.background);
      return;
    }
    if (Platform.OS !== 'web') {
      void import('expo-system-ui')
        .then((mod) => mod.setBackgroundColorAsync(colors.background))
        .catch(() => undefined);
    }
  }, [colors.background, isDark]);

  const value = useMemo(() => ({ mode, accent, isDark, colors, setMode, setAccent }), [mode, accent, isDark, colors, setMode, setAccent]);

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme(): ThemeContextValue {
  const ctx = useContext(ThemeContext);
  if (!ctx) throw new Error('useTheme doit être utilisé dans ThemeProvider.');
  return ctx;
}
