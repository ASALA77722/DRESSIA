import { RotateCcw, RotateCw } from 'lucide-react-native';
import { type ComponentRef, useRef } from 'react';
import { PanResponder, Pressable, StyleSheet, View } from 'react-native';
import Svg, { Circle, Line, Text as SvgText } from 'react-native-svg';
import { useTheme } from '../theme/ThemeProvider';
import { RADIUS, SPACING } from '../theme/tokens';
import { BODY_ANGLES } from './GuidedFullBodyCameraModal';
import { Row, Txt } from './ui';

interface RotationRouletteProps {
  rotationDeg: number;
  angleLabel: string;
  spinning360: boolean;
  onChangeDeg: (deg: number) => void;
  onRotateBy: (delta: number) => void;
  onTriggerSpin360: () => void;
}

const DIAL_SIZE = 132;
const CENTER = DIAL_SIZE / 2;
const TRACK_RADIUS = 48;

function normalizeDeg(deg: number): number {
  const m = Math.round(deg) % 360;
  return m < 0 ? m + 360 : m;
}

/**
 * Roulette circulaire interactive 360° permettant de faire tourner la silhouette 3D au doigt ou à la souris.
 */
export function RotationRoulette({
  rotationDeg,
  angleLabel,
  spinning360,
  onChangeDeg,
  onRotateBy,
  onTriggerSpin360,
}: RotationRouletteProps) {
  const { colors } = useTheme();
  const dialRef = useRef<ComponentRef<typeof View> | null>(null);
  const centerRef = useRef<{ x: number; y: number }>({ x: CENTER, y: CENTER });

  function updateFromPageCoords(pageX: number, pageY: number) {
    const dx = pageX - centerRef.current.x;
    const dy = pageY - centerRef.current.y;
    // 0° en haut (midi), sens horaire : 90° droite, 180° bas, 270° gauche
    const rad = Math.atan2(dx, -dy);
    const deg = normalizeDeg((rad * 180) / Math.PI);
    onChangeDeg(deg);
  }

  function measureCenterAndSet(pageX: number, pageY: number) {
    const node = dialRef.current as unknown as {
      getBoundingClientRect?: () => DOMRect;
      measureInWindow?: (cb: (wx: number, wy: number, ww: number, wh: number) => void) => void;
    } | null;
    if (node && typeof node.getBoundingClientRect === 'function') {
      const rect = node.getBoundingClientRect();
      centerRef.current = { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
      updateFromPageCoords(pageX, pageY);
      return;
    }
    if (node && typeof node.measureInWindow === 'function') {
      node.measureInWindow((wx: number, wy: number, ww: number, wh: number) => {
        centerRef.current = { x: wx + ww / 2, y: wy + wh / 2 };
        updateFromPageCoords(pageX, pageY);
      });
    }
  }

  const panResponder = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      onPanResponderGrant: (evt) => {
        measureCenterAndSet(evt.nativeEvent.pageX, evt.nativeEvent.pageY);
      },
      onPanResponderMove: (evt, gesture) => {
        const px = gesture.moveX || evt.nativeEvent.pageX;
        const py = gesture.moveY || evt.nativeEvent.pageY;
        updateFromPageCoords(px, py);
      },
    })
  ).current;

  const angleRad = ((rotationDeg - 90) * Math.PI) / 180;
  const knobX = CENTER + TRACK_RADIUS * Math.cos(angleRad);
  const knobY = CENTER + TRACK_RADIUS * Math.sin(angleRad);

  return (
    <View style={[styles.wrap, { borderColor: colors.border, backgroundColor: colors.surfaceAlt }]}>
      <View
        ref={dialRef}
        {...panResponder.panHandlers}
        accessibilityRole="adjustable"
        accessibilityLabel={`Roulette de rotation 360° (${rotationDeg}°, ${angleLabel})`}
        style={styles.dialContainer}
      >
        <Svg width={DIAL_SIZE} height={DIAL_SIZE} viewBox={`0 0 ${DIAL_SIZE} ${DIAL_SIZE}`}>
          {/* Anneau extérieur */}
          <Circle cx={CENTER} cy={CENTER} r={TRACK_RADIUS} stroke={colors.border} strokeWidth="6" fill="rgba(8, 8, 11, 0.45)" />

          {/* Graduations 360° (tous les 15°) */}
          {Array.from({ length: 24 }).map((_, idx) => {
            const deg = idx * 15;
            const r = ((deg - 90) * Math.PI) / 180;
            const isMajor = deg % 90 === 0;
            const inner = isMajor ? TRACK_RADIUS - 10 : TRACK_RADIUS - 6;
            const outer = TRACK_RADIUS - 2;
            return (
              <Line
                key={deg}
                x1={CENTER + inner * Math.cos(r)}
                y1={CENTER + inner * Math.sin(r)}
                x2={CENTER + outer * Math.cos(r)}
                y2={CENTER + outer * Math.sin(r)}
                stroke={isMajor ? colors.accent : 'rgba(245, 242, 236, 0.35)'}
                strokeWidth={isMajor ? '2' : '1'}
              />
            );
          })}

          {/* Repères cardinaux */}
          <SvgText x={CENTER} y={13} fontSize="9" fill={colors.accent} textAnchor="middle">
            0°
          </SvgText>
          <SvgText x={DIAL_SIZE - 8} y={CENTER + 3} fontSize="9" fill={colors.textMuted} textAnchor="middle">
            90°
          </SvgText>
          <SvgText x={CENTER} y={DIAL_SIZE - 5} fontSize="9" fill={colors.textMuted} textAnchor="middle">
            180°
          </SvgText>
          <SvgText x={10} y={CENTER + 3} fontSize="9" fill={colors.textMuted} textAnchor="middle">
            270°
          </SvgText>

          {/* Aiguille vers le curseur */}
          <Line x1={CENTER} y1={CENTER} x2={knobX} y2={knobY} stroke={colors.accent} strokeWidth="2" strokeDasharray="3 2" />

          {/* Poignée de la roulette */}
          <Circle cx={knobX} cy={knobY} r="9" fill={colors.accent} stroke="#08080B" strokeWidth="2" />
        </Svg>

        <View pointerEvents="none" style={styles.centerReadout}>
          <Txt variant="label" color={colors.accent} style={{ fontSize: 13 }}>
            {`${rotationDeg}°`}
          </Txt>
          <Txt variant="caption" color={colors.textMuted} style={{ fontSize: 9 }}>
            {angleLabel}
          </Txt>
        </View>
      </View>

      <View style={styles.controlsCol}>
        <Txt variant="label">Roulette 360°</Txt>
        <Txt variant="caption" color={colors.textMuted}>
          Tournez la roulette ou glissez directement sur le corps en 3D.
        </Txt>

        <Row gap={6} style={{ flexWrap: 'wrap' }}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Tourner le corps à gauche"
            onPress={() => onRotateBy(-45)}
            style={[styles.btnChip, { borderColor: colors.border, backgroundColor: colors.surface }]}
          >
            <RotateCcw size={13} color={colors.accent} />
            <Txt variant="caption" color={colors.text}>
              -45°
            </Txt>
          </Pressable>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Faire un tour complet à 360°"
            onPress={onTriggerSpin360}
            style={[styles.btnChip, { borderColor: colors.accentBorder, backgroundColor: colors.accentSoft }]}
          >
            <RotateCw size={13} color={colors.accent} />
            <Txt variant="caption" color={colors.accent}>
              {spinning360 ? 'Rotation…' : 'Tourner 360°'}
            </Txt>
          </Pressable>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Tourner le corps à droite"
            onPress={() => onRotateBy(45)}
            style={[styles.btnChip, { borderColor: colors.border, backgroundColor: colors.surface }]}
          >
            <Txt variant="caption" color={colors.text}>
              +45°
            </Txt>
            <RotateCw size={13} color={colors.accent} />
          </Pressable>
        </Row>

        <Row gap={5} style={{ flexWrap: 'wrap' }}>
          {BODY_ANGLES.map((item) => {
            const active = angleLabel === item.label;
            return (
              <Pressable
                key={item.key}
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
                onPress={() => onChangeDeg(item.degrees)}
                style={[
                  styles.presetChip,
                  {
                    borderColor: active ? colors.accent : colors.border,
                    backgroundColor: active ? colors.accentSoft : colors.surface,
                  },
                ]}
              >
                <Txt variant="caption" color={active ? colors.accent : colors.textMuted} style={{ fontSize: 11 }}>
                  {`${item.label} (${item.degrees}°)`}
                </Txt>
              </Pressable>
            );
          })}
        </Row>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: SPACING.md,
    padding: 12,
    borderRadius: RADIUS.md,
    borderWidth: 1,
  },
  dialContainer: {
    width: DIAL_SIZE,
    height: DIAL_SIZE,
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
    flexShrink: 0,
  },
  centerReadout: {
    position: 'absolute',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 6,
    paddingVertical: 3,
    borderRadius: RADIUS.pill,
    backgroundColor: 'rgba(12, 12, 18, 0.85)',
  },
  controlsCol: {
    flex: 1,
    minWidth: 190,
    gap: 8,
  },
  btnChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: RADIUS.pill,
    borderWidth: 1,
  },
  presetChip: {
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: RADIUS.pill,
    borderWidth: 1,
  },
});
