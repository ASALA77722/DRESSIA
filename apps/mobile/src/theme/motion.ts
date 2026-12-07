import { useEffect, useState } from 'react';
import { AccessibilityInfo, Platform } from 'react-native';

/**
 * Respecte le réglage système « Réduire les animations » sur iOS, Android et Web.
 * Retourne toujours `true` en environnement de test pour un rendu déterministe et instantané.
 */
export function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(process.env.NODE_ENV === 'test');

  useEffect(() => {
    if (process.env.NODE_ENV === 'test') return;

    if (Platform.OS === 'web' && typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
      const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
      setReduced(mq.matches);
      const onChange = (event: MediaQueryListEvent) => setReduced(event.matches);
      mq.addEventListener?.('change', onChange);
      return () => mq.removeEventListener?.('change', onChange);
    }

    let mounted = true;
    AccessibilityInfo.isReduceMotionEnabled()
      .then((enabled) => {
        if (mounted) setReduced(enabled);
      })
      .catch(() => undefined);

    const sub = AccessibilityInfo.addEventListener?.('reduceMotionChanged', (enabled) => {
      setReduced(enabled);
    });
    return () => {
      mounted = false;
      sub?.remove?.();
    };
  }, []);

  return reduced;
}
