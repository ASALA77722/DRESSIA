import { Image } from 'expo-image';
import { Heart, Sparkles, WandSparkles } from 'lucide-react-native';
import { Platform, Pressable, StyleSheet, View, type ViewStyle } from 'react-native';
import { absoluteUrl } from '../api/config';
import type { Garment, Proposal } from '../api/types';
import { useReducedMotion } from '../theme/motion';
import { useTheme } from '../theme/ThemeProvider';
import { RADIUS } from '../theme/tokens';
import { Badge, Card, Row, Txt } from './ui';

export function RemoteImage({
  uri,
  style,
  fallback,
}: {
  uri: string | null | undefined;
  style?: object;
  fallback?: string;
}) {
  const { colors } = useTheme();
  const reducedMotion = useReducedMotion();
  const source = absoluteUrl(uri);
  if (!source) {
    return (
      <View style={[styles.placeholder, { backgroundColor: colors.surfaceAlt, borderColor: colors.borderSubtle, borderWidth: 1 }, style]}>
        <Txt variant="caption" color={colors.textMuted} style={{ textAlign: 'center' }}>{fallback ?? 'Aucune image'}</Txt>
      </View>
    );
  }
  return (
    <Image
      source={{ uri: source }}
      style={[styles.image, { backgroundColor: colors.surfaceAlt }, style]}
      contentFit="cover"
      transition={reducedMotion ? 0 : 180}
    />
  );
}

export function GarmentCard({
  garment,
  onPress,
  onToggleFavorite,
  width,
  categoryLabel,
}: {
  garment: Garment;
  onPress?: () => void;
  onToggleFavorite?: () => void;
  width?: number;
  categoryLabel?: string;
}) {
  const { colors, isDark } = useTheme();
  const webShadow =
    Platform.OS === 'web'
      ? ({ boxShadow: `0 6px 20px rgba(0,0,0,${isDark ? '0.28' : '0.05'})` } as unknown as ViewStyle)
      : undefined;
  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [
        styles.garmentCard,
        {
          width,
          backgroundColor: colors.surface,
          borderColor: colors.border,
          opacity: pressed ? 0.9 : 1,
          transform: [{ scale: pressed ? 0.985 : 1 }],
        },
        webShadow,
      ]}
    >
      <View style={styles.imageFrame}>
        <RemoteImage uri={garment.signedUrl} style={styles.cardImage} fallback={garment.name} />
        {onToggleFavorite ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={garment.isFavorite ? 'Retirer des favoris' : 'Ajouter aux favoris'}
            onPress={onToggleFavorite}
            style={({ pressed }) => [
              styles.favorite,
              {
                backgroundColor: 'rgba(10, 10, 13, 0.72)',
                borderColor: garment.isFavorite ? colors.accent : 'rgba(255, 255, 255, 0.16)',
                opacity: pressed ? 0.8 : 1,
              },
            ]}
          >
            <Heart
              size={15}
              color={garment.isFavorite ? colors.accent : '#F6F4F0'}
              fill={garment.isFavorite ? colors.accent : 'transparent'}
            />
          </Pressable>
        ) : null}
      </View>
      <View style={styles.garmentMeta}>
        <Txt variant="label" numberOfLines={1}>{garment.name}</Txt>
        <Row gap={6}>
          {garment.colorHex ? (
            <View
              style={{
                width: 9,
                height: 9,
                borderRadius: 5,
                backgroundColor: garment.colorHex,
                borderWidth: 1,
                borderColor: colors.border,
              }}
            />
          ) : null}
          <Txt variant="caption" color={colors.textMuted} numberOfLines={1} style={{ flex: 1 }}>
            {[garment.brand, garment.size].filter(Boolean).join(' · ') || categoryLabel || garment.category}
          </Txt>
        </Row>
      </View>
    </Pressable>
  );
}

export function ProposalCard({
  proposal,
  onSave,
  saving,
  onTryOn,
}: {
  proposal: Proposal;
  onSave?: () => void;
  saving?: boolean;
  onTryOn?: () => void;
}) {
  const { colors } = useTheme();
  return (
    <Card style={{ gap: 12 }}>
      <Row style={{ justifyContent: 'space-between', alignItems: 'flex-start' }}>
        <View style={{ flex: 1, gap: 2 }}>
          <Txt variant="title">{proposal.title}</Txt>
        </View>
        <Badge label={`${(proposal.garments ?? []).length} pièces`} tone="accent" />
      </Row>
      <Row gap={10} style={{ flexWrap: 'wrap' }}>
        {(proposal.garments ?? []).map((g) => (
          <View key={g.id} style={{ alignItems: 'center', width: 74, gap: 5 }}>
            <RemoteImage uri={g.signedUrl} style={styles.thumb} fallback={g.name} />
            <Txt variant="caption" color={colors.textMuted} numberOfLines={1}>{g.name}</Txt>
          </View>
        ))}
      </Row>
      <Txt variant="body" color={colors.textMuted}>{proposal.explanation}</Txt>
      {onSave || onTryOn ? (
        <Row gap={8} style={{ flexWrap: 'wrap' }}>
          {onTryOn && proposal.garmentIds.length > 0 ? (
            <Pressable
              accessibilityRole="button"
              onPress={onTryOn}
              style={({ pressed }) => [
                styles.savePill,
                {
                  backgroundColor: colors.accent,
                  borderColor: colors.accent,
                  opacity: pressed ? 0.8 : 1,
                },
              ]}
            >
              <WandSparkles size={14} color={colors.onAccent} />
              <Txt variant="label" color={colors.onAccent}>Essayer sur moi</Txt>
            </Pressable>
          ) : null}
          {onSave ? (
            <Pressable
              accessibilityRole="button"
              onPress={onSave}
              disabled={saving}
              style={({ pressed }) => [
                styles.savePill,
                {
                  backgroundColor: colors.accentSoft,
                  borderColor: colors.accentBorder,
                  opacity: saving || pressed ? 0.7 : 1,
                },
              ]}
            >
              <Sparkles size={14} color={colors.accent} />
              <Txt variant="label" color={colors.accent}>{saving ? 'Enregistrement…' : 'Enregistrer cette tenue'}</Txt>
            </Pressable>
          ) : null}
        </Row>
      ) : null}
    </Card>
  );
}

/**
 * Pastille « Simulé » à poser sur l'image d'un essayage produit par le faux fournisseur local.
 * Elle accompagne le bandeau gravé dans l'image, dont le texte devient illisible en vignette.
 */
export function SimulatedBadge() {
  return (
    <View style={styles.simulated} accessibilityLabel="Essai simulé">
      <Txt variant="caption" color="#F8F6F3" numberOfLines={1}>SIMULÉ</Txt>
    </View>
  );
}

const styles = StyleSheet.create({
  image: { width: '100%', height: '100%' },
  placeholder: { alignItems: 'center', justifyContent: 'center', padding: 10 },
  garmentCard: {
    borderWidth: 1,
    borderRadius: RADIUS.md,
    overflow: 'hidden',
  },
  imageFrame: { position: 'relative' },
  cardImage: { width: '100%', aspectRatio: 3 / 4 },
  garmentMeta: { paddingHorizontal: 11, paddingVertical: 10, gap: 4 },
  thumb: { width: 74, height: 98, borderRadius: RADIUS.sm },
  favorite: {
    position: 'absolute',
    top: 8,
    right: 8,
    width: 32,
    height: 32,
    borderRadius: 16,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  savePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    alignSelf: 'flex-start',
    borderWidth: 1,
    borderRadius: RADIUS.pill,
    paddingVertical: 7,
    paddingHorizontal: 13,
  },
  simulated: {
    position: 'absolute',
    left: 6,
    bottom: 6,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: RADIUS.sm,
    backgroundColor: 'rgba(160, 32, 48, 0.92)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.18)',
  },
});
