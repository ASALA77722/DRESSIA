import { Image } from 'expo-image';
import { Camera, Check, Lock, RefreshCw, Timer, Upload, X } from 'lucide-react-native';
import { createElement, useEffect, useRef, useState } from 'react';
import { Modal, Platform, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import Svg, { Circle, Ellipse, Line, Path } from 'react-native-svg';
import { useTheme } from '../theme/ThemeProvider';
import { RADIUS, SPACING } from '../theme/tokens';
import type { PickedImage } from '../utils/picker';
import { pickImage } from '../utils/picker';
import { Badge, Button, Card, Eyebrow, Row, Txt } from './ui';

export type BodyAngleKey = 'front' | 'right' | 'back' | 'left';

export const BODY_ANGLES: Array<{ key: BodyAngleKey; label: string; degrees: number }> = [
  { key: 'front', label: 'Face', degrees: 0 },
  { key: 'right', label: 'Profil droit', degrees: 90 },
  { key: 'back', label: 'Dos', degrees: 180 },
  { key: 'left', label: 'Profil gauche', degrees: 270 },
];

const TIMER_OPTIONS = [0, 3, 5, 10] as const;

interface GuidedFullBodyCameraModalProps {
  visible: boolean;
  initialAngle?: BodyAngleKey;
  onClose: () => void;
  onCaptured: (asset: PickedImage, angle: BodyAngleKey) => Promise<void> | void;
  onPickFromLibrary: () => Promise<void> | void;
}

export function GuidedFullBodyCameraModal({
  visible,
  initialAngle = 'front',
  onClose,
  onCaptured,
  onPickFromLibrary,
}: GuidedFullBodyCameraModalProps) {
  const { colors } = useTheme();
  const [angle, setAngle] = useState<BodyAngleKey>(initialAngle);
  const [timerSec, setTimerSec] = useState<number>(5);
  const [countdown, setCountdown] = useState<number | null>(null);
  const [facing, setFacing] = useState<'user' | 'environment'>('user');
  const [cameraState, setCameraState] = useState<'idle' | 'ready' | 'unavailable'>('idle');
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [previewAsset, setPreviewAsset] = useState<PickedImage | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  useEffect(() => {
    setAngle(initialAngle);
  }, [initialAngle, visible]);

  useEffect(() => {
    if (!visible) {
      setCountdown(null);
      setPreviewAsset(null);
      setCameraError(null);
      stopStream();
      return;
    }

    if (Platform.OS !== 'web' || typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      setCameraState('unavailable');
      return;
    }

    let cancelled = false;
    setCameraState('idle');
    setCameraError(null);

    void (async () => {
      try {
        stopStream();
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: facing, width: { ideal: 1080 }, height: { ideal: 1440 } },
          audio: false,
        });
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play().catch(() => undefined);
        }
        setCameraState('ready');
      } catch {
        if (!cancelled) {
          setCameraState('unavailable');
          setCameraError('Caméra en direct indisponible ou refusée : utilisez l’appareil photo du téléphone ou importez un cliché.');
        }
      }
    })();

    return () => {
      cancelled = true;
      stopStream();
    };
  }, [visible, facing]);

  function stopStream() {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
  }

  useEffect(() => {
    if (countdown === null) return;
    if (countdown <= 0) {
      setCountdown(null);
      captureWebFrame();
      return;
    }
    const id = setTimeout(() => setCountdown((c) => (c === null ? null : c - 1)), 1000);
    return () => clearTimeout(id);
  }, [countdown]);

  function captureWebFrame() {
    if (Platform.OS !== 'web' || !videoRef.current || typeof document === 'undefined') return;
    const video = videoRef.current;
    const width = video.videoWidth || 720;
    const height = video.videoHeight || 960;
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    if (facing === 'user') {
      ctx.translate(width, 0);
      ctx.scale(-1, 1);
    }
    ctx.drawImage(video, 0, 0, width, height);
    const uri = canvas.toDataURL('image/jpeg', 0.9);
    setPreviewAsset({
      uri,
      width,
      height,
      fileName: `corps-${angle}.jpg`,
      mimeType: 'image/jpeg',
    } as PickedImage);
  }

  function handleStartCapture() {
    if (cameraState !== 'ready') {
      void handleSystemCamera();
      return;
    }
    if (timerSec === 0) {
      captureWebFrame();
    } else {
      setCountdown(timerSec);
    }
  }

  async function handleSystemCamera() {
    try {
      const asset = await pickImage('camera');
      if (!asset) return;
      setSubmitting(true);
      await onCaptured(asset, angle);
      onClose();
    } catch (err) {
      setCameraError(err instanceof Error ? err.message : 'Impossible d’ouvrir l’appareil photo.');
    } finally {
      setSubmitting(false);
    }
  }

  async function confirmCapturedPreview() {
    if (!previewAsset) return;
    setSubmitting(true);
    try {
      await onCaptured(previewAsset, angle);
      setPreviewAsset(null);
      onClose();
    } finally {
      setSubmitting(false);
    }
  }

  const currentAngleMeta = BODY_ANGLES.find((a) => a.key === angle) ?? BODY_ANGLES[0]!;

  return (
    <Modal visible={visible} animationType="slide" presentationStyle="fullScreen" onRequestClose={onClose}>
      <View style={[styles.backdrop, { backgroundColor: colors.background }]}>
        <ScrollView contentContainerStyle={styles.scrollContent} showsVerticalScrollIndicator={false}>
          <Row style={styles.topBar}>
            <View style={{ flex: 1, gap: 2 }}>
              <Eyebrow>CAPTURE GUIDÉE · CORPS ENTIER</Eyebrow>
              <Txt variant="h2">Prenez-vous de la tête aux pieds</Txt>
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Fermer la caméra guidée"
              onPress={onClose}
              style={[styles.iconBtn, { borderColor: colors.border, backgroundColor: colors.surface }]}
            >
              <X size={18} color={colors.text} />
            </Pressable>
          </Row>

          {/* Bannière de confidentialité explicite demandée */}
          <Card variant="accent" style={styles.privacyBanner}>
            <Row gap={SPACING.sm} style={{ alignItems: 'center' }}>
              <View style={[styles.lockCircle, { backgroundColor: colors.accentSoft, borderColor: colors.accentBorder }]}>
                <Lock size={16} color={colors.accent} />
              </View>
              <View style={{ flex: 1, gap: 2 }}>
                <Txt variant="label" color={colors.accent}>
                  Tout est chiffré de bout en bout
                </Txt>
                <Txt variant="caption" color={colors.textMuted}>
                  Vos photos restent strictement privées, transférées de manière chiffrée et ne sont jamais publiées.
                </Txt>
              </View>
            </Row>
          </Card>

          {/* Instructions de placement */}
          <View style={styles.tipsRow}>
            <Badge label="1. Reculez à ~2 m de la caméra" tone="accent" />
            <Badge label="2. Tête et pieds bien visibles" tone="neutral" />
            <Badge label="3. Bras légèrement écartés" tone="neutral" />
          </View>

          {/* Choix de l'angle pour pouvoir faire tourner son corps ensuite */}
          <Row gap={SPACING.xs} style={{ flexWrap: 'wrap' }}>
            {BODY_ANGLES.map((item) => {
              const selected = angle === item.key;
              return (
                <Pressable
                  key={item.key}
                  accessibilityRole="button"
                  accessibilityState={{ selected }}
                  onPress={() => setAngle(item.key)}
                  style={[
                    styles.pillChip,
                    {
                      borderColor: selected ? colors.accent : colors.border,
                      backgroundColor: selected ? colors.accentSoft : colors.surface,
                    },
                  ]}
                >
                  <Txt variant="caption" color={selected ? colors.accent : colors.textMuted}>
                    {`${item.label} (${item.degrees}°)`}
                  </Txt>
                </Pressable>
              );
            })}
          </Row>

          {/* Zone caméra / aperçu avec silhouette tête-aux-pieds */}
          <View style={[styles.viewport, { borderColor: colors.accentBorder, backgroundColor: '#0C0C10' }]}>
            {previewAsset ? (
              <Image source={{ uri: previewAsset.uri }} style={styles.fullMedia} contentFit="contain" />
            ) : Platform.OS === 'web' && cameraState !== 'unavailable' ? (
              <View style={styles.fullMedia}>
                {createElement('video', {
                  ref: videoRef,
                  autoPlay: true,
                  playsInline: true,
                  muted: true,
                  style: {
                    width: '100%',
                    height: '100%',
                    objectFit: 'cover',
                    transform: facing === 'user' ? 'scaleX(-1)' : undefined,
                  },
                })}
              </View>
            ) : (
              <View style={styles.placeholderCenter}>
                <Camera size={34} color={colors.accent} />
                <Txt variant="label" color="#F5F2EC" style={{ textAlign: 'center' }}>
                  Cadrez-vous de la tête aux pieds
                </Txt>
                <Txt variant="caption" color="#B5B2AA" style={{ textAlign: 'center', maxWidth: 260 }}>
                  {cameraError ?? 'Placez votre téléphone à hauteur du buste, reculez de 2 mètres puis lancez le cliché.'}
                </Txt>
              </View>
            )}

            {/* Gabarit SVG tête-aux-pieds superposé tant qu'on n'est pas en révision */}
            {!previewAsset ? (
              <View pointerEvents="none" style={StyleSheet.absoluteFill}>
                <Svg viewBox="0 0 300 400" width="100%" height="100%">
                  {/* Ligne haut de tête */}
                  <Line x1="56" y1="30" x2="244" y2="30" stroke="#E292A6" strokeWidth="1.5" strokeDasharray="6 4" />
                  {/* Silhouette corps entier */}
                  <Circle cx="150" cy="56" r="20" stroke="#E292A6" strokeWidth="1.8" strokeDasharray="5 4" fill="none" />
                  <Path
                    d="M114 96 C114 84 186 84 186 96 L204 178 L188 184 L178 134 L172 224 L184 364 L162 364 L152 246 L148 246 L138 364 L116 364 L128 224 L122 134 L112 184 L96 178 Z"
                    stroke="#E292A6"
                    strokeWidth="1.8"
                    strokeDasharray="6 5"
                    fill="rgba(226, 146, 166, 0.06)"
                  />
                  {/* Ligne pieds */}
                  <Ellipse cx="150" cy="368" rx="48" ry="8" stroke="#E292A6" strokeWidth="1.5" strokeDasharray="5 4" fill="none" />
                  <Line x1="56" y1="378" x2="244" y2="378" stroke="#E292A6" strokeWidth="1.5" strokeDasharray="6 4" />
                </Svg>

                <View style={styles.headGuidePill}>
                  <Txt variant="caption" color="#F5F2EC" style={styles.guideText}>
                    Haut de la tête ici · {currentAngleMeta.label}
                  </Txt>
                </View>

                <View style={styles.feetGuidePill}>
                  <Txt variant="caption" color="#F5F2EC" style={styles.guideText}>
                    Pieds entiers dans le repère (reculez si coupés)
                  </Txt>
                </View>
              </View>
            ) : null}

            {/* Compte à rebours grand format pour s'éloigner de la caméra */}
            {countdown !== null ? (
              <View style={styles.countdownOverlay}>
                <Txt variant="h1" color={colors.accent} style={styles.countdownNumber}>
                  {countdown}
                </Txt>
                <Txt variant="label" color="#F5F2EC">
                  Reculez jusqu’à voir vos pieds et votre tête…
                </Txt>
              </View>
            ) : null}
          </View>

          {previewAsset ? (
            <Card style={{ gap: SPACING.sm }}>
              <Txt variant="label">Votre tête et vos pieds sont-ils bien visibles en entier ?</Txt>
              <Txt variant="caption" color={colors.textMuted}>
                Si vous êtes trop près ou coupé(e), refaites la photo en reculant d’un pas supplémentaire.
              </Txt>
              <Row gap={SPACING.sm}>
                <Button
                  label="Refaire"
                  variant="secondary"
                  onPress={() => setPreviewAsset(null)}
                  style={{ flex: 1 }}
                  icon={<RefreshCw size={16} color={colors.text} />}
                />
                <Button
                  label="Utiliser cette photo"
                  loading={submitting}
                  onPress={() => void confirmCapturedPreview()}
                  style={{ flex: 1.3 }}
                  icon={<Check size={16} color={colors.onAccent} />}
                />
              </Row>
            </Card>
          ) : (
            <View style={{ gap: SPACING.sm }}>
              {/* Retardateur & orientation caméra */}
              <Row style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: SPACING.xs }}>
                <Row gap={6} style={{ alignItems: 'center', flexWrap: 'wrap' }}>
                  <Timer size={15} color={colors.accent} />
                  <Txt variant="caption" color={colors.textMuted}>
                    Retardateur pour reculer :
                  </Txt>
                  {TIMER_OPTIONS.map((sec) => {
                    const active = timerSec === sec;
                    return (
                      <Pressable
                        key={sec}
                        accessibilityRole="button"
                        accessibilityState={{ selected: active }}
                        onPress={() => setTimerSec(sec)}
                        style={[
                          styles.timerChip,
                          {
                            borderColor: active ? colors.accent : colors.border,
                            backgroundColor: active ? colors.accentSoft : colors.surface,
                          },
                        ]}
                      >
                        <Txt variant="caption" color={active ? colors.accent : colors.textMuted}>
                          {sec === 0 ? 'Direct' : `${sec}s`}
                        </Txt>
                      </Pressable>
                    );
                  })}
                </Row>

                {cameraState === 'ready' ? (
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => setFacing((f) => (f === 'user' ? 'environment' : 'user'))}
                    style={[styles.timerChip, { borderColor: colors.border, backgroundColor: colors.surface }]}
                  >
                    <Txt variant="caption" color={colors.text}>
                      {facing === 'user' ? 'Caméra avant' : 'Caméra arrière'}
                    </Txt>
                  </Pressable>
                ) : null}
              </Row>

              {countdown !== null ? (
                <Button label="Annuler le retardateur" variant="secondary" onPress={() => setCountdown(null)} />
              ) : (
                <Button
                  label={
                    cameraState === 'ready'
                      ? timerSec > 0
                        ? `Me prendre en photo (retardateur ${timerSec}s)`
                        : 'Me prendre en photo maintenant'
                      : 'Ouvrir mon appareil photo (tête aux pieds)'
                  }
                  loading={submitting}
                  onPress={handleStartCapture}
                  icon={<Camera size={17} color={colors.onAccent} />}
                />
              )}

              <Row gap={SPACING.sm}>
                <Button
                  label="Appareil système"
                  variant="secondary"
                  onPress={() => void handleSystemCamera()}
                  style={{ flex: 1 }}
                  icon={<Camera size={15} color={colors.text} />}
                />
                <Button
                  label="Depuis ma galerie"
                  variant="ghost"
                  onPress={() => {
                    onClose();
                    void onPickFromLibrary();
                  }}
                  style={{ flex: 1 }}
                  icon={<Upload size={15} color={colors.accent} />}
                />
              </Row>
            </View>
          )}
        </ScrollView>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
  },
  scrollContent: {
    padding: SPACING.md,
    paddingBottom: 36,
    gap: SPACING.sm,
    maxWidth: 680,
    width: '100%',
    alignSelf: 'center',
  },
  topBar: {
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    gap: SPACING.sm,
  },
  iconBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  privacyBanner: {
    padding: 12,
  },
  lockCircle: {
    width: 34,
    height: 34,
    borderRadius: 17,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  tipsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  pillChip: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: RADIUS.pill,
    borderWidth: 1,
  },
  viewport: {
    width: '100%',
    maxWidth: 420,
    aspectRatio: 3 / 4,
    alignSelf: 'center',
    borderRadius: RADIUS.lg,
    borderWidth: 1.5,
    overflow: 'hidden',
    position: 'relative',
    justifyContent: 'center',
    alignItems: 'center',
  },
  fullMedia: {
    width: '100%',
    height: '100%',
  },
  placeholderCenter: {
    padding: 24,
    alignItems: 'center',
    gap: 10,
  },
  headGuidePill: {
    position: 'absolute',
    top: 8,
    alignSelf: 'center',
    backgroundColor: 'rgba(8, 8, 11, 0.78)',
    paddingHorizontal: 10,
    paddingVertical: 3,
    borderRadius: RADIUS.pill,
  },
  feetGuidePill: {
    position: 'absolute',
    bottom: 8,
    alignSelf: 'center',
    backgroundColor: 'rgba(8, 8, 11, 0.78)',
    paddingHorizontal: 10,
    paddingVertical: 3,
    borderRadius: RADIUS.pill,
  },
  guideText: {
    fontSize: 11,
  },
  countdownOverlay: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    backgroundColor: 'rgba(8, 8, 11, 0.62)',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    padding: 20,
  },
  countdownNumber: {
    fontSize: 64,
    lineHeight: 72,
  },
  timerChip: {
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: RADIUS.pill,
    borderWidth: 1,
  },
});
