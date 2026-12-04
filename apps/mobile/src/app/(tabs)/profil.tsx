import { useRouter } from 'expo-router';
import { ChevronRight, Coins, Lock, LogOut, Palette, Shield, SlidersHorizontal } from 'lucide-react-native';
import { Pressable, View } from 'react-native';
import { useToast } from '@/components/toast';
import { Button, Card, Chip, Divider, Row, Screen, Txt } from '@/components/ui';
import { useAuth } from '@/store/auth';
import { useTheme } from '@/theme/ThemeProvider';
import { ACCENTS, SPACING } from '@/theme/tokens';

function MenuRow({ icon, label, description, onPress }: { icon: React.ReactNode; label: string; description?: string; onPress: () => void }) {
  const { colors } = useTheme();
  return (
    <Pressable accessibilityRole="button" onPress={onPress} style={({ pressed }) => [{ opacity: pressed ? 0.6 : 1 }]}>
      <Row gap={SPACING.sm} style={{ paddingVertical: 10 }}>
        {icon}
        <View style={{ flex: 1 }}>
          <Txt variant="title">{label}</Txt>
          {description ? <Txt variant="caption" color={colors.textMuted}>{description}</Txt> : null}
        </View>
        <ChevronRight size={18} color={colors.textMuted} />
      </Row>
    </Pressable>
  );
}

export default function ProfileScreen() {
  const { user, preferences, credits, signOut, savePreferences } = useAuth();
  const { colors, mode, accent, setMode, setAccent } = useTheme();
  const router = useRouter();
  const toast = useToast();

  async function update(patch: Parameters<typeof savePreferences>[0], successMessage: string) {
    try {
      await savePreferences(patch);
      toast.show(successMessage, 'success');
    } catch {
      toast.show('Préférences non enregistrées : serveur injoignable.', 'error');
    }
  }

  return (
    <Screen>
      <Txt variant="h1">Profil</Txt>

      <Card style={{ gap: 4 }}>
        <Txt variant="h2">{user?.displayName}</Txt>
        <Txt variant="body" color={colors.textMuted}>{user?.email}</Txt>
        <Row gap={SPACING.sm} style={{ marginTop: 6 }}>
          <Chip label={user?.plan === 'premium' ? 'Premium' : 'Offre gratuite'} selected />
          <Chip label={`${credits?.balance ?? 0} crédit${(credits?.balance ?? 0) > 1 ? 's' : ''}`} />
        </Row>
      </Card>

      <Card>
        <MenuRow
          icon={<Coins size={20} color={colors.accent} />}
          label="Crédits et offres"
          description="Solde, historique, packs et abonnement"
          onPress={() => router.push('/profile/credits')}
        />
        <Divider />
        <MenuRow
          icon={<SlidersHorizontal size={20} color={colors.accent} />}
          label="Préférences"
          description="Couleurs, styles, recommandations"
          onPress={() => router.push('/profile/preferences')}
        />
        <Divider />
        <MenuRow
          icon={<Lock size={20} color={colors.accent} />}
          label="Confidentialité"
          description="Consentements, export et suppression du compte"
          onPress={() => router.push('/profile/privacy')}
        />
        {user?.role === 'admin' ? (
          <>
            <Divider />
            <MenuRow
              icon={<Shield size={20} color={colors.accent} />}
              label="Administration"
              description="Indicateurs, fournisseurs, erreurs"
              onPress={() => router.push('/admin')}
            />
          </>
        ) : null}
      </Card>

      <Card style={{ gap: SPACING.sm }}>
        <Row gap={SPACING.sm}>
          <Palette size={20} color={colors.accent} />
          <Txt variant="title">Apparence</Txt>
        </Row>
        <Row gap={SPACING.sm}>
          {(['system', 'light', 'dark'] as const).map((m) => (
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
        <Txt variant="label">Couleur d’accentuation</Txt>
        <Row gap={SPACING.sm} style={{ flexWrap: 'wrap' }}>
          {ACCENTS.map((a) => (
            <Pressable
              key={a.slug}
              accessibilityRole="button"
              accessibilityLabel={a.label}
              accessibilityState={{ selected: accent === a.slug }}
              onPress={() => {
                setAccent(a.slug);
                void update({ accent: a.slug }, 'Couleur enregistrée.');
              }}
              style={{
                width: 40,
                height: 40,
                borderRadius: 20,
                backgroundColor: a.hex,
                borderWidth: accent === a.slug ? 3 : 1,
                borderColor: accent === a.slug ? colors.text : colors.border,
              }}
            />
          ))}
        </Row>
      </Card>

      <Card style={{ gap: SPACING.sm }}>
        <Txt variant="title">Recommandations</Txt>
        <Txt variant="body" color={colors.textMuted}>
          Les recommandations s’appuient uniquement sur votre dressing (catégories, couleurs, favoris). Aucune caractéristique sensible n’est déduite de vos photos.
        </Txt>
        <Row style={{ justifyContent: 'space-between' }}>
          <Txt variant="label">Recommandations personnalisées</Txt>
          <Chip
            label={preferences?.personalizationEnabled === false ? 'Désactivées' : 'Activées'}
            selected={preferences?.personalizationEnabled !== false}
            onPress={() => void update({ personalizationEnabled: preferences?.personalizationEnabled === false }, 'Préférence enregistrée.')}
          />
        </Row>
      </Card>

      <Button label="Se déconnecter" variant="secondary" onPress={() => void signOut()} icon={<LogOut size={18} color={colors.text} />} />
      <Txt variant="caption" color={colors.textMuted} style={{ textAlign: 'center' }}>Ourlet · version 0.1</Txt>
    </Screen>
  );
}
