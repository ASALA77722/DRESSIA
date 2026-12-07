import { Image } from 'expo-image';
import { ArrowRight, Pause, Play, Sparkles } from 'lucide-react-native';
import { useEffect, useRef, useState } from 'react';
import { Animated, Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';
import { useReducedMotion } from '../theme/motion';
import { useTheme } from '../theme/ThemeProvider';
import { RADIUS, SPACING } from '../theme/tokens';
import { Badge, Row, Txt } from './ui';

const WOMAN_BEFORE = require('../../assets/images/tryon-woman-before.jpg');
const WOMAN_AFTER_1 = require('../../assets/images/tryon-woman-after-1.jpg');
const WOMAN_AFTER_2 = require('../../assets/images/tryon-woman-after-2.jpg');

const MAN_BEFORE = require('../../assets/images/tryon-man-before.jpg');
const MAN_AFTER_1 = require('../../assets/images/tryon-man-after-1.jpg');
const MAN_AFTER_2 = require('../../assets/images/tryon-man-after-2.jpg');

interface ShowcaseStep {
  key: string;
  tag: string;
  title: string;
  subtitle: string;
  image: number;
  alt: string;
}

interface ModelShowcase {
  id: 'woman' | 'man';
  title: string;
  summary: string;
  steps: [ShowcaseStep, ShowcaseStep, ShowcaseStep];
}

const SHOWCASES: ModelShowcase[] = [
  {
    id: 'woman',
    title: 'Femme',
    summary: 'Maillot beige → 2 transitions habillées',
    steps: [
      {
        key: 'before',
        tag: 'Photo de base',
        title: 'Maillot beige',
        subtitle: 'Tenue de départ',
        image: WOMAN_BEFORE,
        alt: 'Femme en maillot de bain beige avant essayage',
      },
      {
        key: 'after-1',
        tag: 'Transition 1',
        title: 'Tailleur rose',
        subtitle: 'Habillée par l’IA',
        image: WOMAN_AFTER_1,
        alt: 'Même femme habillée par l’IA en blazer rose poudré et pantalon noir',
      },
      {
        key: 'after-2',
        tag: 'Transition 2',
        title: 'Trench & satin',
        subtitle: 'Habillée par l’IA',
        image: WOMAN_AFTER_2,
        alt: 'Même femme habillée par l’IA en trench camel et robe satin champagne',
      },
    ],
  },
  {
    id: 'man',
    title: 'Homme',
    summary: 'Maillot beige → 2 transitions habillées',
    steps: [
      {
        key: 'before',
        tag: 'Photo de base',
        title: 'Maillot beige',
        subtitle: 'Tenue de départ',
        image: MAN_BEFORE,
        alt: 'Homme en maillot de bain beige avant essayage',
      },
      {
        key: 'after-1',
        tag: 'Transition 1',
        title: 'Blazer marine',
        subtitle: 'Habillé par l’IA',
        image: MAN_AFTER_1,
        alt: 'Même homme habillé par l’IA en blazer bleu nuit et pantalon anthracite',
      },
      {
        key: 'after-2',
        tag: 'Transition 2',
        title: 'Veste camel',
        subtitle: 'Habillé par l’IA',
        image: MAN_AFTER_2,
        alt: 'Même homme habillé par l’IA en surchemise daim camel et pantalon gris',
      },
    ],
  },
];

function ModelTransitionRow({
  showcase,
  activeStep,
  onSelectStep,
  compact,
  isWide,
  reducedMotion,
}: {
  showcase: ModelShowcase;
  activeStep: number;
  onSelectStep: (index: number) => void;
  compact: boolean;
  isWide: boolean;
  reducedMotion: boolean;
}) {
  const { colors } = useTheme();
  const opacities = useRef([new Animated.Value(1), new Animated.Value(0), new Animated.Value(0)]).current;

  useEffect(() => {
    const duration = reducedMotion ? 0 : 520;
    const animations = opacities.map((val, idx) =>
      Animated.timing(val, {
        toValue: idx === activeStep ? 1 : 0,
        duration,
        useNativeDriver: true,
      })
    );
    const group = Animated.parallel(animations);
    group.start();
    return () => group.stop();
  }, [activeStep, opacities, reducedMotion]);

  const current = showcase.steps[activeStep] ?? showcase.steps[0];

  if (compact) {
    return (
      <View style={[styles.modelCard, { borderColor: colors.border, backgroundColor: colors.surfaceAlt }]}>
        <Row style={styles.modelHeader} gap={SPACING.xs}>
          <Txt variant="label" color={colors.text}>
            {showcase.title}
          </Txt>
          <Txt variant="caption" color={colors.textMuted} numberOfLines={1} style={{ flexShrink: 1 }}>
            {showcase.summary}
          </Txt>
        </Row>

        <View style={styles.compactStrip}>
          {showcase.steps.map((step, idx) => {
            const isSelected = idx === activeStep;
            const isDressed = idx > 0;
            return (
              <View key={step.key} style={styles.compactStepCell}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`${showcase.title} · ${step.tag} : ${step.title}`}
                  onPress={() => onSelectStep(idx)}
                  style={[
                    styles.compactFrame,
                    {
                      borderColor: isSelected ? colors.accent : isDressed ? colors.accentBorder : colors.border,
                      borderWidth: isSelected ? 2 : 1,
                      backgroundColor: colors.surface,
                    },
                  ]}
                >
                  <Image
                    source={step.image}
                    style={styles.photo}
                    contentFit="cover"
                    transition={reducedMotion ? 0 : 200}
                    accessibilityLabel={step.alt}
                  />
                  <View
                    style={[
                      styles.compactPill,
                      {
                        backgroundColor: isDressed ? 'rgba(8, 8, 11, 0.86)' : 'rgba(8, 8, 11, 0.76)',
                        borderColor: isDressed ? colors.accentBorder : 'rgba(255, 255, 255, 0.16)',
                      },
                    ]}
                  >
                    {isDressed ? <Sparkles size={9} color={colors.accent} /> : null}
                    <Txt variant="caption" color={isDressed ? colors.accent : '#F5F2EC'} numberOfLines={1} style={styles.tinyText}>
                      {idx === 0 ? 'Maillot beige' : `Look ${idx}`}
                    </Txt>
                  </View>
                </Pressable>
                {idx < 2 ? (
                  <View style={[styles.miniArrow, { backgroundColor: colors.surfaceElevated, borderColor: colors.accentBorder }]}>
                    <ArrowRight size={10} color={colors.accent} />
                  </View>
                ) : null}
              </View>
            );
          })}
        </View>
      </View>
    );
  }

  return (
    <View style={[styles.modelCard, { borderColor: colors.border, backgroundColor: colors.surfaceAlt }]}>
      <Row style={styles.modelHeader} gap={SPACING.xs}>
        <Row gap={6} style={{ alignItems: 'center' }}>
          <Badge label={showcase.title} tone="accent" />
          <Txt variant="caption" color={colors.textMuted}>
            {showcase.summary}
          </Txt>
        </Row>
        <Txt variant="caption" color={colors.accent}>
          {`${activeStep + 1}/3 · ${current.tag}`}
        </Txt>
      </Row>

      <View style={isWide ? styles.wideBody : styles.mobileBody}>
        <View
          style={[
            isWide ? styles.stageWide : styles.stageMobile,
            { borderColor: activeStep > 0 ? colors.accentBorder : colors.border, backgroundColor: colors.surface },
          ]}
        >
          {showcase.steps.map((step, idx) => (
            <Animated.View
              key={step.key}
              pointerEvents={idx === activeStep ? 'auto' : 'none'}
              style={[StyleSheet.absoluteFill, { opacity: opacities[idx] }]}
            >
              <Image
                source={step.image}
                style={styles.photo}
                contentFit="cover"
                transition={0}
                accessibilityLabel={step.alt}
              />
            </Animated.View>
          ))}

          <View
            style={[
              styles.stageOverlay,
              {
                backgroundColor: 'rgba(8, 8, 11, 0.84)',
                borderColor: activeStep > 0 ? colors.accentBorder : 'rgba(255, 255, 255, 0.16)',
              },
            ]}
          >
            {activeStep > 0 ? <Sparkles size={11} color={colors.accent} /> : null}
            <Txt variant="caption" color={activeStep > 0 ? colors.accent : '#F5F2EC'} numberOfLines={1}>
              {current.tag} · {current.title}
            </Txt>
          </View>

          <View style={styles.dotsBar}>
            {showcase.steps.map((step, idx) => (
              <View
                key={step.key}
                style={[
                  styles.dot,
                  {
                    backgroundColor: idx === activeStep ? colors.accent : 'rgba(255, 255, 255, 0.32)',
                    width: idx === activeStep ? 16 : 6,
                  },
                ]}
              />
            ))}
          </View>
        </View>

        <View style={isWide ? styles.stepsGridWide : styles.stepsColumnMobile}>
          {showcase.steps.map((step, idx) => {
            const isSelected = idx === activeStep;
            const isDressed = idx > 0;
            return (
              <View key={step.key} style={isWide ? styles.wideStepWrap : styles.mobileStepWrap}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityState={{ selected: isSelected }}
                  accessibilityLabel={`${showcase.title} · ${step.tag} : ${step.title}`}
                  onPress={() => onSelectStep(idx)}
                  style={[
                    isWide ? styles.stepCardWide : styles.stepCardMobile,
                    {
                      borderColor: isSelected ? colors.accent : isDressed ? colors.accentBorder : colors.border,
                      borderWidth: isSelected ? 1.5 : 1,
                      backgroundColor: isSelected ? colors.accentSoft : colors.surface,
                    },
                  ]}
                >
                  {isWide ? (
                    <>
                      <View style={styles.wideThumbWrap}>
                        <Image
                          source={step.image}
                          style={styles.photo}
                          contentFit="cover"
                          transition={reducedMotion ? 0 : 200}
                          accessibilityLabel={step.alt}
                        />
                      </View>
                      <View style={styles.wideStepMeta}>
                        <Txt variant="caption" color={isDressed ? colors.accent : colors.textMuted} numberOfLines={1}>
                          {step.tag}
                        </Txt>
                        <Txt variant="label" numberOfLines={1}>
                          {step.title}
                        </Txt>
                      </View>
                    </>
                  ) : (
                    <>
                      <View style={[styles.mobileThumbWrap, { borderColor: isDressed ? colors.accentBorder : colors.border }]}>
                        <Image
                          source={step.image}
                          style={styles.photo}
                          contentFit="cover"
                          transition={reducedMotion ? 0 : 200}
                          accessibilityLabel={step.alt}
                        />
                      </View>
                      <View style={styles.mobileStepText}>
                        <Txt variant="caption" color={isDressed ? colors.accent : colors.textMuted} numberOfLines={1}>
                          {step.tag}
                        </Txt>
                        <Txt variant="label" numberOfLines={1}>
                          {step.title}
                        </Txt>
                        <Txt variant="caption" color={colors.textMuted} numberOfLines={1}>
                          {step.subtitle}
                        </Txt>
                      </View>
                    </>
                  )}
                </Pressable>
                {isWide && idx < 2 ? (
                  <View style={[styles.wideArrow, { backgroundColor: colors.surfaceElevated, borderColor: colors.accentBorder }]}>
                    <ArrowRight size={12} color={colors.accent} />
                  </View>
                ) : null}
              </View>
            );
          })}
        </View>
      </View>
    </View>
  );
}

/**
 * Aperçu éditorial « Avant / 2 Transitions » Femme & Homme :
 * photo de départ en maillot de bain beige, puis deux tenues habillées par l’IA avec transition animée.
 */
export function TryOnExampleShowcase({ compact = false }: { compact?: boolean }) {
  const { colors } = useTheme();
  const reducedMotion = useReducedMotion();
  const { width } = useWindowDimensions();
  const isWide = width >= 680;
  const [activeStep, setActiveStep] = useState(0);
  const [autoPlay, setAutoPlay] = useState(!reducedMotion);

  useEffect(() => {
    if (reducedMotion || !autoPlay) return;
    const timer = setInterval(() => {
      setActiveStep((prev) => (prev + 1) % 3);
    }, 2400);
    return () => clearInterval(timer);
  }, [autoPlay, reducedMotion]);

  function handleSelectStep(index: number) {
    setActiveStep(index);
    setAutoPlay(false);
  }

  return (
    <View style={styles.root}>
      <Row style={styles.headerRow} gap={SPACING.sm}>
        <Row gap={SPACING.xs} style={{ alignItems: 'center', flexWrap: 'wrap', flexShrink: 1 }}>
          <Badge label="Exemples d’essayage IA" tone="accent" />
          <Txt variant="caption" color={colors.textMuted} style={{ flexShrink: 1 }}>
            Maillot beige → 2 transitions habillées (Femme & Homme)
          </Txt>
        </Row>

        {!reducedMotion ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={autoPlay ? 'Mettre en pause la transition automatique' : 'Relancer la transition automatique'}
            onPress={() => setAutoPlay((v) => !v)}
            style={[styles.playButton, { borderColor: colors.border, backgroundColor: colors.surfaceAlt }]}
          >
            {autoPlay ? <Pause size={12} color={colors.accent} /> : <Play size={12} color={colors.accent} />}
            <Txt variant="caption" color={colors.textMuted}>
              {autoPlay ? 'Transition auto' : 'Rejouer'}
            </Txt>
          </Pressable>
        ) : null}
      </Row>

      <View style={styles.modelsStack}>
        {SHOWCASES.map((showcase) => (
          <ModelTransitionRow
            key={showcase.id}
            showcase={showcase}
            activeStep={activeStep}
            onSelectStep={handleSelectStep}
            compact={compact}
            isWide={isWide}
            reducedMotion={reducedMotion}
          />
        ))}
      </View>

      {!compact ? (
        <Txt variant="caption" color={colors.textMuted}>
          À partir d’une photo simple en maillot de bain beige, DRESSIA conserve la silhouette et génère plusieurs tenues habillées réalistes pour femme comme pour homme.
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
  playButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: RADIUS.pill,
    borderWidth: 1,
  },
  modelsStack: {
    gap: 12,
  },
  modelCard: {
    borderRadius: RADIUS.md,
    borderWidth: 1,
    padding: 10,
    gap: 10,
  },
  modelHeader: {
    justifyContent: 'space-between',
    alignItems: 'center',
    flexWrap: 'wrap',
  },
  mobileBody: {
    flexDirection: 'row',
    gap: 10,
    alignItems: 'stretch',
  },
  wideBody: {
    flexDirection: 'row',
    gap: 12,
    alignItems: 'stretch',
  },
  stageMobile: {
    flex: 1,
    minWidth: 0,
    aspectRatio: 3 / 4,
    borderRadius: RADIUS.md,
    borderWidth: 1.5,
    overflow: 'hidden',
    position: 'relative',
  },
  stageWide: {
    width: 190,
    aspectRatio: 3 / 4,
    borderRadius: RADIUS.md,
    borderWidth: 1.5,
    overflow: 'hidden',
    position: 'relative',
    flexShrink: 0,
  },
  photo: {
    width: '100%',
    height: '100%',
  },
  stageOverlay: {
    position: 'absolute',
    left: 8,
    right: 8,
    bottom: 20,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: RADIUS.pill,
    borderWidth: 1,
  },
  dotsBar: {
    position: 'absolute',
    left: 8,
    right: 8,
    bottom: 8,
    flexDirection: 'row',
    justifyContent: 'center',
    gap: 4,
  },
  dot: {
    height: 4,
    borderRadius: 2,
  },
  stepsColumnMobile: {
    flex: 1,
    minWidth: 0,
    justifyContent: 'space-between',
    gap: 6,
  },
  mobileStepWrap: {
    flex: 1,
  },
  stepCardMobile: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    padding: 6,
    borderRadius: RADIUS.sm,
  },
  mobileThumbWrap: {
    width: 42,
    height: 56,
    borderRadius: RADIUS.sm,
    borderWidth: 1,
    overflow: 'hidden',
    flexShrink: 0,
  },
  mobileStepText: {
    flex: 1,
    minWidth: 0,
    gap: 1,
  },
  stepsGridWide: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'stretch',
    gap: 6,
  },
  wideStepWrap: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  stepCardWide: {
    flex: 1,
    minWidth: 0,
    borderRadius: RADIUS.md,
    overflow: 'hidden',
    padding: 6,
    gap: 6,
    justifyContent: 'space-between',
  },
  wideThumbWrap: {
    width: '100%',
    aspectRatio: 3 / 4,
    borderRadius: RADIUS.sm,
    overflow: 'hidden',
  },
  wideStepMeta: {
    gap: 1,
  },
  wideArrow: {
    width: 24,
    height: 24,
    borderRadius: 12,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  compactStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  compactStepCell: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  compactFrame: {
    flex: 1,
    minWidth: 0,
    aspectRatio: 3 / 4,
    borderRadius: RADIUS.sm,
    overflow: 'hidden',
    position: 'relative',
  },
  compactPill: {
    position: 'absolute',
    left: 4,
    right: 4,
    bottom: 4,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 3,
    paddingHorizontal: 5,
    paddingVertical: 3,
    borderRadius: RADIUS.pill,
    borderWidth: 1,
  },
  tinyText: {
    fontSize: 10,
  },
  miniArrow: {
    width: 18,
    height: 18,
    borderRadius: 9,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
});
