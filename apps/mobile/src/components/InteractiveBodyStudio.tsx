import { Image } from 'expo-image';
import { Camera, Check, Lock, Plus, RotateCcw, RotateCw, Shirt, Sparkles, WandSparkles } from 'lucide-react-native';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Animated, Easing, PanResponder, Pressable, ScrollView, StyleSheet, TextInput, View } from 'react-native';
import Svg, { Circle, Ellipse, G, Line, Polygon } from 'react-native-svg';
import { apiRequest, errorMessage } from '../api/client';
import type { Garment, PersonPhoto } from '../api/types';
import { useTheme } from '../theme/ThemeProvider';
import { RADIUS, SPACING } from '../theme/tokens';
import type { BodyAngleKey } from './GuidedFullBodyCameraModal';
import { BODY_ANGLES } from './GuidedFullBodyCameraModal';
import { RemoteImage } from './garment';
import { Badge, Button, Card, Eyebrow, Row, Txt } from './ui';

const DEMO_WOMAN = require('../../assets/images/tryon-woman-before.jpg');
const DEMO_MAN = require('../../assets/images/tryon-man-before.jpg');

export type BodyZoneId = 'head' | 'neck' | 'torso' | 'legs' | 'feet';
export type ZoneActionMode = 'choose' | 'generate' | 'dressed';

interface ZoneConfig {
  id: BodyZoneId;
  shortLabel: string;
  arrowTipLabel: string;
  title: string;
  description: string;
  side: 'left' | 'right';
  topPct: number;
  anchor: { x: number; y: number };
  tip: { x: number; y: number };
  slots: string[];
  keywords: string[];
  presets: string[];
}

export const BODY_ZONES: ZoneConfig[] = [
  {
    id: 'head',
    shortLabel: 'Tête',
    arrowTipLabel: 'Tête · Chapeaux',
    title: 'Tête, chapeaux & lunettes',
    description: 'Chapeau feutre, casquette, béret ou lunettes de soleil.',
    side: 'right',
    topPct: 6,
    anchor: { x: 160, y: 46 },
    tip: { x: 232, y: 36 },
    slots: ['accessory'],
    keywords: ['chapeau', 'hat', 'casquette', 'béret', 'bonnet', 'lunette'],
    presets: ['Chapeau feutre camel', 'Casquette minimaliste noire', 'Béret laine crème', 'Lunettes solaires acétate'],
  },
  {
    id: 'neck',
    shortLabel: 'Cou',
    arrowTipLabel: 'Cou · Écharpes',
    title: 'Cou, écharpes & colliers',
    description: 'Écharpe en cachemire, foulard en soie, collier ou tour de cou.',
    side: 'left',
    topPct: 20,
    anchor: { x: 158, y: 92 },
    tip: { x: 86, y: 90 },
    slots: ['accessory'],
    keywords: ['écharpe', 'foulard', 'collier', 'cravate', 'cou', 'châle'],
    presets: ['Écharpe cachemire beige', 'Foulard soie imprimé', 'Collier chaîne dorée', 'Tour de cou laine noire'],
  },
  {
    id: 'torso',
    shortLabel: 'Haut',
    arrowTipLabel: 'Haut · Vestes',
    title: 'Buste, hauts, vestes & manteaux',
    description: 'Blazer structuré, manteau long, chemise, t-shirt ou pull.',
    side: 'right',
    topPct: 37,
    anchor: { x: 162, y: 162 },
    tip: { x: 232, y: 162 },
    slots: ['top', 'outerwear', 'dress'],
    keywords: ['veste', 'blazer', 'manteau', 'chemise', 'pull', 't-shirt', 'haut', 'robe'],
    presets: ['Blazer structuré noir', 'Manteau camel long', 'Chemise soie ivoire', 'Pull col roulé crème'],
  },
  {
    id: 'legs',
    shortLabel: 'Jambes',
    arrowTipLabel: 'Jambes · Bas',
    title: 'Jambes, pantalons, jupes & robes',
    description: 'Pantalon tailleur, jean droit, jupe midi ou robe.',
    side: 'left',
    topPct: 60,
    anchor: { x: 156, y: 262 },
    tip: { x: 86, y: 262 },
    slots: ['bottom', 'dress'],
    keywords: ['pantalon', 'jean', 'jupe', 'short', 'robe'],
    presets: ['Pantalon tailleur noir', 'Jean brut coupe droite', 'Jupe midi satinée', 'Pantalon lin beige'],
  },
  {
    id: 'feet',
    shortLabel: 'Pieds',
    arrowTipLabel: 'Pieds · Bottes',
    title: 'Pieds, bottes & chaussures',
    description: 'Bottes hautes, bottines Chelsea, escarpins ou baskets cuir.',
    side: 'right',
    topPct: 83,
    anchor: { x: 160, y: 368 },
    tip: { x: 232, y: 358 },
    slots: ['shoes'],
    keywords: ['botte', 'bottine', 'chaussure', 'basket', 'escarpin', 'mocassin'],
    presets: ['Bottes hautes cuir noir', 'Chelsea boots vernies', 'Baskets cuir minimalistes', 'Escarpins camel'],
  },
];

interface InteractiveBodyStudioProps {
  photos: PersonPhoto[];
  selectedPersonFileId: string | null;
  garments: Garment[];
  selectedGarmentIds: string[];
  onToggleGarment: (id: string) => void;
  onOpenGuidedCamera: (angle: BodyAngleKey) => void;
  onAddGarment: () => void;
  onLaunchTryOn: () => void;
  launching: boolean;
  tryOnAvailable: boolean;
}

function normalizeAngle(deg: number): number {
  const mod = deg % 360;
  return mod < 0 ? mod + 360 : mod;
}

function closestAngleKey(deg: number): BodyAngleKey {
  const n = normalizeAngle(deg);
  if (n >= 45 && n < 135) return 'right';
  if (n >= 135 && n < 225) return 'back';
  if (n >= 225 && n < 315) return 'left';
  return 'front';
}

function arrowHeadPoints(from: { x: number; y: number }, to: { x: number; y: number }): string {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const len = Math.hypot(dx, dy) || 1;
  const ux = dx / len;
  const uy = dy / len;
  const px = -uy;
  const py = ux;
  const size = 7;
  const backX = to.x - ux * size;
  const backY = to.y - uy * size;
  return `${to.x},${to.y} ${backX + px * 4.5},${backY + py * 4.5} ${backX - px * 4.5},${backY - py * 4.5}`;
}

export function InteractiveBodyStudio({
  photos,
  selectedPersonFileId,
  garments,
  selectedGarmentIds,
  onToggleGarment,
  onOpenGuidedCamera,
  onAddGarment,
  onLaunchTryOn,
  launching,
  tryOnAvailable,
}: InteractiveBodyStudioProps) {
  const { colors } = useTheme();
  const [rotationDeg, setRotationDeg] = useState(0);
  const [spinning360, setSpinning360] = useState(false);
  const spinAnim = useRef(new Animated.Value(0)).current;
  const continuousDegRef = useRef(0);
  const [demoGender, setDemoGender] = useState<'woman' | 'man'>('woman');
  const [activeZone, setActiveZone] = useState<BodyZoneId>('head');
  const [actionMode, setActionMode] = useState<ZoneActionMode>('choose');
  const [showAllGarments, setShowAllGarments] = useState(false);
  const [customIdea, setCustomIdea] = useState('');
  const [zoneIdeas, setZoneIdeas] = useState<Partial<Record<BodyZoneId, string>>>({});
  const [aiReply, setAiReply] = useState<string | null>(null);
  const [generatingIdea, setGeneratingIdea] = useState(false);
  const [generateError, setGenerateError] = useState<string | null>(null);

  const dragStartDeg = useRef(0);
  const panResponder = useRef(
    PanResponder.create({
      onMoveShouldSetPanResponder: (_evt, gesture) => Math.abs(gesture.dx) > 8 && Math.abs(gesture.dy) < 25,
      onPanResponderGrant: () => {
        spinAnim.stopAnimation();
        setSpinning360(false);
        dragStartDeg.current = continuousDegRef.current;
      },
      onPanResponderMove: (_evt, gesture) => {
        const next = Math.round(dragStartDeg.current + gesture.dx * 1.1);
        continuousDegRef.current = next;
        spinAnim.setValue(next);
        setRotationDeg(normalizeAngle(next));
      },
    })
  ).current;

  function rotateBy(delta: number) {
    spinAnim.stopAnimation();
    setSpinning360(false);
    const target = continuousDegRef.current + delta;
    continuousDegRef.current = target;
    setRotationDeg(normalizeAngle(target));
    Animated.timing(spinAnim, {
      toValue: target,
      duration: 360,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    }).start();
  }

  function rotateToPreset(targetDeg: number) {
    spinAnim.stopAnimation();
    setSpinning360(false);
    const currentNorm = normalizeAngle(continuousDegRef.current);
    let delta = targetDeg - currentNorm;
    if (delta > 180) delta -= 360;
    if (delta < -180) delta += 360;
    const target = continuousDegRef.current + delta;
    continuousDegRef.current = target;
    setRotationDeg(normalizeAngle(targetDeg));
    Animated.timing(spinAnim, {
      toValue: target,
      duration: 420,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    }).start();
  }

  function triggerFull360Spin() {
    spinAnim.stopAnimation();
    setSpinning360(true);
    const start = continuousDegRef.current;
    const target = start + 360;
    continuousDegRef.current = target;
    const subId = spinAnim.addListener(({ value }) => {
      setRotationDeg(normalizeAngle(Math.round(value)));
    });
    Animated.timing(spinAnim, {
      toValue: target,
      duration: 2200,
      easing: Easing.inOut(Easing.ease),
      useNativeDriver: true,
    }).start(() => {
      spinAnim.removeListener(subId);
      const norm = normalizeAngle(target);
      continuousDegRef.current = norm;
      spinAnim.setValue(norm);
      setRotationDeg(norm);
      setSpinning360(false);
    });
  }

  useEffect(() => {
    return () => {
      spinAnim.stopAnimation();
    };
  }, [spinAnim]);

  const angleKey = closestAngleKey(rotationDeg);
  const angleMeta = BODY_ANGLES.find((a) => a.key === angleKey) ?? BODY_ANGLES[0]!;

  // Photo correspondant à l'angle si l'utilisateur l'a prise, sinon photo sélectionnée.
  const activePhoto = useMemo(() => {
    const byAngle = photos.find((p) => p.label.toLowerCase().includes(angleMeta.label.toLowerCase()));
    if (byAngle) return byAngle;
    return photos.find((p) => p.fileId === selectedPersonFileId) ?? photos[0] ?? null;
  }, [angleMeta.label, photos, selectedPersonFileId]);

  const frontPhoto = useMemo(
    () => photos.find((p) => p.label.toLowerCase().includes('face')) ?? photos.find((p) => p.fileId === selectedPersonFileId) ?? photos[0] ?? null,
    [photos, selectedPersonFileId]
  );

  const backPhoto = useMemo(
    () => photos.find((p) => p.label.toLowerCase().includes('dos')) ?? null,
    [photos]
  );

  const usingAngleSpecificPhoto = useMemo(
    () => Boolean(photos.find((p) => p.label.toLowerCase().includes(angleMeta.label.toLowerCase()))),
    [angleMeta.label, photos]
  );

  // Interpolation 360° complète pour les faces avant (0°..360°) et arrière (180°..540°).
  const frontRotateY = useMemo(
    () =>
      spinAnim.interpolate({
        inputRange: [-3600, 3600],
        outputRange: ['-3600deg', '3600deg'],
      }),
    [spinAnim]
  );
  const backRotateY = useMemo(
    () =>
      spinAnim.interpolate({
        inputRange: [-3600, 3600],
        outputRange: ['-3420deg', '3780deg'],
      }),
    [spinAnim]
  );
  const turntableRotateZ = useMemo(
    () =>
      spinAnim.interpolate({
        inputRange: [-3600, 3600],
        outputRange: ['-3600deg', '3600deg'],
      }),
    [spinAnim]
  );
  const isEdgeOnRest = !spinning360 && !usingAngleSpecificPhoto && (rotationDeg === 90 || rotationDeg === 270);
  const edgeOnDisplayDeg = rotationDeg === 90 ? '68deg' : '-68deg';

  const currentZone = BODY_ZONES.find((z) => z.id === activeZone) ?? BODY_ZONES[0]!;

  const selectedGarments = useMemo(
    () => garments.filter((g) => selectedGarmentIds.includes(g.id)),
    [garments, selectedGarmentIds]
  );

  const matchingGarmentsForZone = useMemo(() => {
    if (showAllGarments) return garments;
    return garments.filter((g) => {
      const slotMatch = currentZone.slots.includes(g.slot);
      const nameLower = `${g.name} ${g.category} ${g.type ?? ''}`.toLowerCase();
      const kwMatch = currentZone.keywords.some((kw) => nameLower.includes(kw));
      return slotMatch || kwMatch;
    });
  }, [currentZone, garments, showAllGarments]);

  function equippedLabelForZone(zone: ZoneConfig): string | null {
    const g = selectedGarments.find((item) => {
      const nameLower = `${item.name} ${item.category} ${item.type ?? ''}`.toLowerCase();
      return zone.slots.includes(item.slot) || zone.keywords.some((kw) => nameLower.includes(kw));
    });
    if (g) return g.name;
    return zoneIdeas[zone.id] ?? null;
  }

  function handleSelectArrowZone(zoneId: BodyZoneId) {
    setActiveZone(zoneId);
    setAiReply(null);
    setGenerateError(null);
  }

  async function handleGenerateStyleForZone(promptOverride?: string) {
    const idea = (promptOverride ?? customIdea).trim();
    if (!idea) return;
    setZoneIdeas((prev) => ({ ...prev, [activeZone]: idea }));
    setCustomIdea(idea);
    setGeneratingIdea(true);
    setGenerateError(null);
    setAiReply(null);
    try {
      const prompt = `Pour ma zone « ${currentZone.shortLabel} » (angle ${angleMeta.label}), je veux essayer : « ${idea} ». Propose-moi une tenue complète harmonieuse avec mes pièces disponibles ou des conseils précis.`;
      const res = await apiRequest<{ message: { content: string } }>('/stylist/messages', {
        method: 'POST',
        body: { content: prompt },
      });
      setAiReply(res.message.content);
    } catch (err) {
      setGenerateError(errorMessage(err));
    } finally {
      setGeneratingIdea(false);
    }
  }

  return (
    <Card style={styles.root}>
      <Row style={styles.headerRow} gap={SPACING.sm}>
        <View style={{ flex: 1, gap: 2 }}>
          <Eyebrow>ATELIER INTERACTIF · CORPS ENTIER 360°</Eyebrow>
          <Txt variant="h2">Touchez une flèche pour habiller chaque zone</Txt>
        </View>
        <Badge label={`${rotationDeg}° · ${angleMeta.label}`} tone="accent" />
      </Row>

      <Row gap={6} style={[styles.privacyPill, { borderColor: colors.accentBorder, backgroundColor: colors.accentSoft }]}>
        <Lock size={13} color={colors.accent} />
        <Txt variant="caption" color={colors.accent} style={{ flexShrink: 1 }}>
          Tout est chiffré de bout en bout · Vos clichés restent privés sur votre compte
        </Txt>
      </Row>

      {/* Si pas de photo perso encore, bascule rapide modèle Femme/Homme + bouton photo guidée */}
      {!activePhoto ? (
        <Row style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: SPACING.xs }}>
          <Row gap={6}>
            <Pressable
              accessibilityRole="button"
              onPress={() => setDemoGender('woman')}
              style={[
                styles.smallChip,
                {
                  borderColor: demoGender === 'woman' ? colors.accent : colors.border,
                  backgroundColor: demoGender === 'woman' ? colors.accentSoft : colors.surfaceAlt,
                },
              ]}
            >
              <Txt variant="caption" color={demoGender === 'woman' ? colors.accent : colors.textMuted}>
                Aperçu Femme
              </Txt>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              onPress={() => setDemoGender('man')}
              style={[
                styles.smallChip,
                {
                  borderColor: demoGender === 'man' ? colors.accent : colors.border,
                  backgroundColor: demoGender === 'man' ? colors.accentSoft : colors.surfaceAlt,
                },
              ]}
            >
              <Txt variant="caption" color={demoGender === 'man' ? colors.accent : colors.textMuted}>
                Aperçu Homme
              </Txt>
            </Pressable>
          </Row>
          <Button
            label="Me prendre en photo (tête aux pieds)"
            compact
            onPress={() => onOpenGuidedCamera('front')}
            icon={<Camera size={14} color={colors.onAccent} />}
          />
        </Row>
      ) : null}

      {/* Scène centrale : silhouette / photo rotative 360° + flèches anatomiques + boutons au bout des flèches */}
      <View {...panResponder.panHandlers} style={[styles.stageBox, { borderColor: colors.border, backgroundColor: '#101016' }]}>
        {usingAngleSpecificPhoto && !spinning360 && angleKey !== 'front' && activePhoto ? (
          <View style={styles.bodyTransformWrap}>
            <RemoteImage uri={activePhoto.file.signedUrl} style={styles.bodyPhoto} />
          </View>
        ) : (
          <View style={styles.bodyTransformWrap}>
            {/* Face avant (0°..360°) */}
            <Animated.View
              style={[
                StyleSheet.absoluteFill,
                {
                  backfaceVisibility: 'hidden',
                  transform: [{ perspective: 950 }, { rotateY: isEdgeOnRest ? edgeOnDisplayDeg : frontRotateY }],
                },
              ]}
            >
              {frontPhoto ? (
                <RemoteImage uri={frontPhoto.file.signedUrl} style={styles.bodyPhoto} />
              ) : (
                <Image
                  source={demoGender === 'woman' ? DEMO_WOMAN : DEMO_MAN}
                  style={styles.bodyPhoto}
                  contentFit="contain"
                  accessibilityLabel="Silhouette corps entier interactive face"
                />
              )}
            </Animated.View>

            {/* Face arrière (180°..540°) pour une vraie rotation 360° continue */}
            <Animated.View
              style={[
                StyleSheet.absoluteFill,
                {
                  backfaceVisibility: 'hidden',
                  transform: [
                    { perspective: 950 },
                    { rotateY: isEdgeOnRest ? (rotationDeg === 90 ? '-112deg' : '112deg') : backRotateY },
                  ],
                },
              ]}
            >
              {backPhoto ? (
                <RemoteImage uri={backPhoto.file.signedUrl} style={styles.bodyPhoto} />
              ) : frontPhoto ? (
                <View style={[styles.bodyPhoto, { opacity: 0.72 }]}>
                  <RemoteImage uri={frontPhoto.file.signedUrl} style={styles.bodyPhoto} />
                </View>
              ) : (
                <View style={[styles.bodyPhoto, { opacity: 0.72 }]}>
                  <Image
                    source={demoGender === 'woman' ? DEMO_WOMAN : DEMO_MAN}
                    style={styles.bodyPhoto}
                    contentFit="contain"
                    accessibilityLabel="Silhouette corps entier interactive dos"
                  />
                </View>
              )}
              {!backPhoto ? (
                <View style={styles.backBadge}>
                  <Txt variant="caption" color="#F5F2EC" style={{ fontSize: 11 }}>
                    Vue dos · 180°
                  </Txt>
                </View>
              ) : null}
            </Animated.View>
          </View>
        )}

        {/* Plateau rotatif 360° aux pieds */}
        <View pointerEvents="none" style={styles.turntableWrap}>
          <Animated.View
            style={{
              width: 110,
              height: 110,
              transform: [{ perspective: 600 }, { rotateX: '72deg' }, { rotateZ: turntableRotateZ }],
            }}
          >
            <Svg viewBox="0 0 110 110" width="110" height="110">
              <Ellipse cx="55" cy="55" rx="48" ry="48" stroke="rgba(226, 146, 166, 0.45)" strokeWidth="2.5" strokeDasharray="8 6" fill="none" />
              <Circle cx="55" cy="7" r="5" fill="#E292A6" />
            </Svg>
          </Animated.View>
        </View>

        {/* Flèches SVG pointant vers chaque zone du corps */}
        <View pointerEvents="none" style={StyleSheet.absoluteFill}>
          <Svg viewBox="0 0 320 420" width="100%" height="100%">
            {BODY_ZONES.map((zone) => {
              const isSelected = activeZone === zone.id;
              const isEquipped = Boolean(equippedLabelForZone(zone));
              const strokeColor = isSelected ? '#E292A6' : isEquipped ? '#6FD195' : 'rgba(245, 242, 236, 0.78)';
              return (
                <G key={zone.id}>
                  <Circle
                    cx={zone.anchor.x}
                    cy={zone.anchor.y}
                    r={isSelected ? 6 : 4.5}
                    fill={strokeColor}
                    stroke="#08080B"
                    strokeWidth="1.5"
                  />
                  <Line
                    x1={zone.anchor.x}
                    y1={zone.anchor.y}
                    x2={zone.tip.x}
                    y2={zone.tip.y}
                    stroke={strokeColor}
                    strokeWidth={isSelected ? '2.2' : '1.5'}
                    strokeDasharray={isSelected ? undefined : '4 3'}
                  />
                  <Polygon points={arrowHeadPoints(zone.anchor, zone.tip)} fill={strokeColor} />
                </G>
              );
            })}
          </Svg>
        </View>

        {/* Boutons cliquables placés exactement au bout des flèches */}
        {BODY_ZONES.map((zone) => {
          const isSelected = activeZone === zone.id;
          const equipped = equippedLabelForZone(zone);
          return (
            <Pressable
              key={zone.id}
              accessibilityRole="button"
              accessibilityState={{ selected: isSelected }}
              accessibilityLabel={`Zone ${zone.shortLabel} : ${equipped ?? zone.arrowTipLabel}`}
              onPress={() => handleSelectArrowZone(zone.id)}
              style={[
                styles.arrowTipButton,
                zone.side === 'left' ? { left: 8 } : { right: 8 },
                { top: `${zone.topPct}%` },
                {
                  backgroundColor: isSelected ? colors.accent : 'rgba(11, 11, 16, 0.9)',
                  borderColor: isSelected ? colors.accent : equipped ? colors.success : colors.accentBorder,
                },
              ]}
            >
              {equipped ? (
                <Check size={11} color={isSelected ? colors.onAccent : colors.success} />
              ) : (
                <Sparkles size={11} color={isSelected ? colors.onAccent : colors.accent} />
              )}
              <Txt
                variant="caption"
                color={isSelected ? colors.onAccent : '#F5F2EC'}
                numberOfLines={1}
                style={styles.arrowTipText}
              >
                {equipped ? `${zone.shortLabel} · ${equipped}` : zone.arrowTipLabel}
              </Txt>
            </Pressable>
          );
        })}
      </View>

      {/* Contrôles pour faire tourner le corps */}
      <View style={{ gap: 8 }}>
        <Row style={{ justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 6 }}>
          <Txt variant="caption" color={colors.textMuted}>
            Faites glisser la silhouette ou tournez par angle :
          </Txt>
          <Row gap={6} style={{ flexWrap: 'wrap' }}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Tourner le corps à gauche"
              onPress={() => rotateBy(-45)}
              style={[styles.rotateBtn, { borderColor: colors.border, backgroundColor: colors.surfaceAlt }]}
            >
              <RotateCcw size={13} color={colors.accent} />
              <Txt variant="caption" color={colors.text}>
                -45°
              </Txt>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Faire un tour complet à 360°"
              onPress={triggerFull360Spin}
              style={[styles.rotateBtn, { borderColor: colors.accentBorder, backgroundColor: colors.accentSoft }]}
            >
              <RotateCw size={13} color={colors.accent} />
              <Txt variant="caption" color={colors.accent}>
                {spinning360 ? 'Rotation…' : 'Tourner 360°'}
              </Txt>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Tourner le corps à droite"
              onPress={() => rotateBy(45)}
              style={[styles.rotateBtn, { borderColor: colors.border, backgroundColor: colors.surfaceAlt }]}
            >
              <Txt variant="caption" color={colors.text}>
                +45°
              </Txt>
              <RotateCw size={13} color={colors.accent} />
            </Pressable>
          </Row>
        </Row>

        <Row gap={6} style={{ flexWrap: 'wrap' }}>
          {BODY_ANGLES.map((item) => {
            const selected = angleKey === item.key;
            const hasPhoto = photos.some((p) => p.label.toLowerCase().includes(item.label.toLowerCase()));
            return (
              <Pressable
                key={item.key}
                accessibilityRole="button"
                accessibilityState={{ selected }}
                onPress={() => rotateToPreset(item.degrees)}
                style={[
                  styles.smallChip,
                  {
                    borderColor: selected ? colors.accent : colors.border,
                    backgroundColor: selected ? colors.accentSoft : colors.surfaceAlt,
                  },
                ]}
              >
                <Txt variant="caption" color={selected ? colors.accent : colors.textMuted}>
                  {`${item.label} (${item.degrees}°)${hasPhoto ? ' ✓' : ''}`}
                </Txt>
              </Pressable>
            );
          })}
          {!usingAngleSpecificPhoto && angleKey !== 'front' ? (
            <Pressable
              accessibilityRole="button"
              onPress={() => onOpenGuidedCamera(angleKey)}
              style={[styles.smallChip, { borderColor: colors.accentBorder, backgroundColor: colors.accentSoft }]}
            >
              <Txt variant="caption" color={colors.accent}>
                {`+ Prendre ma photo (${angleMeta.label})`}
              </Txt>
            </Pressable>
          ) : null}
        </Row>
      </View>

      {/* Panneau d'action ouvert au bout de la flèche sélectionnée */}
      <View style={[styles.zonePanel, { borderColor: colors.accentBorder, backgroundColor: colors.surfaceAlt }]}>
        <Row style={{ justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 6 }}>
          <View style={{ flex: 1, gap: 2 }}>
            <Txt variant="label" color={colors.accent}>
              {currentZone.title}
            </Txt>
            <Txt variant="caption" color={colors.textMuted}>
              {currentZone.description}
            </Txt>
          </View>
          <Badge label={`Zone : ${currentZone.shortLabel}`} tone="accent" />
        </Row>

        {/* 3 modes clairs & engageants : Choisir / Générer / Habillé */}
        <Row gap={6} style={{ flexWrap: 'wrap' }}>
          {(
            [
              { key: 'choose', label: 'Choisir', sub: 'Mon dressing' },
              { key: 'generate', label: 'Générer', sub: 'Idée IA' },
              { key: 'dressed', label: 'Habillé', sub: 'Essayer sur moi' },
            ] as const
          ).map((mode) => {
            const active = actionMode === mode.key;
            return (
              <Pressable
                key={mode.key}
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
                onPress={() => setActionMode(mode.key)}
                style={[
                  styles.modeBtn,
                  {
                    borderColor: active ? colors.accent : colors.border,
                    backgroundColor: active ? colors.accent : colors.surface,
                  },
                ]}
              >
                <Txt variant="label" color={active ? colors.onAccent : colors.text}>
                  {mode.label}
                </Txt>
                <Txt variant="caption" color={active ? colors.onAccent : colors.textMuted} style={{ fontSize: 11 }}>
                  {mode.sub}
                </Txt>
              </Pressable>
            );
          })}
        </Row>

        {actionMode === 'choose' ? (
          <View style={{ gap: 8 }}>
            <Row style={{ justifyContent: 'space-between', alignItems: 'center' }}>
              <Txt variant="caption" color={colors.textMuted}>
                Touchez une pièce pour l’ajouter à votre silhouette :
              </Txt>
              <Pressable onPress={() => setShowAllGarments((v) => !v)}>
                <Txt variant="caption" color={colors.accent}>
                  {showAllGarments ? 'Filtrer la zone' : 'Voir tout'}
                </Txt>
              </Pressable>
            </Row>

            {matchingGarmentsForZone.length ? (
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
                {matchingGarmentsForZone.map((g) => {
                  const isPicked = selectedGarmentIds.includes(g.id);
                  return (
                    <Pressable
                      key={g.id}
                      accessibilityRole="button"
                      accessibilityLabel={`Habiller ${currentZone.shortLabel} avec ${g.name}`}
                      accessibilityState={{ selected: isPicked }}
                      onPress={() => onToggleGarment(g.id)}
                      style={[
                        styles.garmentChip,
                        {
                          borderColor: isPicked ? colors.accent : colors.border,
                          backgroundColor: isPicked ? colors.accentSoft : colors.surface,
                        },
                      ]}
                    >
                      <RemoteImage uri={g.signedUrl} style={styles.garmentThumb} />
                      <Txt variant="caption" numberOfLines={1} style={{ maxWidth: 84 }}>
                        {g.name}
                      </Txt>
                      {isPicked ? <Badge label="Porté" tone="success" /> : null}
                    </Pressable>
                  );
                })}
              </ScrollView>
            ) : (
              <Button
                label={`Ajouter une pièce (${currentZone.shortLabel})`}
                variant="secondary"
                compact
                onPress={onAddGarment}
                icon={<Plus size={14} color={colors.text} />}
              />
            )}
          </View>
        ) : null}

        {actionMode === 'generate' ? (
          <View style={{ gap: 8 }}>
            <Txt variant="caption" color={colors.textMuted}>
              Choisissez une envie ou décrivez ce que vous voulez voir sur cette zone :
            </Txt>
            <Row gap={6} style={{ flexWrap: 'wrap' }}>
              {currentZone.presets.map((preset) => (
                <Pressable
                  key={preset}
                  accessibilityRole="button"
                  accessibilityLabel={`Idée : ${preset}`}
                  onPress={() => {
                    setCustomIdea(preset);
                    setZoneIdeas((prev) => ({ ...prev, [activeZone]: preset }));
                  }}
                  style={[
                    styles.smallChip,
                    {
                      borderColor: customIdea === preset ? colors.accent : colors.border,
                      backgroundColor: customIdea === preset ? colors.accentSoft : colors.surface,
                    },
                  ]}
                >
                  <Txt variant="caption" color={customIdea === preset ? colors.accent : colors.text}>
                    {preset}
                  </Txt>
                </Pressable>
              ))}
            </Row>

            <TextInput
              value={customIdea}
              onChangeText={setCustomIdea}
              placeholder={`Ex. ${currentZone.presets[0]}…`}
              placeholderTextColor={colors.textMuted}
              style={[
                styles.ideaInput,
                { color: colors.text, borderColor: colors.border, backgroundColor: colors.surface },
              ]}
            />

            <Button
              label="Créer mon idée sur mesure avec l’IA"
              loading={generatingIdea}
              disabled={!customIdea.trim()}
              onPress={() => void handleGenerateStyleForZone()}
              icon={<Sparkles size={16} color={colors.onAccent} />}
            />

            {generateError ? (
              <Txt variant="caption" color={colors.danger}>
                {generateError}
              </Txt>
            ) : null}
            {aiReply ? (
              <Card style={{ gap: 4 }}>
                <Txt variant="label" color={colors.accent}>
                  Suggestion Styliste DRESSIA
                </Txt>
                <Txt variant="body" color={colors.textMuted}>
                  {aiReply}
                </Txt>
              </Card>
            ) : null}
          </View>
        ) : null}

        {actionMode === 'dressed' ? (
          <View style={{ gap: 8 }}>
            <Row gap={6} style={{ alignItems: 'center' }}>
              <Shirt size={15} color={colors.accent} />
              <Txt variant="label">
                {selectedGarmentIds.length > 0
                  ? `${selectedGarmentIds.length} pièce${selectedGarmentIds.length > 1 ? 's' : ''} prête${selectedGarmentIds.length > 1 ? 's' : ''} à habiller votre silhouette`
                  : 'Sélectionnez au moins 1 pièce dans « Choisir » pour lancer l’essayage'}
              </Txt>
            </Row>

            {selectedGarmentIds.length > 0 ? (
              <Button
                label="Habiller ma silhouette maintenant"
                loading={launching}
                disabled={!tryOnAvailable || !activePhoto}
                onPress={onLaunchTryOn}
                icon={<WandSparkles size={16} color={colors.onAccent} />}
              />
            ) : (
              <Button
                label="Choisir une pièce à essayer"
                variant="secondary"
                onPress={() => setActionMode('choose')}
              />
            )}

            {!activePhoto ? (
              <Button
                label="Prendre ma photo (tête aux pieds)"
                variant="ghost"
                compact
                onPress={() => onOpenGuidedCamera('front')}
                icon={<Camera size={14} color={colors.accent} />}
              />
            ) : null}
          </View>
        ) : null}
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  root: {
    gap: 12,
  },
  headerRow: {
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    flexWrap: 'wrap',
  },
  privacyPill: {
    alignItems: 'center',
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: RADIUS.sm,
    borderWidth: 1,
  },
  stageBox: {
    width: '100%',
    maxWidth: 420,
    aspectRatio: 3 / 4,
    alignSelf: 'center',
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    overflow: 'hidden',
    position: 'relative',
  },
  bodyTransformWrap: {
    width: '100%',
    height: '100%',
    position: 'relative',
  },
  bodyPhoto: {
    width: '100%',
    height: '100%',
  },
  backBadge: {
    position: 'absolute',
    top: 10,
    alignSelf: 'center',
    backgroundColor: 'rgba(8, 8, 11, 0.78)',
    paddingHorizontal: 10,
    paddingVertical: 3,
    borderRadius: RADIUS.pill,
  },
  turntableWrap: {
    position: 'absolute',
    bottom: -14,
    left: 0,
    right: 0,
    alignItems: 'center',
    justifyContent: 'center',
  },
  arrowTipButton: {
    position: 'absolute',
    maxWidth: '46%',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: RADIUS.pill,
    borderWidth: 1.2,
  },
  arrowTipText: {
    fontSize: 11,
  },
  rotateBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: RADIUS.pill,
    borderWidth: 1,
  },
  smallChip: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: RADIUS.pill,
    borderWidth: 1,
  },
  zonePanel: {
    borderRadius: RADIUS.md,
    borderWidth: 1,
    padding: 12,
    gap: 10,
  },
  modeBtn: {
    flex: 1,
    minWidth: 92,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: RADIUS.sm,
    borderWidth: 1,
    alignItems: 'center',
    gap: 1,
  },
  garmentChip: {
    width: 96,
    padding: 6,
    borderRadius: RADIUS.sm,
    borderWidth: 1,
    alignItems: 'center',
    gap: 4,
  },
  garmentThumb: {
    width: 78,
    height: 96,
    borderRadius: RADIUS.sm,
  },
  ideaInput: {
    borderWidth: 1,
    borderRadius: RADIUS.sm,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 16,
  },
});
