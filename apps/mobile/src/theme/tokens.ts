export interface AccentDef {
  slug: string;
  label: string;
  hex: string;
}

export const ACCENTS: AccentDef[] = [
  { slug: 'safran', label: 'Safran', hex: '#D99B26' },
  { slug: 'terracotta', label: 'Terracotta', hex: '#C0603A' },
  { slug: 'sauge', label: 'Sauge', hex: '#6F8F72' },
  { slug: 'encre', label: 'Encre', hex: '#2B3A67' },
  { slug: 'prune', label: 'Prune', hex: '#6A3D6E' },
  { slug: 'rose', label: 'Rose poudré', hex: '#D98FA3' },
];

export type ThemeMode = 'system' | 'light' | 'dark';

export interface Palette {
  background: string;
  surface: string;
  surfaceAlt: string;
  border: string;
  text: string;
  textMuted: string;
  accent: string;
  accentSoft: string;
  onAccent: string;
  danger: string;
  success: string;
  warning: string;
  overlay: string;
}

const LIGHT = {
  background: '#FAF8F5',
  surface: '#FFFFFF',
  surfaceAlt: '#F1EDE6',
  border: '#E6E0D6',
  text: '#1C1B19',
  textMuted: '#6E6A63',
  danger: '#B4322A',
  success: '#2E7D5B',
  warning: '#9A6514',
  overlay: 'rgba(28, 27, 25, 0.45)',
};

const DARK = {
  background: '#121110',
  surface: '#1B1A18',
  surfaceAlt: '#262421',
  border: '#33302B',
  text: '#F5F2EC',
  textMuted: '#A39E95',
  danger: '#E06C63',
  success: '#6FCF9F',
  warning: '#E0B15A',
  overlay: 'rgba(0, 0, 0, 0.6)',
};

function luminance(hex: string): number {
  const v = hex.replace('#', '');
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(v.slice(i, i + 2), 16) / 255);
  const lin = (c: number) => (c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
  return 0.2126 * lin(r!) + 0.7152 * lin(g!) + 0.0722 * lin(b!);
}

export function buildPalette(mode: 'light' | 'dark', accentSlug: string): Palette {
  const base = mode === 'dark' ? DARK : LIGHT;
  const accent = ACCENTS.find((a) => a.slug === accentSlug)?.hex ?? ACCENTS[0]!.hex;
  return {
    ...base,
    accent,
    accentSoft: `${accent}22`,
    onAccent: luminance(accent) > 0.5 ? '#1C1B19' : '#FFFFFF',
  };
}

export const FONTS = {
  display: 'InstrumentSerif_400Regular',
  body: 'Manrope_400Regular',
  medium: 'Manrope_500Medium',
  semibold: 'Manrope_600SemiBold',
  bold: 'Manrope_700Bold',
} as const;

export const RADIUS = { sm: 10, md: 16, lg: 24, pill: 999 } as const;
export const SPACING = { xs: 6, sm: 10, md: 16, lg: 24, xl: 32 } as const;
