import { Camera, Check, Lock, Plus, Shirt, Sparkles, WandSparkles } from 'lucide-react-native';
import { useEffect, useMemo, useRef, useState } from 'react';
import { PanResponder, Pressable, ScrollView, StyleSheet, TextInput, View } from 'react-native';
import Svg, { Circle, G, Line, Polygon } from 'react-native-svg';
import { apiRequest, errorMessage } from '../api/client';
import type { Garment, PersonPhoto } from '../api/types';
import { useTheme } from '../theme/ThemeProvider';
import { RADIUS, SPACING } from '../theme/tokens';
import { Body3DViewport, type Equipped3DClothing } from './Body3DViewport';
import { BODY_ANGLES, type BodyAngleKey } from './GuidedFullBodyCameraModal';
import { RemoteImage } from './garment';
import { RotationRoulette } from './RotationRoulette';
import { Badge, Button, Card, Eyebrow, Row, Txt } from './ui';

export type BodyZoneId = 'head' | 'neck' | 'torso' | 'legs' | 'feet';
export type ZoneActionMode = 'choose' | 'generate' | 'dressed';

const SKIN_TONES = [
  { id: 'light', label: 'Claire', hex: '#E8C1A8' },
  { id: 'tan', label: 'Dorée', hex: '#D5A17E' },
  { id: 'amber', label: 'Ambrée', hex: '#9C6445' },
  { id: 'deep', label: 'Ébène', hex: '#5E3824' },
] as const;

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
    anchor: { x: 160, y: 48 },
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
    anchor: { x: 162, y: 158 },
    tip: { x: 232, y: 158 },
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
    anchor: { x: 156, y: 260 },
    tip: { x: 86, y: 260 },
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
    anchor: { x: 160, y: 366 },
    tip: { x: 232, y: 356 },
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
  const mod = Math.round(deg) % 360;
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

function garmentMatchesZone(garment: Garment, zone: ZoneConfig): boolean {
  const nameLower = `${garment.name} ${garment.category} ${garment.type ?? ''}`.toLowerCase();
  const kwMatch = zone.keywords.some((kw) => nameLower.includes(kw));
  if (kwMatch) return true;
  if (zone.id === 'head' || zone.id === 'neck') return garment.slot === 'accessory' && zone.id === 'head';
  return zone.slots.includes(garment.slot);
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
  const spinTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const [viewMode, setViewMode] = useState<'3d' | 'photo'>('3d');
  const [morphology, setMorphology] = useState<'woman' | 'man'>('woman');
  const [skinToneId, setSkinToneId] = useState<(typeof SKIN_TONES)[number]['id']>('tan');

  const [activeZone, setActiveZone] = useState<BodyZoneId>('head');
  const [actionMode, setActionMode] = useState<ZoneActionMode>('choose');
  const [showAllGarments, setShowAllGarments] = useState(false);
  const [customIdea, setCustomIdea] = useState('');
  const [zoneIdeas, setZoneIdeas] = useState<Partial<Record<BodyZoneId, string>>>({});
  const [aiReply, setAiReply] = useState<string | null>(null);
  const [generatingIdea, setGeneratingIdea] = useState(false);
  const [generateError, setGenerateError] = useState<string | null>(null);

  const dragStartDeg = useRef(0);
  const rotationRef = useRef(0);
  rotationRef.current = rotationDeg;

  function stopSpin() {
    if (spinTimerRef.current) {
      clearInterval(spinTimerRef.current);
      spinTimerRef.current = null;
    }
    setSpinning360(false);
  }

  useEffect(() => stopSpin, []);

  const panResponder = useRef(
    PanResponder.create({
      onMoveShouldSetPanResponder: (_evt, gesture) => Math.abs(gesture.dx) > 8 && Math.abs(gesture.dy) < 25,
      onPanResponderGrant: () => {
        stopSpin();
        dragStartDeg.current = rotationRef.current;
      },
      onPanResponderMove: (_evt, gesture) => {
        setRotationDeg(normalizeAngle(dragStartDeg.current + gesture.dx * 1.1));
      },
    })
  ).current;

  function setAngle(deg: number) {
    stopSpin();
    setRotationDeg(normalizeAngle(deg));
  }

  function rotateBy(delta: number) {
    stopSpin();
    setRotationDeg((prev) => normalizeAngle(prev + delta));
  }

  function triggerFull360Spin() {
    stopSpin();
    setSpinning360(true);
    let steps = 0;
    const totalSteps = 60;
    const startDeg = rotationRef.current;
    spinTimerRef.current = setInterval(() => {
      steps += 1;
      setRotationDeg(normalizeAngle(startDeg + (steps / totalSteps) * 360));
      if (steps >= totalSteps) {
        stopSpin();
      }
    }, 36);
  }

  const angleKey = closestAngleKey(rotationDeg);
  const angleMeta = BODY_ANGLES.find((a) => a.key === angleKey) ?? BODY_ANGLES[0]!;

  const activePhoto = useMemo(() => {
    const byAngle = photos.find((p) => p.label.toLowerCase().includes(angleMeta.label.toLowerCase()));
    if (byAngle) return byAngle;
    return photos.find((p) => p.fileId === selectedPersonFileId) ?? photos[0] ?? null;
  }, [angleMeta.label, photos, selectedPersonFileId]);

  const currentZone = BODY_ZONES.find((z) => z.id === activeZone) ?? BODY_ZONES[0]!;
  const skinToneHex = (SKIN_TONES.find((s) => s.id === skinToneId) ?? SKIN_TONES[1]).hex;

  const selectedGarments = useMemo(
    () => garments.filter((g) => selectedGarmentIds.includes(g.id)),
    [garments, selectedGarmentIds]
  );

  // Construire les vêtements 3D portés sur le mannequin 3D selon les choix / idées
  const equipped3D = useMemo<Equipped3DClothing>(() => {
    const out: Equipped3DClothing = {};
    for (const zone of BODY_ZONES) {
      const g = selectedGarments.find((item) => garmentMatchesZone(item, zone));
      if (g) {
        out[zone.id] = { label: g.name, colorHex: g.colorHex };
      } else if (zoneIdeas[zone.id]) {
        out[zone.id] = { label: zoneIdeas[zone.id]!, colorHex: null };
      }
    }
    return out;
  }, [selectedGarments, zoneIdeas]);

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
    return equipped3D[zone.id]?.label ?? null;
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
          <Eyebrow>ATELIER 3D INTERACTIF · 360°</Eyebrow>
          <Txt variant="h2">Tournez votre corps en 3D et habillez chaque zone</Txt>
        </View>
        <Badge label={`${rotationDeg}° · ${angleMeta.label}`} tone="accent" />
      </Row>

      <Row gap={6} style={[styles.privacyPill, { borderColor: colors.accentBorder, backgroundColor: colors.accentSoft }]}>
        <Lock size={13} color={colors.accent} />
        <Txt variant="caption" color={colors.accent} style={{ flexShrink: 1 }}>
          Tout est chiffré de bout en bout · Vos clichés restent privés sur votre compte
        </Txt>
      </Row>

      {/* Sélecteur Vue 3D réelle vs Ma photo 2D + Morphologie & Carnation */}
      <View style={{ gap: 8 }}>
        <Row style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 6 }}>
          <Row gap={6}>
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ selected: viewMode === '3d' }}
              onPress={() => setViewMode('3d')}
              style={[
                styles.smallChip,
                {
                  borderColor: viewMode === '3d' ? colors.accent : colors.border,
                  backgroundColor: viewMode === '3d' ? colors.accentSoft : colors.surfaceAlt,
                },
              ]}
            >
              <Txt variant="caption" color={viewMode === '3d' ? colors.accent : colors.textMuted}>
                Corps 3D (360°)
              </Txt>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ selected: viewMode === 'photo' }}
              onPress={() => setViewMode('photo')}
              style={[
                styles.smallChip,
                {
                  borderColor: viewMode === 'photo' ? colors.accent : colors.border,
                  backgroundColor: viewMode === 'photo' ? colors.accentSoft : colors.surfaceAlt,
                },
              ]}
            >
              <Txt variant="caption" color={viewMode === 'photo' ? colors.accent : colors.textMuted}>
                {activePhoto ? 'Ma photo réelle' : 'Ajouter ma photo'}
              </Txt>
            </Pressable>
          </Row>

          {viewMode === '3d' ? (
            <Row gap={6}>
              <Pressable
                accessibilityRole="button"
                onPress={() => setMorphology('woman')}
                style={[
                  styles.smallChip,
                  {
                    borderColor: morphology === 'woman' ? colors.accent : colors.border,
                    backgroundColor: morphology === 'woman' ? colors.accentSoft : colors.surfaceAlt,
                  },
                ]}
              >
                <Txt variant="caption" color={morphology === 'woman' ? colors.accent : colors.textMuted}>
                  Femme
                </Txt>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                onPress={() => setMorphology('man')}
                style={[
                  styles.smallChip,
                  {
                    borderColor: morphology === 'man' ? colors.accent : colors.border,
                    backgroundColor: morphology === 'man' ? colors.accentSoft : colors.surfaceAlt,
                  },
                ]}
              >
                <Txt variant="caption" color={morphology === 'man' ? colors.accent : colors.textMuted}>
                  Homme
                </Txt>
              </Pressable>
            </Row>
          ) : null}
        </Row>

        {viewMode === '3d' ? (
          <Row gap={6} style={{ alignItems: 'center', flexWrap: 'wrap' }}>
            <Txt variant="caption" color={colors.textMuted}>
              Carnation :
            </Txt>
            {SKIN_TONES.map((tone) => {
              const selected = skinToneId === tone.id;
              return (
                <Pressable
                  key={tone.id}
                  accessibilityRole="button"
                  accessibilityLabel={`Carnation ${tone.label}`}
                  accessibilityState={{ selected }}
                  onPress={() => setSkinToneId(tone.id)}
                  style={[
                    styles.toneDotWrap,
                    {
                      borderColor: selected ? colors.accent : colors.border,
                    },
                  ]}
                >
                  <View style={[styles.toneDot, { backgroundColor: tone.hex }]} />
                </Pressable>
              );
            })}
          </Row>
        ) : null}
      </View>

      {/* Scène centrale : vrai modèle 3D WebGL (ou photo réelle) + flèches interactives */}
      <View {...panResponder.panHandlers} style={[styles.stageBox, { borderColor: colors.border, backgroundColor: '#101016' }]}>
        {viewMode === '3d' ? (
          <Body3DViewport
            rotationDeg={rotationDeg}
            morphology={morphology}
            skinToneHex={skinToneHex}
            equipped={equipped3D}
          />
        ) : activePhoto ? (
          <RemoteImage uri={activePhoto.file.signedUrl} style={styles.bodyPhoto} />
        ) : (
          <View style={styles.emptyPhotoCenter}>
            <Camera size={32} color={colors.accent} />
            <Txt variant="label" color="#F5F2EC" style={{ textAlign: 'center' }}>
              Prenez votre photo pour le rendu IA final
            </Txt>
            <Button
              label="Me prendre en photo (tête aux pieds)"
              compact
              onPress={() => onOpenGuidedCamera('front')}
              icon={<Camera size={14} color={colors.onAccent} />}
            />
          </View>
        )}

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

      {/* Roulette circulaire interactive 360° pour faire tourner le corps en 3D */}
      <RotationRoulette
        rotationDeg={rotationDeg}
        angleLabel={angleMeta.label}
        spinning360={spinning360}
        onChangeDeg={setAngle}
        onRotateBy={rotateBy}
        onTriggerSpin360={triggerFull360Spin}
      />

      <Txt variant="caption" color={colors.textMuted}>
        Astuce : votre mannequin 3D s’habille en direct à 360° dès que vous choisissez ou générez une pièce ; le bouton « Habiller ma silhouette maintenant » applique ensuite les vêtements sur votre vraie photo par IA.
      </Txt>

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
                Touchez une pièce pour l’ajouter à votre silhouette 3D :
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
  toneDotWrap: {
    width: 26,
    height: 26,
    borderRadius: 13,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  toneDot: {
    width: 18,
    height: 18,
    borderRadius: 9,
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
  bodyPhoto: {
    width: '100%',
    height: '100%',
  },
  emptyPhotoCenter: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 20,
    gap: 10,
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
