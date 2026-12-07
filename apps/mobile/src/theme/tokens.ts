export interface AccentDef {
  slug: string;
  label: string;
  hex: string;
}

export const ACCENTS: AccentDef[] = [
  { slug: 'rose', label: 'Rose couture', hex: '#DF8EA2' },
  { slug: 'champagne', label: 'Champagne', hex: '#CBB28C' },
  { slug: 'perle', label: 'Perle', hex: '#D6D2CC' },
  { slug: 'prune', label: 'Prune', hex: '#9D6B9E' },
  { slug: 'sauge', label: 'Sauge', hex: '#7A9E84' },
  { slug: 'encre', label: 'Encre', hex: '#6B82B8' },
];

export type ThemeMode = 'system' | 'light' | 'dark';

export interface Palette {
  background: string;
  surface: string;
  surfaceAlt: string;
  surfaceElevated: string;
  border: string;
  borderSubtle: string;
  text: string;
  textMuted: string;
  textSubtle: string;
  accent: string;
  accentSoft: string;
  accentBorder: string;
  onAccent: string;
  danger: string;
  success: string;
  warning: string;
  overlay: string;
}

const LIGHT = {
  background: '#F7F5F2',
  surface: '#FFFFFF',
  surfaceAlt: '#EFECE7',
  surfaceElevated: '#F4F1EC',
  border: '#E4DFD7',
  borderSubtle: 'rgba(20, 19, 22, 0.06)',
  text: '#141316',
  textMuted: '#6A6670',
  textSubtle: '#8F8A96',
  danger: '#B9404B',
  success: '#2E7D5E',
  warning: '#8E6D45',
  overlay: 'rgba(20, 19, 22, 0.5)',
};

const DARK = {
  background: '#0A0A0D',
  surface: '#131318',
  surfaceAlt: '#1C1C24',
  surfaceElevated: '#23232D',
  border: '#262631',
  borderSubtle: 'rgba(255, 255, 255, 0.06)',
  text: '#F6F4F0',
  textMuted: '#9894A2',
  textSubtle: '#6E6A78',
  danger: '#E06C75',
  success: '#63B995',
  warning: '#C9A87C',
  overlay: 'rgba(5, 5, 8, 0.72)',
};

function luminance(hex: string): number {
  const v = hex.replace('#', '');
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(v.slice(i, i + 2), 16) / 255);
  const lin = (c: number) => (c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
  return 0.2126 * lin(r!) + 0.7152 * lin(g!) + 0.0722 * lin(b!);
}

export function buildPalette(mode: 'light' | 'dark', accentSlug: string): Palette {
  const base = mode === 'dark' ? DARK : LIGHT;
  const normalizedSlug = accentSlug === 'safran' || accentSlug === 'terracotta' ? 'rose' : accentSlug;
  const accent = ACCENTS.find((a) => a.slug === normalizedSlug)?.hex ?? ACCENTS[0]!.hex;
  return {
    ...base,
    accent,
    accentSoft: `${accent}1F`,
    accentBorder: `${accent}4D`,
    onAccent: luminance(accent) > 0.45 ? '#0E0D11' : '#F8F6F3',
  };
}

export const FONTS = {
  display: 'InstrumentSerif_400Regular',
  displayItalic: 'InstrumentSerif_400Regular_Italic',
  light: 'Manrope_300Light',
  body: 'Manrope_400Regular',
  medium: 'Manrope_500Medium',
  semibold: 'Manrope_600SemiBold',
  bold: 'Manrope_700Bold',
} as const;

export const RADIUS = { sm: 12, md: 16, lg: 22, xl: 28, pill: 999 } as const;
export const SPACING = { xs: 6, sm: 10, md: 16, lg: 24, xl: 32 } as const;
