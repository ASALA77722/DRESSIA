import { Image } from 'expo-image';
import { ArrowRight, Pause, Play, Sparkles } from 'lucide-react-native';
import { useEffect, useRef, useState } from 'react';
import { Animated, Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';
import { useReducedMotion } from '../theme/motion';
import { useTheme } from '../theme/ThemeProvider';
import { RADIUS, SPACING } from '../theme/tokens';
import { Badge, Row, Txt } from './ui';

const WOMAN_1_BEFORE = require('../../assets/images/tryon-woman-before.jpg');
const WOMAN_1_AFTER_1 = require('../../assets/images/tryon-woman-after-1.jpg');
const WOMAN_1_AFTER_2 = require('../../assets/images/tryon-woman-after-2.jpg');
const WOMAN_1_AFTER_3 = require('../../assets/images/tryon-woman-after-3.jpg');

const MAN_1_BEFORE = require('../../assets/images/tryon-man-before.jpg');
const MAN_1_AFTER_1 = require('../../assets/images/tryon-man-after-1.jpg');
const MAN_1_AFTER_2 = require('../../assets/images/tryon-man-after-2.jpg');
const MAN_1_AFTER_3 = require('../../assets/images/tryon-man-after-3.jpg');

const WOMAN_2_BEFORE = require('../../assets/images/tryon-woman-black-before.jpg');
const WOMAN_2_AFTER_1 = require('../../assets/images/tryon-woman-black-after-1.jpg');
const WOMAN_2_AFTER_2 = require('../../assets/images/tryon-woman-black-after-2.jpg');
const WOMAN_2_AFTER_3 = require('../../assets/images/tryon-woman-black-after-3.jpg');

const MAN_2_BEFORE = require('../../assets/images/tryon-man-black-before.jpg');
const MAN_2_AFTER_1 = require('../../assets/images/tryon-man-black-after-1.jpg');
const MAN_2_AFTER_2 = require('../../assets/images/tryon-man-black-after-2.jpg');
const MAN_2_AFTER_3 = require('../../assets/images/tryon-man-black-after-3.jpg');

interface ShowcaseStep {
  key: string;
  tag: string;
  title: string;
  subtitle: string;
  compactLabel: string;
  image: number;
  alt: string;
}

interface ModelShowcase {
  id: string;
  gender: 'woman' | 'man';
  title: string;
  a11yPrefix: string;
  summary: string;
  steps: [ShowcaseStep, ShowcaseStep, ShowcaseStep, ShowcaseStep];
}

const SHOWCASES: ModelShowcase[] = [
  {
    id: 'woman-1',
    gender: 'woman',
    title: 'Femme · Profil I',
    a11yPrefix: 'Femme Profil 1',
    summary: 'Maillot beige → 3 tenues habillées',
    steps: [
      {
        key: 'before',
        tag: 'Photo de base',
        title: 'Maillot beige',
        subtitle: 'Tenue de départ',
        compactLabel: 'Maillot',
        image: WOMAN_1_BEFORE,
        alt: 'Femme en maillot de bain beige avant essayage',
      },
      {
        key: 'after-1',
        tag: 'Transition 1',
        title: 'Tailleur rose',
        subtitle: 'Habillée par l’IA',
        compactLabel: 'Look 1',
        image: WOMAN_1_AFTER_1,
        alt: 'Même femme habillée par l’IA en blazer rose poudré et pantalon noir',
      },
      {
        key: 'after-2',
        tag: 'Transition 2',
        title: 'Trench & satin',
        subtitle: 'Habillée par l’IA',
        compactLabel: 'Look 2',
        image: WOMAN_1_AFTER_2,
        alt: 'Même femme habillée par l’IA en trench camel et robe satin champagne',
      },
      {
        key: 'after-3',
        tag: 'Transition 3',
        title: 'Manteau & bottes',
        subtitle: 'Habillée · Bottes cuir',
        compactLabel: 'Bottes',
        image: WOMAN_1_AFTER_3,
        alt: 'Même femme habillée par l’IA en manteau noir, col roulé crème et bottes hautes en cuir',
      },
    ],
  },
  {
    id: 'man-1',
    gender: 'man',
    title: 'Homme · Profil I',
    a11yPrefix: 'Homme Profil 1',
    summary: 'Maillot beige → 3 tenues habillées',
    steps: [
      {
        key: 'before',
        tag: 'Photo de base',
        title: 'Maillot beige',
        subtitle: 'Tenue de départ',
        compactLabel: 'Maillot',
        image: MAN_1_BEFORE,
        alt: 'Homme en maillot de bain beige avant essayage',
      },
      {
        key: 'after-1',
        tag: 'Transition 1',
        title: 'Blazer marine',
        subtitle: 'Habillé par l’IA',
        compactLabel: 'Look 1',
        image: MAN_1_AFTER_1,
        alt: 'Même homme habillé par l’IA en blazer bleu nuit et pantalon anthracite',
      },
      {
        key: 'after-2',
        tag: 'Transition 2',
        title: 'Veste camel',
        subtitle: 'Habillé par l’IA',
        compactLabel: 'Look 2',
        image: MAN_1_AFTER_2,
        alt: 'Même homme habillé par l’IA en surchemise daim camel et pantalon gris',
      },
      {
        key: 'after-3',
        tag: 'Transition 3',
        title: 'Manteau & boots',
        subtitle: 'Habillé · Chelsea boots',
        compactLabel: 'Boots',
        image: MAN_1_AFTER_3,
        alt: 'Même homme habillé par l’IA en manteau gris charbon, col roulé noir et bottines Chelsea',
      },
    ],
  },
  {
    id: 'woman-2',
    gender: 'woman',
    title: 'Femme · Profil II',
    a11yPrefix: 'Femme Profil 2',
    summary: 'Maillot beige → 3 tenues habillées',
    steps: [
      {
        key: 'before',
        tag: 'Photo de base',
        title: 'Maillot beige',
        subtitle: 'Tenue de départ',
        compactLabel: 'Maillot',
        image: WOMAN_2_BEFORE,
        alt: 'Femme noire en maillot de bain beige avant essayage',
      },
      {
        key: 'after-1',
        tag: 'Transition 1',
        title: 'Tailleur ivoire',
        subtitle: 'Habillée par l’IA',
        compactLabel: 'Look 1',
        image: WOMAN_2_AFTER_1,
        alt: 'Même femme noire habillée par l’IA en blazer ivoire et pantalon noir',
      },
      {
        key: 'after-2',
        tag: 'Transition 2',
        title: 'Robe émeraude',
        subtitle: 'Habillée par l’IA',
        compactLabel: 'Look 2',
        image: WOMAN_2_AFTER_2,
        alt: 'Même femme noire habillée par l’IA en robe satin émeraude et manteau anthracite',
      },
      {
        key: 'after-3',
        tag: 'Transition 3',
        title: 'Camel & bottes',
        subtitle: 'Habillée · Bottes cuir',
        compactLabel: 'Bottes',
        image: WOMAN_2_AFTER_3,
        alt: 'Même femme noire habillée par l’IA en manteau camel, col roulé noir et bottes hautes en cuir',
      },
    ],
  },
  {
    id: 'man-2',
    gender: 'man',
    title: 'Homme · Profil II',
    a11yPrefix: 'Homme Profil 2',
    summary: 'Maillot beige → 3 tenues habillées',
    steps: [
      {
        key: 'before',
        tag: 'Photo de base',
        title: 'Maillot beige',
        subtitle: 'Tenue de départ',
        compactLabel: 'Maillot',
        image: MAN_2_BEFORE,
        alt: 'Homme noir en maillot de bain beige avant essayage',
      },
      {
        key: 'after-1',
        tag: 'Transition 1',
        title: 'Costume anthracite',
        subtitle: 'Habillé par l’IA',
        compactLabel: 'Look 1',
        image: MAN_2_AFTER_1,
        alt: 'Même homme noir habillé par l’IA en blazer anthracite et pantalon noir',
      },
      {
        key: 'after-2',
        tag: 'Transition 2',
        title: 'Lin & espresso',
        subtitle: 'Habillé par l’IA',
        compactLabel: 'Look 2',
        image: MAN_2_AFTER_2,
        alt: 'Même homme noir habillé par l’IA en surchemise lin crème et pantalon sable',
      },
      {
        key: 'after-3',
        tag: 'Transition 3',
        title: 'Manteau & boots',
        subtitle: 'Habillé · Chelsea boots',
        compactLabel: 'Boots',
        image: MAN_2_AFTER_3,
        alt: 'Même homme noir habillé par l’IA en manteau noir, col roulé camel et bottines Chelsea',
      },
    ],
  },
];

type GenderFilter = 'all' | 'woman' | 'man';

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
  const opacities = useRef([
    new Animated.Value(1),
    new Animated.Value(0),
    new Animated.Value(0),
    new Animated.Value(0),
  ]).current;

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
  const totalSteps = showcase.steps.length;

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
                  accessibilityLabel={`${showcase.a11yPrefix} · ${step.tag} : ${step.title}`}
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
                    {isDressed ? <Sparkles size={8} color={colors.accent} /> : null}
                    <Txt variant="caption" color={isDressed ? colors.accent : '#F5F2EC'} numberOfLines={1} style={styles.tinyText}>
                      {step.compactLabel}
                    </Txt>
                  </View>
                </Pressable>
                {idx < totalSteps - 1 ? (
                  <View style={[styles.miniArrow, { backgroundColor: colors.surfaceElevated, borderColor: colors.accentBorder }]}>
                    <ArrowRight size={9} color={colors.accent} />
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
        <Row gap={6} style={{ alignItems: 'center', flexWrap: 'wrap' }}>
          <Badge label={showcase.title} tone="accent" />
          <Txt variant="caption" color={colors.textMuted}>
            {showcase.summary}
          </Txt>
        </Row>
        <Txt variant="caption" color={colors.accent}>
          {`${activeStep + 1}/${totalSteps} · ${current.tag}`}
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
              {`${current.tag} · ${current.title}`}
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
                  accessibilityLabel={`${showcase.a11yPrefix} · ${step.tag} : ${step.title}`}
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
                {isWide && idx < totalSteps - 1 ? (
                  <View style={[styles.wideArrow, { backgroundColor: colors.surfaceElevated, borderColor: colors.accentBorder }]}>
                    <ArrowRight size={11} color={colors.accent} />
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
 * Aperçu éditorial « Maillot beige → 3 Transitions habillées (dont bottes) » sur 4 profils (Femmes & Hommes) :
 * chaque modèle conserve exactement son visage, sa posture et sa silhouette tout au long des 4 étapes.
 */
export function TryOnExampleShowcase({ compact = false }: { compact?: boolean }) {
  const { colors } = useTheme();
  const reducedMotion = useReducedMotion();
  const { width } = useWindowDimensions();
  const isWide = width >= 720;
  const [activeStep, setActiveStep] = useState(0);
  const [autoPlay, setAutoPlay] = useState(!reducedMotion);
  const [filter, setFilter] = useState<GenderFilter>('all');

  useEffect(() => {
    if (reducedMotion || !autoPlay) return;
    const timer = setInterval(() => {
      setActiveStep((prev) => (prev + 1) % 4);
    }, 2400);
    return () => clearInterval(timer);
  }, [autoPlay, reducedMotion]);

  function handleSelectStep(index: number) {
    setActiveStep(index);
    setAutoPlay(false);
  }

  const visibleShowcases = filter === 'all' ? SHOWCASES : SHOWCASES.filter((s) => s.gender === filter);

  return (
    <View style={styles.root}>
      <Row style={styles.headerRow} gap={SPACING.sm}>
        <Row gap={SPACING.xs} style={{ alignItems: 'center', flexWrap: 'wrap', flexShrink: 1 }}>
          <Badge label="4 profils · 4 étapes" tone="accent" />
          <Txt variant="caption" color={colors.textMuted} style={{ flexShrink: 1 }}>
            Maillot beige → 3 tenues habillées (dont bottes)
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

      <Row gap={SPACING.xs} style={{ flexWrap: 'wrap' }}>
        {(
          [
            { key: 'all', label: 'Tous les profils (4)' },
            { key: 'woman', label: 'Femmes (2)' },
            { key: 'man', label: 'Hommes (2)' },
          ] as const
        ).map((item) => {
          const selected = filter === item.key;
          return (
            <Pressable
              key={item.key}
              accessibilityRole="button"
              accessibilityState={{ selected }}
              onPress={() => setFilter(item.key)}
              style={[
                styles.filterChip,
                {
                  borderColor: selected ? colors.accent : colors.border,
                  backgroundColor: selected ? colors.accentSoft : colors.surfaceAlt,
                },
              ]}
            >
              <Txt variant="caption" color={selected ? colors.accent : colors.textMuted}>
                {item.label}
              </Txt>
            </Pressable>
          );
        })}
      </Row>

      <View style={styles.modelsStack}>
        {visibleShowcases.map((showcase) => (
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
          Sur les 4 profils (femmes et hommes), DRESSIA garde exactement le visage et la morphologie de la personne en maillot beige tout en générant 3 tenues complètes dont une tenue avec bottes.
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
  filterChip: {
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
    width: 175,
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
    gap: 5,
  },
  mobileStepWrap: {
    flex: 1,
  },
  stepCardMobile: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    padding: 5,
    borderRadius: RADIUS.sm,
  },
  mobileThumbWrap: {
    width: 34,
    height: 46,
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
    gap: 4,
  },
  wideStepWrap: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  stepCardWide: {
    flex: 1,
    minWidth: 0,
    borderRadius: RADIUS.md,
    overflow: 'hidden',
    padding: 5,
    gap: 5,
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
    width: 20,
    height: 20,
    borderRadius: 10,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  compactStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  compactStepCell: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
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
    left: 3,
    right: 3,
    bottom: 3,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
    paddingHorizontal: 4,
    paddingVertical: 2,
    borderRadius: RADIUS.pill,
    borderWidth: 1,
  },
  tinyText: {
    fontSize: 9,
  },
  miniArrow: {
    width: 14,
    height: 14,
    borderRadius: 7,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
});
