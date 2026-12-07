import { StyleSheet, View } from 'react-native';
import Svg, { Circle, Ellipse, G, Path } from 'react-native-svg';
import { useTheme } from '../theme/ThemeProvider';
import { Txt } from './ui';

export interface Equipped3DClothing {
  head?: { label: string; colorHex?: string | null };
  neck?: { label: string; colorHex?: string | null };
  torso?: { label: string; colorHex?: string | null };
  legs?: { label: string; colorHex?: string | null };
  feet?: { label: string; colorHex?: string | null };
}

export interface Body3DViewportProps {
  rotationDeg: number;
  morphology: 'woman' | 'man';
  skinToneHex: string;
  equipped: Equipped3DClothing;
}

/**
 * Repli vectoriel 2.5D utilisé sur les environnements sans WebGL (tests Jest / natif sans expo-gl).
 * Sur le Web, `Body3DViewport.web.tsx` prend le relais avec un vrai modèle humain 3D Three.js WebGL.
 */
export function Body3DViewport({ rotationDeg, morphology, skinToneHex, equipped }: Body3DViewportProps) {
  const { colors } = useTheme();
  const rad = (rotationDeg * Math.PI) / 180;
  const widthScale = Math.max(0.32, Math.abs(Math.cos(rad)));
  const isBack = rotationDeg > 90 && rotationDeg < 270;

  return (
    <View style={styles.root} accessibilityLabel={`Modèle 3D ${morphology === 'woman' ? 'Femme' : 'Homme'} à ${rotationDeg} degrés`}>
      <Svg viewBox="0 0 320 420" width="100%" height="100%">
        <Ellipse cx="160" cy="382" rx="74" ry="14" stroke={colors.accent} strokeWidth="1.8" strokeDasharray="6 4" fill="rgba(226, 146, 166, 0.08)" />
        <G transform={`translate(160, 0) scale(${widthScale}, 1) translate(-160, 0)`}>
          {/* Tête & cou */}
          <Circle cx="160" cy="54" r="22" fill={skinToneHex} />
          <Path d="M148 74 L172 74 L170 92 L150 92 Z" fill={skinToneHex} />
          {/* Torse & bras */}
          <Path
            d={
              morphology === 'woman'
                ? 'M122 98 C122 88 198 88 198 98 L210 184 L194 188 L184 128 L178 194 L190 226 L130 226 L142 194 L136 128 L126 188 L110 184 Z'
                : 'M114 96 C114 86 206 86 206 96 L216 188 L200 192 L188 128 L182 222 L138 222 L132 128 L120 192 L104 188 Z'
            }
            fill={equipped.torso?.colorHex ?? '#D8C4A8'}
          />
          {/* Jambes */}
          <Path
            d="M132 224 L156 224 L150 364 L134 364 Z M164 224 L188 224 L186 364 L170 364 Z"
            fill={equipped.legs?.colorHex ?? skinToneHex}
          />
          {/* Pieds / Bottes */}
          <Ellipse cx="142" cy="368" rx="13" ry="7" fill={equipped.feet?.colorHex ?? skinToneHex} />
          <Ellipse cx="178" cy="368" rx="13" ry="7" fill={equipped.feet?.colorHex ?? skinToneHex} />
          {/* Chapeau */}
          {equipped.head ? (
            <Path d="M126 42 L194 42 L186 24 L134 24 Z" fill={equipped.head.colorHex ?? '#C19A6B'} />
          ) : null}
          {/* Écharpe */}
          {equipped.neck ? (
            <Path d="M142 84 Q160 100 178 84 L174 102 Q160 112 146 102 Z" fill={equipped.neck.colorHex ?? '#E292A6'} />
          ) : null}
        </G>
      </Svg>
      <View style={styles.badge}>
        <Txt variant="caption" color="#F5F2EC" style={{ fontSize: 10 }}>
          {`3D · ${rotationDeg}°${isBack ? ' (Dos)' : ''}`}
        </Txt>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    width: '100%',
    height: '100%',
    position: 'relative',
  },
  badge: {
    position: 'absolute',
    top: 8,
    alignSelf: 'center',
    backgroundColor: 'rgba(8, 8, 11, 0.72)',
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 999,
  },
});
