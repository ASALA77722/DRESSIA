import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Animated, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useReducedMotion } from '../theme/motion';
import { useTheme } from '../theme/ThemeProvider';
import { FONTS, RADIUS } from '../theme/tokens';

type Tone = 'info' | 'success' | 'error';

interface ToastValue {
  show: (message: string, tone?: Tone) => void;
}

const ToastContext = createContext<ToastValue | null>(null);

export function ToastProvider({ children }: { children: ReactNode }) {
  const { colors } = useTheme();
  const reducedMotion = useReducedMotion();
  const insets = useSafeAreaInsets();
  const [toast, setToast] = useState<{ message: string; tone: Tone; id: number } | null>(null);
  const opacity = useRef(new Animated.Value(0)).current;
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const show = useCallback((message: string, tone: Tone = 'info') => {
    setToast({ message, tone, id: Date.now() });
  }, []);

  useEffect(() => {
    if (!toast) return;
    if (reducedMotion) {
      opacity.setValue(1);
    } else {
      opacity.setValue(0);
      Animated.timing(opacity, { toValue: 1, duration: 160, useNativeDriver: true }).start();
    }
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      if (reducedMotion) {
        opacity.setValue(0);
        setToast(null);
      } else {
        Animated.timing(opacity, { toValue: 0, duration: 220, useNativeDriver: true }).start(() => setToast(null));
      }
    }, 3200);
    return () => {
      if (timer.current) clearTimeout(timer.current);
    };
  }, [toast, opacity, reducedMotion]);

  const value = useMemo(() => ({ show }), [show]);
  const toneColor = toast ? { info: colors.accent, success: colors.success, error: colors.danger }[toast.tone] : colors.accent;

  return (
    <ToastContext.Provider value={value}>
      {children}
      {toast ? (
        <View pointerEvents="none" style={[styles.wrapper, { bottom: Math.max(insets.bottom, 10) + 72 }]}>
          <Animated.View style={[styles.toast, { backgroundColor: colors.surfaceElevated, borderColor: colors.border, opacity }]}>
            <View style={[styles.dot, { backgroundColor: toneColor }]} />
            <Animated.Text style={{ color: colors.text, fontFamily: FONTS.medium, fontSize: 13.5, flexShrink: 1 }}>
              {toast.message}
            </Animated.Text>
          </Animated.View>
        </View>
      ) : null}
    </ToastContext.Provider>
  );
}

export function useToast(): ToastValue {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error('useToast doit être utilisé dans ToastProvider.');
  return ctx;
}

const styles = StyleSheet.create({
  wrapper: { position: 'absolute', left: 16, right: 16, alignItems: 'center' },
  toast: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    borderWidth: 1,
    borderRadius: RADIUS.pill,
    paddingVertical: 12,
    paddingHorizontal: 18,
    maxWidth: 520,
    shadowColor: '#000',
    shadowOpacity: 0.35,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 6 },
  },
  dot: { width: 8, height: 8, borderRadius: 4 },
});
