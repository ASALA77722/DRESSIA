import { Image } from 'expo-image';
import { ArrowRight, Sparkles } from 'lucide-react-native';
import { StyleSheet, View } from 'react-native';
import { useReducedMotion } from '../theme/motion';
import { useTheme } from '../theme/ThemeProvider';
import { RADIUS, SPACING } from '../theme/tokens';
import { Badge, Row, Txt } from './ui';

const DEMO_BEFORE = require('../../assets/images/tryon-demo-before.jpg');
const DEMO_AFTER = require('../../assets/images/tryon-demo-after.jpg');

/**
 * Aperçu éditorial « Avant / Après » illustrant l’essayage virtuel DRESSIA :
 * à gauche, une photo simple en legging beige ; à droite, la même silhouette habillée par l’IA.
 */
export function TryOnExampleShowcase({ compact = false }: { compact?: boolean }) {
  const { colors } = useTheme();
  const reducedMotion = useReducedMotion();

  return (
    <View style={styles.root}>
      <Row style={styles.headerRow} gap={SPACING.sm}>
        <Badge label="Exemple d’essayage IA" tone="accent" />
        <Txt variant="caption" color={colors.textMuted} style={{ flexShrink: 1 }}>
          Avant · Tenue simple → Habillée par DRESSIA
        </Txt>
      </Row>

      <View style={styles.pairWrap}>
        <View style={[styles.frame, { borderColor: colors.border, backgroundColor: colors.surfaceAlt }]}>
          <Image
            source={DEMO_BEFORE}
            style={styles.photo}
            contentFit="cover"
            transition={reducedMotion ? 0 : 200}
            accessibilityLabel="Exemple avant essayage : femme en legging beige"
          />
          <View style={[styles.pillOverlay, { backgroundColor: 'rgba(8, 8, 11, 0.78)', borderColor: 'rgba(255, 255, 255, 0.14)' }]}>
            <Txt variant="caption" color="#F5F2EC" numberOfLines={1}>
              Votre photo
            </Txt>
          </View>
        </View>

        <View
          style={[
            styles.arrowBadge,
            {
              backgroundColor: colors.surfaceElevated,
              borderColor: colors.accentBorder,
            },
          ]}
        >
          {compact ? <ArrowRight size={14} color={colors.accent} /> : <Sparkles size={14} color={colors.accent} />}
        </View>

        <View style={[styles.frame, { borderColor: colors.accentBorder, borderWidth: 1.5, backgroundColor: colors.surfaceAlt }]}>
          <Image
            source={DEMO_AFTER}
            style={styles.photo}
            contentFit="cover"
            transition={reducedMotion ? 0 : 200}
            accessibilityLabel="Exemple après essayage : même femme habillée par l’IA DRESSIA"
          />
          <View style={[styles.pillOverlay, { backgroundColor: 'rgba(8, 8, 11, 0.84)', borderColor: colors.accentBorder }]}>
            <Sparkles size={11} color={colors.accent} />
            <Txt variant="caption" color={colors.accent} numberOfLines={1}>
              Habillée par l’IA
            </Txt>
          </View>
        </View>
      </View>

      {!compact ? (
        <Txt variant="caption" color={colors.textMuted}>
          Partez d’une photo simple (par exemple en legging beige) : l’IA ajuste automatiquement la tenue choisie sur votre silhouette.
        </Txt>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    gap: 10,
  },
  headerRow: {
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    alignItems: 'center',
  },
  pairWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    position: 'relative',
  },
  frame: {
    flex: 1,
    minWidth: 0,
    aspectRatio: 3 / 4,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    overflow: 'hidden',
    position: 'relative',
  },
  photo: {
    width: '100%',
    height: '100%',
  },
  pillOverlay: {
    position: 'absolute',
    left: 8,
    bottom: 8,
    maxWidth: '88%',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: RADIUS.pill,
    borderWidth: 1,
  },
  arrowBadge: {
    width: 30,
    height: 30,
    borderRadius: 15,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
});
