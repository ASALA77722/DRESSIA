import { AlertTriangle, CheckCircle2, Info, ShieldAlert, Sparkles } from 'lucide-react-native';
import { useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import {
  ActivityIndicator,
  Animated,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
  type StyleProp,
  type TextInputProps,
  type TextStyle,
  type ViewStyle,
} from 'react-native';
import { SafeAreaInsetsContext, SafeAreaView } from 'react-native-safe-area-context';
import { useReducedMotion } from '../theme/motion';
import { useTheme } from '../theme/ThemeProvider';
import { FONTS, RADIUS, SPACING } from '../theme/tokens';

// ------------------------------------------------------------------ mise en page
export function Screen({
  children,
  scroll = true,
  padded = true,
  refreshControl,
}: {
  children: ReactNode;
  scroll?: boolean;
  padded?: boolean;
  refreshControl?: React.ReactElement;
}) {
  const { colors } = useTheme();
  const reducedMotion = useReducedMotion();
  const { width } = useWindowDimensions();
  const insets = useContext(SafeAreaInsetsContext) ?? { top: 0, bottom: 0, left: 0, right: 0 };
  const fade = useRef(new Animated.Value(reducedMotion ? 1 : 0)).current;
  const shift = useRef(new Animated.Value(reducedMotion ? 0 : 6)).current;

  useEffect(() => {
    if (reducedMotion) {
      fade.setValue(1);
      shift.setValue(0);
      return;
    }
    Animated.parallel([
      Animated.timing(fade, { toValue: 1, duration: 190, useNativeDriver: true }),
      Animated.timing(shift, { toValue: 0, duration: 190, useNativeDriver: true }),
    ]).start();
  }, [fade, shift, reducedMotion]);

  const horizontalPadding = width < 360 ? 14 : width >= 768 ? 24 : 18;
  const inner = padded ? <View style={[styles.screenInner, { paddingHorizontal: horizontalPadding }]}>{children}</View> : children;
  const animated = (
    <Animated.View style={[!scroll && styles.flex, { opacity: fade, transform: [{ translateY: shift }] }]}>
      {inner}
    </Animated.View>
  );

  return (
    <SafeAreaView style={[styles.screen, { backgroundColor: colors.background }]} edges={['top']}>
      {scroll ? (
        <ScrollView
          contentContainerStyle={{ paddingBottom: SPACING.xl + Math.max(insets.bottom, 14) }}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
          refreshControl={refreshControl}
        >
          {animated}
        </ScrollView>
      ) : (
        <View style={styles.flex}>{animated}</View>
      )}
    </SafeAreaView>
  );
}

export function FadeInBlock({ children, delay = 0, style }: { children: ReactNode; delay?: number; style?: StyleProp<ViewStyle> }) {
  const reducedMotion = useReducedMotion();
  const opacity = useRef(new Animated.Value(reducedMotion ? 1 : 0)).current;
  const translateY = useRef(new Animated.Value(reducedMotion ? 0 : 6)).current;

  useEffect(() => {
    if (reducedMotion) {
      opacity.setValue(1);
      translateY.setValue(0);
      return;
    }
    Animated.parallel([
      Animated.timing(opacity, { toValue: 1, duration: 220, delay, useNativeDriver: true }),
      Animated.timing(translateY, { toValue: 0, duration: 220, delay, useNativeDriver: true }),
    ]).start();
  }, [opacity, translateY, delay, reducedMotion]);

  return <Animated.View style={[{ opacity, transform: [{ translateY }] }, style]}>{children}</Animated.View>;
}

export function Row({ children, style, gap = SPACING.sm }: { children: ReactNode; style?: StyleProp<ViewStyle>; gap?: number }) {
  return <View style={[{ flexDirection: 'row', alignItems: 'center', gap }, style]}>{children}</View>;
}

export function Card({
  children,
  style,
  onPress,
  variant = 'default',
}: {
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
  onPress?: () => void;
  variant?: 'default' | 'elevated' | 'accent';
}) {
  const { colors, isDark } = useTheme();
  const surfaceStyle: ViewStyle =
    variant === 'accent'
      ? { backgroundColor: colors.surface, borderColor: colors.accentBorder }
      : variant === 'elevated'
        ? { backgroundColor: colors.surfaceElevated, borderColor: colors.border }
        : { backgroundColor: colors.surface, borderColor: colors.border };

  const webDepth =
    Platform.OS === 'web'
      ? ({
          boxShadow:
            variant === 'accent'
              ? `0 12px 32px rgba(0,0,0,${isDark ? '0.45' : '0.08'}), inset 0 1px 0 ${colors.accentSoft}`
              : `0 8px 24px rgba(0,0,0,${isDark ? '0.32' : '0.05'})`,
        } as unknown as ViewStyle)
      : undefined;

  const base = [styles.card, surfaceStyle, webDepth, style];
  if (!onPress) return <View style={base}>{children}</View>;
  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [...base, pressed && { opacity: 0.9, transform: [{ scale: 0.985 }] }]}
    >
      {children}
    </Pressable>
  );
}

// ------------------------------------------------------------------ typographie
type Variant = 'display' | 'h1' | 'h2' | 'title' | 'body' | 'label' | 'caption';

export function Txt({
  children,
  variant = 'body',
  color,
  style,
  numberOfLines,
}: {
  children: ReactNode;
  variant?: Variant;
  color?: string;
  style?: StyleProp<TextStyle>;
  numberOfLines?: number;
}) {
  const { colors } = useTheme();
  const { width } = useWindowDimensions();
  const compactWidth = width < 360;
  const sizes: Record<Variant, TextStyle> = {
    display: {
      fontSize: compactWidth ? 30 : 35,
      fontFamily: FONTS.display,
      lineHeight: compactWidth ? 35 : 40,
      letterSpacing: -0.4,
    },
    h1: {
      fontSize: compactWidth ? 24 : 28,
      fontFamily: FONTS.display,
      lineHeight: compactWidth ? 29 : 33,
      letterSpacing: -0.2,
    },
    h2: { fontSize: 20, fontFamily: FONTS.semibold, lineHeight: 26, letterSpacing: -0.2 },
    title: { fontSize: 16, fontFamily: FONTS.semibold, lineHeight: 22 },
    body: { fontSize: 15, fontFamily: FONTS.body, lineHeight: 22 },
    label: { fontSize: 13, fontFamily: FONTS.semibold, lineHeight: 18, letterSpacing: 0.1 },
    caption: { fontSize: 12, fontFamily: FONTS.medium, lineHeight: 17 },
  };
  const v = sizes[variant];
  return (
    <Text numberOfLines={numberOfLines} style={[v, { color: color ?? colors.text }, style]}>
      {children}
    </Text>
  );
}

export function Eyebrow({ children, color }: { children: string; color?: string }) {
  const { colors } = useTheme();
  return (
    <Text
      style={{
        fontSize: 11,
        fontFamily: FONTS.semibold,
        letterSpacing: 1.9,
        textTransform: 'uppercase',
        color: color ?? colors.accent,
      }}
    >
      {children}
    </Text>
  );
}

export function PageHeader({
  eyebrow,
  title,
  subtitle,
  right,
}: {
  eyebrow?: string;
  title: string;
  subtitle?: string;
  right?: ReactNode;
}) {
  const { colors } = useTheme();
  return (
    <Row style={{ justifyContent: 'space-between', alignItems: 'flex-end', flexWrap: 'wrap' }} gap={SPACING.sm}>
      <View style={{ flexGrow: 1, flexShrink: 1, minWidth: 200, gap: 4 }}>
        {eyebrow ? <Eyebrow>{eyebrow}</Eyebrow> : null}
        <Txt variant="display">{title}</Txt>
        {subtitle ? <Txt variant="body" color={colors.textMuted}>{subtitle}</Txt> : null}
      </View>
      {right ? <View style={{ flexShrink: 0 }}>{right}</View> : null}
    </Row>
  );
}

export function SectionTitle({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <Row style={{ justifyContent: 'space-between', marginTop: SPACING.xs }}>
      <Txt variant="h2">{children}</Txt>
      {action}
    </Row>
  );
}

export function Badge({ label, tone = 'neutral' }: { label: string; tone?: 'neutral' | 'accent' | 'success' | 'warning' | 'danger' }) {
  const { colors } = useTheme();
  const map = {
    neutral: { bg: colors.surfaceAlt, border: colors.border, fg: colors.textMuted },
    accent: { bg: colors.accentSoft, border: colors.accentBorder, fg: colors.accent },
    success: { bg: `${colors.success}1C`, border: `${colors.success}44`, fg: colors.success },
    warning: { bg: `${colors.warning}1C`, border: `${colors.warning}44`, fg: colors.warning },
    danger: { bg: `${colors.danger}1C`, border: `${colors.danger}44`, fg: colors.danger },
  }[tone];
  return (
    <View style={[styles.badge, { backgroundColor: map.bg, borderColor: map.border }]}>
      <Text style={{ color: map.fg, fontFamily: FONTS.semibold, fontSize: 11.5, letterSpacing: 0.2 }}>{label}</Text>
    </View>
  );
}

export function StatTile({ label, value, hint }: { label: string; value: string | number; hint?: string }) {
  const { colors } = useTheme();
  return (
    <View style={[styles.statTile, { backgroundColor: colors.surfaceAlt, borderColor: colors.borderSubtle }]}>
      <Txt variant="caption" color={colors.textMuted}>{label}</Txt>
      <Text style={{ color: colors.text, fontFamily: FONTS.bold, fontSize: 20, fontVariant: ['tabular-nums'] }}>{value}</Text>
      {hint ? <Txt variant="caption" color={colors.textSubtle}>{hint}</Txt> : null}
    </View>
  );
}

export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
}: {
  options: Array<{ value: T; label: string }>;
  value: T;
  onChange: (value: T) => void;
}) {
  const { colors } = useTheme();
  return (
    <View style={[styles.segmentBar, { backgroundColor: colors.surface, borderColor: colors.border }]}>
      {options.map((opt) => {
        const active = opt.value === value;
        return (
          <Pressable
            key={opt.value}
            accessibilityRole="button"
            accessibilityState={{ selected: active }}
            onPress={() => onChange(opt.value)}
            style={({ pressed }) => [
              styles.segmentItem,
              active && { backgroundColor: colors.accentSoft, borderColor: colors.accentBorder, borderWidth: 1 },
              pressed && { opacity: 0.85 },
            ]}
          >
            <Text
              numberOfLines={1}
              style={{
                color: active ? colors.accent : colors.textMuted,
                fontFamily: active ? FONTS.semibold : FONTS.medium,
                fontSize: 13.5,
              }}
            >
              {opt.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

// ------------------------------------------------------------------ actions
export function Button({
  label,
  onPress,
  variant = 'primary',
  loading = false,
  disabled = false,
  icon,
  style,
  compact = false,
}: {
  label: string;
  onPress: () => void;
  variant?: 'primary' | 'secondary' | 'outline' | 'ghost' | 'danger';
  loading?: boolean;
  disabled?: boolean;
  icon?: ReactNode;
  style?: StyleProp<ViewStyle>;
  compact?: boolean;
}) {
  const { colors } = useTheme();
  const palette = {
    primary: { bg: colors.accent, fg: colors.onAccent, border: colors.accent },
    secondary: { bg: colors.surfaceAlt, fg: colors.text, border: colors.border },
    outline: { bg: 'transparent', fg: colors.text, border: colors.border },
    ghost: { bg: 'transparent', fg: colors.textMuted, border: 'transparent' },
    danger: { bg: colors.danger, fg: '#FFFFFF', border: colors.danger },
  }[variant];
  const isDisabled = disabled || loading;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: isDisabled, busy: loading }}
      onPress={onPress}
      disabled={isDisabled}
      style={({ pressed }) => [
        styles.button,
        compact ? styles.buttonCompact : styles.buttonRegular,
        {
          backgroundColor: palette.bg,
          borderColor: palette.border,
          opacity: isDisabled ? 0.45 : pressed ? 0.88 : 1,
          transform: [{ scale: pressed && !isDisabled ? 0.985 : 1 }],
        },
        style,
      ]}
    >
      {loading ? <ActivityIndicator color={palette.fg} size="small" /> : icon}
      <Text
        style={{
          color: palette.fg,
          fontFamily: FONTS.semibold,
          fontSize: compact ? 13.5 : 15,
          letterSpacing: 0.2,
          flexShrink: 1,
          textAlign: 'center',
        }}
      >
        {label}
      </Text>
    </Pressable>
  );
}

export function Chip({ label, selected, onPress, color }: { label: string; selected?: boolean; onPress?: () => void; color?: string }) {
  const { colors } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: !!selected }}
      onPress={onPress}
      disabled={!onPress}
      style={({ pressed }) => [
        styles.chip,
        {
          backgroundColor: selected ? colors.accentSoft : colors.surface,
          borderColor: selected ? colors.accent : colors.border,
          opacity: pressed ? 0.82 : 1,
        },
      ]}
    >
      {color ? (
        <View
          style={{
            width: 11,
            height: 11,
            borderRadius: 6,
            backgroundColor: color,
            borderWidth: 1,
            borderColor: selected ? colors.accent : colors.border,
          }}
        />
      ) : null}
      <Text style={{ color: selected ? colors.accent : colors.text, fontFamily: selected ? FONTS.semibold : FONTS.medium, fontSize: 13 }}>
        {label}
      </Text>
    </Pressable>
  );
}

// ------------------------------------------------------------------ formulaires
export function Input({
  label,
  error,
  helper,
  leftIcon,
  style,
  onFocus,
  onBlur,
  ...props
}: TextInputProps & { label?: string; error?: string | null; helper?: string; leftIcon?: ReactNode; style?: StyleProp<ViewStyle> }) {
  const { colors } = useTheme();
  const [focused, setFocused] = useState(false);
  return (
    <View style={[{ gap: 6 }, style]}>
      {label ? <Txt variant="label" color={colors.textMuted}>{label}</Txt> : null}
      <View
        style={[
          styles.inputWrap,
          {
            backgroundColor: colors.surfaceAlt,
            borderColor: error ? colors.danger : focused ? colors.accent : colors.border,
          },
          props.multiline && { alignItems: 'flex-start', paddingVertical: 4 },
        ]}
      >
        {leftIcon ? <View style={{ marginLeft: 14 }}>{leftIcon}</View> : null}
        <TextInput
          placeholderTextColor={colors.textSubtle}
          accessibilityLabel={props.accessibilityLabel ?? label}
          onFocus={(e) => {
            setFocused(true);
            onFocus?.(e);
          }}
          onBlur={(e) => {
            setFocused(false);
            onBlur?.(e);
          }}
          {...props}
          style={[
            styles.input,
            { color: colors.text },
            leftIcon ? { paddingLeft: 10 } : null,
            props.multiline && { minHeight: 96, textAlignVertical: 'top' },
          ]}
        />
      </View>
      {error ? (
        <Txt variant="caption" color={colors.danger}>{error}</Txt>
      ) : helper ? (
        <Txt variant="caption" color={colors.textMuted}>{helper}</Txt>
      ) : null}
    </View>
  );
}

// ------------------------------------------------------------------ états
export function Loading({ label = 'Chargement…' }: { label?: string }) {
  const { colors } = useTheme();
  return (
    <View style={styles.center}>
      <ActivityIndicator color={colors.accent} />
      <Txt variant="caption" color={colors.textMuted}>{label}</Txt>
    </View>
  );
}

export function EmptyState({
  title,
  message,
  actionLabel,
  onAction,
  icon,
}: {
  title: string;
  message: string;
  actionLabel?: string;
  onAction?: () => void;
  icon?: ReactNode;
}) {
  const { colors } = useTheme();
  return (
    <Card style={{ alignItems: 'center', paddingVertical: SPACING.xl, paddingHorizontal: SPACING.lg, gap: SPACING.sm }}>
      <View style={[styles.emptyMedallion, { backgroundColor: colors.accentSoft, borderColor: colors.accentBorder }]}>
        {icon ?? <Sparkles size={24} color={colors.accent} />}
      </View>
      <Txt variant="h2" style={{ textAlign: 'center', marginTop: 4 }}>{title}</Txt>
      <Txt variant="body" color={colors.textMuted} style={{ textAlign: 'center', maxWidth: 340 }}>
        {message}
      </Txt>
      {actionLabel && onAction ? (
        <View style={{ marginTop: 6 }}>
          <Button label={actionLabel} onPress={onAction} variant="secondary" compact />
        </View>
      ) : null}
    </Card>
  );
}

export function Banner({ tone, title, message, action }: { tone: 'info' | 'warning' | 'error' | 'success'; title: string; message?: string; action?: ReactNode }) {
  const { colors } = useTheme();
  const toneColor = { info: colors.accent, warning: colors.warning, error: colors.danger, success: colors.success }[tone];
  const Icon = { info: Info, warning: AlertTriangle, error: ShieldAlert, success: CheckCircle2 }[tone];
  return (
    <View
      style={[
        styles.banner,
        {
          backgroundColor: `${toneColor}14`,
          borderColor: `${toneColor}3D`,
          borderLeftColor: toneColor,
        },
      ]}
    >
      <Icon size={18} color={toneColor} style={{ marginTop: 1 }} />
      <View style={{ gap: 3, flex: 1 }}>
        <Txt variant="label" color={toneColor}>{title}</Txt>
        {message ? <Txt variant="caption" color={colors.textMuted}>{message}</Txt> : null}
      </View>
      {action}
    </View>
  );
}

export function Divider() {
  const { colors } = useTheme();
  return <View style={{ height: StyleSheet.hairlineWidth, backgroundColor: colors.border }} />;
}

/** Lien textuel (action secondaire). */
export function LinkButton({ label, onPress, color }: { label: string; onPress: () => void; color?: string }) {
  const { colors } = useTheme();
  return (
    <Pressable accessibilityRole="button" onPress={onPress} style={({ pressed }) => [{ opacity: pressed ? 0.65 : 1 }]}>
      <Text style={{ color: color ?? colors.accent, fontFamily: FONTS.semibold, fontSize: 13 }}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  flex: { flex: 1 },
  screenInner: {
    paddingHorizontal: 18,
    paddingTop: 14,
    paddingBottom: 20,
    gap: 18,
    maxWidth: 760,
    width: '100%',
    alignSelf: 'center',
  },
  center: { alignItems: 'center', justifyContent: 'center', padding: SPACING.lg, gap: SPACING.sm },
  card: { borderWidth: 1, borderRadius: RADIUS.lg, padding: 18, gap: 12 },
  button: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    borderWidth: 1,
    borderRadius: RADIUS.pill,
  },
  buttonRegular: { minHeight: 48, paddingVertical: 13, paddingHorizontal: 22 },
  buttonCompact: { minHeight: 38, paddingVertical: 9, paddingHorizontal: 15 },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderWidth: 1,
    borderRadius: RADIUS.pill,
    paddingVertical: 8,
    paddingHorizontal: 14,
  },
  inputWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderRadius: RADIUS.sm,
    minHeight: 48,
  },
  input: {
    flex: 1,
    paddingVertical: 12,
    paddingHorizontal: 14,
    fontSize: 16,
    fontFamily: FONTS.body,
  },
  banner: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 12,
    borderWidth: 1,
    borderLeftWidth: 3,
    borderRadius: RADIUS.sm,
    padding: 14,
  },
  badge: {
    borderWidth: 1,
    borderRadius: RADIUS.pill,
    paddingVertical: 4,
    paddingHorizontal: 10,
    alignSelf: 'flex-start',
  },
  statTile: {
    flex: 1,
    minWidth: 128,
    borderWidth: 1,
    borderRadius: RADIUS.md,
    padding: 14,
    gap: 4,
  },
  segmentBar: {
    flexDirection: 'row',
    borderWidth: 1,
    borderRadius: RADIUS.pill,
    padding: 4,
    gap: 4,
  },
  segmentItem: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 38,
    paddingVertical: 8,
    paddingHorizontal: 8,
    borderRadius: RADIUS.pill,
  },
  emptyMedallion: {
    width: 56,
    height: 56,
    borderRadius: 28,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
