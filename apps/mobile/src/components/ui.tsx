import { type ReactNode } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  type StyleProp,
  type TextInputProps,
  type TextStyle,
  type ViewStyle,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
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
  const content = padded ? <View style={{ padding: SPACING.md, gap: SPACING.md }}>{children}</View> : children;
  return (
    <SafeAreaView style={[styles.screen, { backgroundColor: colors.background }]} edges={['top']}>
      {scroll ? (
        <ScrollView
          contentContainerStyle={{ paddingBottom: SPACING.xl }}
          keyboardShouldPersistTaps="handled"
          refreshControl={refreshControl}
        >
          {content}
        </ScrollView>
      ) : (
        <View style={styles.flex}>{content}</View>
      )}
    </SafeAreaView>
  );
}

export function Row({ children, style, gap = SPACING.sm }: { children: ReactNode; style?: StyleProp<ViewStyle>; gap?: number }) {
  return <View style={[{ flexDirection: 'row', alignItems: 'center', gap }, style]}>{children}</View>;
}

export function Card({ children, style, onPress }: { children: ReactNode; style?: StyleProp<ViewStyle>; onPress?: () => void }) {
  const { colors } = useTheme();
  const base = [styles.card, { backgroundColor: colors.surface, borderColor: colors.border }, style];
  if (!onPress) return <View style={base}>{children}</View>;
  return (
    <Pressable onPress={onPress} style={({ pressed }) => [...base, pressed && { opacity: 0.85 }]}>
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
  const sizes: Record<Variant, { fontSize: number; fontFamily: string; lineHeight: number }> = {
    display: { fontSize: 40, fontFamily: FONTS.display, lineHeight: 46 },
    h1: { fontSize: 30, fontFamily: FONTS.display, lineHeight: 36 },
    h2: { fontSize: 22, fontFamily: FONTS.semibold, lineHeight: 28 },
    title: { fontSize: 17, fontFamily: FONTS.semibold, lineHeight: 23 },
    body: { fontSize: 15, fontFamily: FONTS.body, lineHeight: 22 },
    label: { fontSize: 13, fontFamily: FONTS.semibold, lineHeight: 18 },
    caption: { fontSize: 12, fontFamily: FONTS.body, lineHeight: 17 },
  };
  const v = sizes[variant];
  return (
    <Text
      numberOfLines={numberOfLines}
      style={[
        { fontSize: v.fontSize, fontFamily: v.fontFamily, lineHeight: v.lineHeight, color: color ?? colors.text },
        style,
      ]}
    >
      {children}
    </Text>
  );
}

export function SectionTitle({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <Row style={{ justifyContent: 'space-between', marginTop: SPACING.sm }}>
      <Txt variant="h2">{children}</Txt>
      {action}
    </Row>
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
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger';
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
    ghost: { bg: 'transparent', fg: colors.text, border: 'transparent' },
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
        compact && { paddingVertical: 10, paddingHorizontal: 14 },
        { backgroundColor: palette.bg, borderColor: palette.border, opacity: isDisabled ? 0.5 : pressed ? 0.85 : 1 },
        style,
      ]}
    >
      {loading ? <ActivityIndicator color={palette.fg} size="small" /> : icon}
      <Text style={{ color: palette.fg, fontFamily: FONTS.semibold, fontSize: compact ? 14 : 15 }}>{label}</Text>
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
          backgroundColor: selected ? colors.accent : colors.surface,
          borderColor: selected ? colors.accent : colors.border,
          opacity: pressed ? 0.8 : 1,
        },
      ]}
    >
      {color ? <View style={{ width: 12, height: 12, borderRadius: 6, backgroundColor: color, borderWidth: 1, borderColor: colors.border }} /> : null}
      <Text style={{ color: selected ? colors.onAccent : colors.text, fontFamily: FONTS.medium, fontSize: 13 }}>{label}</Text>
    </Pressable>
  );
}

// ------------------------------------------------------------------ formulaires
export function Input({
  label,
  error,
  helper,
  style,
  ...props
}: TextInputProps & { label?: string; error?: string | null; helper?: string; style?: StyleProp<ViewStyle> }) {
  const { colors } = useTheme();
  return (
    <View style={[{ gap: 6 }, style]}>
      {label ? <Txt variant="label">{label}</Txt> : null}
      <TextInput
        placeholderTextColor={colors.textMuted}
        accessibilityLabel={props.accessibilityLabel ?? label}
        {...props}
        style={[
          styles.input,
          { backgroundColor: colors.surface, borderColor: error ? colors.danger : colors.border, color: colors.text },
          props.multiline && { minHeight: 96, textAlignVertical: 'top' },
        ]}
      />
      {error ? <Txt variant="caption" color={colors.danger}>{error}</Txt> : helper ? <Txt variant="caption" color={colors.textMuted}>{helper}</Txt> : null}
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
  return (
    <Card style={{ alignItems: 'center', paddingVertical: SPACING.xl, gap: SPACING.sm }}>
      {icon}
      <Txt variant="title" style={{ textAlign: 'center' }}>{title}</Txt>
      <Txt variant="body" color={undefined} style={{ textAlign: 'center' }}>{message}</Txt>
      {actionLabel && onAction ? <Button label={actionLabel} onPress={onAction} variant="secondary" compact /> : null}
    </Card>
  );
}

export function Banner({ tone, title, message, action }: { tone: 'info' | 'warning' | 'error' | 'success'; title: string; message?: string; action?: ReactNode }) {
  const { colors } = useTheme();
  const toneColor = { info: colors.accent, warning: colors.warning, error: colors.danger, success: colors.success }[tone];
  return (
    <View style={[styles.banner, { backgroundColor: `${toneColor}18`, borderColor: `${toneColor}55` }]}>
      <View style={{ gap: 4, flex: 1 }}>
        <Txt variant="label" color={toneColor}>{title}</Txt>
        {message ? <Txt variant="caption">{message}</Txt> : null}
      </View>
      {action}
    </View>
  );
}

export function Divider() {
  const { colors } = useTheme();
  return <View style={{ height: 1, backgroundColor: colors.border }} />;
}

/** Lien textuel (action secondaire). */
export function LinkButton({ label, onPress, color }: { label: string; onPress: () => void; color?: string }) {
  const { colors } = useTheme();
  return (
    <Pressable accessibilityRole="button" onPress={onPress} style={({ pressed }) => [{ opacity: pressed ? 0.6 : 1 }]}>
      <Text style={{ color: color ?? colors.accent, fontFamily: FONTS.semibold, fontSize: 13 }}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  flex: { flex: 1 },
  center: { alignItems: 'center', justifyContent: 'center', padding: SPACING.lg, gap: SPACING.sm },
  card: { borderWidth: 1, borderRadius: RADIUS.md, padding: SPACING.md, gap: SPACING.sm },
  button: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    borderWidth: 1,
    borderRadius: RADIUS.pill,
    paddingVertical: 14,
    paddingHorizontal: 20,
  },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderWidth: 1,
    borderRadius: RADIUS.pill,
    paddingVertical: 8,
    paddingHorizontal: 14,
  },
  input: { borderWidth: 1, borderRadius: RADIUS.sm, paddingVertical: 12, paddingHorizontal: 14, fontSize: 15, fontFamily: FONTS.body },
  banner: { flexDirection: 'row', alignItems: 'center', gap: SPACING.sm, borderWidth: 1, borderRadius: RADIUS.sm, padding: SPACING.sm },
});
