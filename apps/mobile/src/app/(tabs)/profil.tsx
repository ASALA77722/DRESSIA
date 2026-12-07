import { useRouter } from 'expo-router';
import { Check, ChevronRight, Coins, Lock, LogOut, Palette, Shield, SlidersHorizontal, Smartphone } from 'lucide-react-native';
import { useEffect, useState } from 'react';
import { Platform, Pressable, StyleSheet, View } from 'react-native';
import { useToast } from '@/components/toast';
import { Badge, Button, Card, Chip, Divider, PageHeader, Row, Screen, Txt } from '@/components/ui';
import { useAuth } from '@/store/auth';
import { useTheme } from '@/theme/ThemeProvider';
import { ACCENTS, FONTS, SPACING } from '@/theme/tokens';

function MenuRow({
  icon,
  label,
  description,
  onPress,
}: {
  icon: React.ReactNode;
  label: string;
  description?: string;
  onPress: () => void;
}) {
  const { colors } = useTheme();
  return (
    <Pressable accessibilityRole="button" onPress={onPress} style={({ pressed }) => [{ opacity: pressed ? 0.65 : 1 }]}>
      <Row gap={SPACING.md} style={{ paddingVertical: 8 }}>
        <View style={[styles.menuIcon, { backgroundColor: colors.accentSoft, borderColor: colors.accentBorder }]}>
          {icon}
        </View>
        <View style={{ flex: 1, gap: 2 }}>
          <Txt variant="title">{label}</Txt>
          {description ? <Txt variant="caption" color={colors.textMuted}>{description}</Txt> : null}
        </View>
        <ChevronRight size={17} color={colors.textMuted} />
      </Row>
    </Pressable>
  );
}

export default function ProfileScreen() {
  const { user, preferences, credits, signOut, savePreferences } = useAuth();
  const { colors, mode, accent, setMode, setAccent } = useTheme();
  const router = useRouter();
  const toast = useToast();
  const [showPwaHint, setShowPwaHint] = useState(false);

  useEffect(() => {
    if (Platform.OS !== 'web' || typeof window === 'undefined') return;
    const isStandalone =
      window.matchMedia?.('(display-mode: standalone)').matches ||
      (window.navigator as Navigator & { standalone?: boolean }).standalone === true;
    const isIos = /iphone|ipad|ipod/i.test(window.navigator.userAgent);
    setShowPwaHint(isIos && !isStandalone);
  }, []);

  async function update(patch: Parameters<typeof savePreferences>[0], successMessage: string) {
    try {
      await savePreferences(patch);
      toast.show(successMessage, 'success');
    } catch {
      toast.show('Préférences non enregistrées : serveur injoignable.', 'error');
    }
  }

  const initial = (user?.displayName?.trim()?.[0] ?? user?.email?.[0] ?? 'D').toUpperCase();

  return (
    <Screen>
      <PageHeader eyebrow="ESPACE PERSONNEL" title="Profil" />

      <Card variant="accent" style={{ gap: 14 }}>
        <Row gap={SPACING.md}>
          <View style={[styles.avatar, { backgroundColor: colors.accentSoft, borderColor: colors.accentBorder }]}>
            <Txt variant="h1" color={colors.accent}>{initial}</Txt>
          </View>
          <View style={{ flex: 1, gap: 2 }}>
            <Txt variant="h2">{user?.displayName}</Txt>
            <Txt variant="body" color={colors.textMuted}>{user?.email}</Txt>
          </View>
        </Row>
        <Row gap={SPACING.sm} style={{ flexWrap: 'wrap' }}>
          <Badge label={user?.plan === 'premium' ? 'Premium' : 'Offre gratuite'} tone="accent" />
          <Badge label={`${credits?.balance ?? 0} crédit${(credits?.balance ?? 0) > 1 ? 's' : ''}`} />
        </Row>
      </Card>

      {showPwaHint ? (
        <Card style={{ gap: 8 }}>
          <Row gap={SPACING.sm}>
            <View style={[styles.menuIcon, { backgroundColor: colors.accentSoft, borderColor: colors.accentBorder }]}>
              <Smartphone size={17} color={colors.accent} />
            </View>
            <View style={{ flex: 1 }}>
              <Txt variant="title">Installer DRESSIA sur l’écran d’accueil</Txt>
              <Txt variant="caption" color={colors.textMuted}>
                Dans Safari, touchez Partager puis « Sur l’écran d’accueil » pour profiter du plein écran sans barre navigateur.
              </Txt>
            </View>
          </Row>
        </Card>
      ) : null}

      <Card style={{ gap: 6 }}>
        <MenuRow
          icon={<Coins size={18} color={colors.accent} />}
          label="Crédits et offres"
          description="Solde, historique, packs et abonnement"
          onPress={() => router.push('/profile/credits')}
        />
        <Divider />
        <MenuRow
          icon={<SlidersHorizontal size={18} color={colors.accent} />}
          label="Préférences"
          description="Couleurs, styles, tailles, recommandations"
          onPress={() => router.push('/profile/preferences')}
        />
        <Divider />
        <MenuRow
          icon={<Lock size={18} color={colors.accent} />}
          label="Confidentialité"
          description="Consentements, export et suppression du compte"
          onPress={() => router.push('/profile/privacy')}
        />
        {user?.role === 'admin' ? (
          <>
            <Divider />
            <MenuRow
              icon={<Shield size={18} color={colors.accent} />}
              label="Administration"
              description="Indicateurs, fournisseurs, erreurs"
              onPress={() => router.push('/admin')}
            />
          </>
        ) : null}
      </Card>

      <Card style={{ gap: 14 }}>
        <Row gap={SPACING.sm}>
          <Palette size={18} color={colors.accent} />
          <Txt variant="title">Apparence</Txt>
        </Row>
        <Row gap={SPACING.sm} style={{ flexWrap: 'wrap' }}>
          {(['dark', 'light', 'system'] as const).map((m) => (
            <Chip
              key={m}
              label={{ system: 'Système', light: 'Clair', dark: 'Sombre' }[m]}
              selected={mode === m}
              onPress={() => {
                setMode(m);
                void update({ theme: m }, 'Thème enregistré.');
              }}
            />
          ))}
        </Row>
        <Txt variant="label" color={colors.textMuted}>Couleur d’accentuation</Txt>
        <Row gap={SPACING.sm} style={{ flexWrap: 'wrap' }}>
          {ACCENTS.map((a) => {
            const active = accent === a.slug;
            return (
              <Pressable
                key={a.slug}
                accessibilityRole="button"
                accessibilityLabel={a.label}
                accessibilityState={{ selected: active }}
                onPress={() => {
                  setAccent(a.slug);
                  void update({ accent: a.slug }, 'Couleur enregistrée.');
                }}
                style={({ pressed }) => [
                  styles.swatch,
                  {
                    backgroundColor: a.hex,
                    borderWidth: active ? 2.5 : 1,
                    borderColor: active ? colors.text : colors.border,
                    opacity: pressed ? 0.85 : 1,
                  },
                ]}
              >
                {active ? <Check size={16} color="#0A0A0D" strokeWidth={2.5} /> : null}
              </Pressable>
            );
          })}
        </Row>
      </Card>

      <Card style={{ gap: 12 }}>
        <Txt variant="title">Recommandations</Txt>
        <Txt variant="body" color={colors.textMuted}>
          Les recommandations s’appuient uniquement sur votre dressing (catégories, couleurs, favoris). Aucune caractéristique sensible n’est déduite de vos photos.
        </Txt>
        <Row style={{ justifyContent: 'space-between', flexWrap: 'wrap' }} gap={SPACING.sm}>
          <Txt variant="label" style={{ flexShrink: 1 }}>Recommandations personnalisées</Txt>
          <Chip
            label={preferences?.personalizationEnabled === false ? 'Désactivées' : 'Activées'}
            selected={preferences?.personalizationEnabled !== false}
            onPress={() => void update({ personalizationEnabled: preferences?.personalizationEnabled === false }, 'Préférence enregistrée.')}
          />
        </Row>
      </Card>

      <Button label="Se déconnecter" variant="secondary" onPress={() => void signOut()} icon={<LogOut size={17} color={colors.text} />} />
      <Txt variant="caption" color={colors.textSubtle} style={{ textAlign: 'center', fontFamily: FONTS.medium }}>
        DRESSIA · version 0.1
      </Txt>
    </Screen>
  );
}

const styles = StyleSheet.create({
  avatar: {
    width: 54,
    height: 54,
    borderRadius: 27,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  menuIcon: {
    width: 38,
    height: 38,
    borderRadius: 19,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  swatch: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
