import { Image } from 'expo-image';
import { Heart } from 'lucide-react-native';
import { Pressable, StyleSheet, View } from 'react-native';
import { absoluteUrl } from '../api/config';
import type { Garment, Proposal } from '../api/types';
import { useTheme } from '../theme/ThemeProvider';
import { RADIUS } from '../theme/tokens';
import { Card, Row, Txt } from './ui';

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
  const source = absoluteUrl(uri);
  if (!source) {
    return (
      <View style={[styles.placeholder, { backgroundColor: colors.surfaceAlt }, style]}>
        <Txt variant="caption" color={colors.textMuted}>{fallback ?? 'Aucune image'}</Txt>
      </View>
    );
  }
  return <Image source={{ uri: source }} style={[styles.image, { backgroundColor: colors.surfaceAlt }, style]} contentFit="cover" transition={150} />;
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
  const { colors } = useTheme();
  return (
    <Pressable onPress={onPress} style={({ pressed }) => [{ width, opacity: pressed ? 0.85 : 1 }]}>
      <View>
        <RemoteImage uri={garment.signedUrl} style={styles.cardImage} fallback={garment.name} />
        {onToggleFavorite ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={garment.isFavorite ? 'Retirer des favoris' : 'Ajouter aux favoris'}
            onPress={onToggleFavorite}
            style={[styles.favorite, { backgroundColor: colors.surface }]}
          >
            <Heart size={16} color={garment.isFavorite ? colors.accent : colors.textMuted} fill={garment.isFavorite ? colors.accent : 'transparent'} />
          </Pressable>
        ) : null}
      </View>
      <View style={{ paddingTop: 8, gap: 2 }}>
        <Txt variant="label" numberOfLines={1}>{garment.name}</Txt>
        <Row gap={6}>
          {garment.colorHex ? <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: garment.colorHex, borderWidth: 1, borderColor: colors.border }} /> : null}
          <Txt variant="caption" color={colors.textMuted} numberOfLines={1}>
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
}: {
  proposal: Proposal;
  onSave?: () => void;
  saving?: boolean;
}) {
  const { colors } = useTheme();
  return (
    <Card style={{ gap: 10 }}>
      <Txt variant="title">{proposal.title}</Txt>
      <Row gap={8} style={{ flexWrap: 'wrap' }}>
        {(proposal.garments ?? []).map((g) => (
          <View key={g.id} style={{ alignItems: 'center', width: 72, gap: 4 }}>
            <RemoteImage uri={g.signedUrl} style={styles.thumb} fallback={g.name} />
            <Txt variant="caption" color={colors.textMuted} numberOfLines={1}>{g.name}</Txt>
          </View>
        ))}
      </Row>
      <Txt variant="body" color={colors.textMuted}>{proposal.explanation}</Txt>
      {onSave ? (
        <Pressable onPress={onSave} disabled={saving} style={({ pressed }) => [{ opacity: saving || pressed ? 0.6 : 1, alignSelf: 'flex-start' }]}>
          <Txt variant="label" color={colors.accent}>{saving ? 'Enregistrement…' : 'Enregistrer cette tenue'}</Txt>
        </Pressable>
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
      <Txt variant="caption" color="#FFFFFF" numberOfLines={1}>SIMULÉ</Txt>
    </View>
  );
}

const styles = StyleSheet.create({
  image: { width: '100%', height: '100%' },
  placeholder: { alignItems: 'center', justifyContent: 'center', padding: 8 },
  cardImage: { width: '100%', aspectRatio: 3 / 4, borderRadius: RADIUS.md },
  thumb: { width: 72, height: 96, borderRadius: RADIUS.sm },
  favorite: { position: 'absolute', top: 8, right: 8, width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
  simulated: { position: 'absolute', left: 6, bottom: 6, paddingHorizontal: 8, paddingVertical: 3, borderRadius: RADIUS.sm, backgroundColor: '#B00020' },
});
