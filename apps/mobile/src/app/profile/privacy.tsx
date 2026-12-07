import { useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { Download, Lock, ShieldAlert } from 'lucide-react-native';
import { useState } from 'react';
import { View } from 'react-native';
import { apiRequest, errorMessage } from '@/api/client';
import { formatDate, useApiQuery } from '@/api/hooks';
import { useToast } from '@/components/toast';
import { Badge, Banner, Button, Card, Chip, Divider, Input, Loading, PageHeader, Row, Screen, SectionTitle, Txt } from '@/components/ui';
import { useAuth } from '@/store/auth';
import { useTheme } from '@/theme/ThemeProvider';
import { SPACING } from '@/theme/tokens';
import { confirmDialog } from '@/utils/dialog';
import { exportJson } from '@/utils/save';

interface ConsentState {
  granted: boolean;
  version: string;
  grantedAt: string;
}

const OPTIONAL_CONSENTS: Array<{ type: 'analytics' | 'marketing' | 'ai_training'; label: string; description: string }> = [
  { type: 'analytics', label: 'Mesure d’audience', description: 'Statistiques d’utilisation anonymisées, sans contenu de vos photos.' },
  { type: 'marketing', label: 'Communications commerciales', description: 'Offres et nouveautés par e-mail. Désactivable à tout moment.' },
  { type: 'ai_training', label: 'Entraînement de modèles', description: 'Autoriser l’utilisation de vos photos pour entraîner nos modèles. Désactivé par défaut : sans ce consentement, vos photos ne servent jamais à l’entraînement.' },
];

/** Confidentialité : consentements, export RGPD et suppression du compte. */
export default function PrivacyScreen() {
  const { signOut } = useAuth();
  const { colors } = useTheme();
  const toast = useToast();
  const router = useRouter();
  const queryClient = useQueryClient();
  const consents = useApiQuery<{ current: Record<string, ConsentState>; history: unknown[] }>(['profile', 'consents'], '/profile/consents');
  const [password, setPassword] = useState('');
  const [confirmText, setConfirmText] = useState('');
  const [deleting, setDeleting] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function setConsent(type: 'analytics' | 'marketing' | 'ai_training', granted: boolean) {
    try {
      await apiRequest('/profile/consents', { method: 'POST', body: { type, granted } });
      void queryClient.invalidateQueries({ queryKey: ['profile', 'consents'] });
      toast.show('Consentement enregistré.', 'success');
    } catch (err) {
      toast.show(errorMessage(err), 'error');
    }
  }

  async function exportData() {
    setExporting(true);
    try {
      const data = await apiRequest<Record<string, unknown>>('/profile/export');
      await exportJson(`ourlet-export-${new Date().toISOString().slice(0, 10)}.json`, data);
      toast.show('Export généré.', 'success');
    } catch (err) {
      toast.show(errorMessage(err), 'error');
    } finally {
      setExporting(false);
    }
  }

  async function deleteAccount() {
    setError(null);
    if (confirmText !== 'SUPPRIMER') {
      setError('Saisissez SUPPRIMER en majuscules pour confirmer.');
      return;
    }
    if (!(await confirmDialog('Supprimer définitivement votre compte ?', 'Votre dressing, vos photos, vos essayages et votre historique seront supprimés. Cette action est irréversible.', 'Supprimer mon compte'))) return;
    setDeleting(true);
    try {
      await apiRequest('/profile', { method: 'DELETE', body: { password, confirm: confirmText } });
      await signOut();
      router.replace('/auth');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setDeleting(false);
    }
  }

  if (consents.isLoading) return <Screen scroll={false}><Loading /></Screen>;

  return (
    <Screen>
      <PageHeader eyebrow="PROTECTION & RGPD" title="Confidentialité" />

      <Card variant="accent" style={{ gap: 10 }}>
        <Row gap={SPACING.sm}>
          <Lock size={18} color={colors.accent} />
          <Txt variant="title">Vos photos restent privées</Txt>
        </Row>
        <Txt variant="body" color={colors.textMuted}>
          Les photos de vêtements, de vous et les essayages sont stockés dans un espace privé, accessibles uniquement par vous au moyen de liens signés temporaires. Elles ne sont jamais publiées.
        </Txt>
      </Card>

      <SectionTitle>Consentements</SectionTitle>
      <Card style={{ gap: SPACING.sm }}>
        {(['terms', 'privacy'] as const).map((type) => (
          <View key={type} style={{ gap: SPACING.sm }}>
            <Row style={{ justifyContent: 'space-between' }}>
              <View style={{ flex: 1, gap: 2 }}>
                <Txt variant="label">{type === 'terms' ? 'Conditions d’utilisation' : 'Politique de confidentialité'}</Txt>
                <Txt variant="caption" color={colors.textMuted}>
                  Requises pour utiliser le service · version {consents.data?.current[type]?.version ?? '—'}
                </Txt>
              </View>
              <Badge label="Acceptées" tone="accent" />
            </Row>
            <Divider />
          </View>
        ))}
        {OPTIONAL_CONSENTS.map((item, idx) => {
          const granted = consents.data?.current[item.type]?.granted === true;
          return (
            <View key={item.type} style={{ gap: SPACING.sm }}>
              <Row style={{ justifyContent: 'space-between', alignItems: 'flex-start' }} gap={SPACING.sm}>
                <View style={{ flex: 1, gap: 3 }}>
                  <Txt variant="label">{item.label}</Txt>
                  <Txt variant="caption" color={colors.textMuted}>{item.description}</Txt>
                  {consents.data?.current[item.type] ? (
                    <Txt variant="caption" color={colors.textSubtle}>Modifié le {formatDate(consents.data.current[item.type]!.grantedAt)}</Txt>
                  ) : null}
                </View>
                <Chip label={granted ? 'Activé' : 'Désactivé'} selected={granted} onPress={() => void setConsent(item.type, !granted)} />
              </Row>
              {idx < OPTIONAL_CONSENTS.length - 1 ? <Divider /> : null}
            </View>
          );
        })}
      </Card>

      <SectionTitle>Vos données</SectionTitle>
      <Card style={{ gap: SPACING.sm }}>
        <Txt variant="body" color={colors.textMuted}>
          Exportez l’ensemble de vos données (compte, préférences, consentements, dressing, essayages, crédits) au format JSON.
        </Txt>
        <Button label="Exporter mes données" variant="secondary" onPress={() => void exportData()} loading={exporting} icon={<Download size={16} color={colors.text} />} />
      </Card>

      <SectionTitle>Supprimer mon compte</SectionTitle>
      <Card style={{ gap: SPACING.sm, borderColor: `${colors.danger}44` }}>
        <Row gap={SPACING.sm}>
          <ShieldAlert size={18} color={colors.danger} />
          <Txt variant="title" color={colors.danger}>Zone définitive</Txt>
        </Row>
        <Txt variant="body" color={colors.textMuted}>
          La suppression est immédiate et irréversible : compte, photos, vêtements, tenues, essayages, messages du styliste et historique des crédits.
        </Txt>
        <Input label="Mot de passe" value={password} onChangeText={setPassword} secureTextEntry textContentType="password" />
        <Input label="Saisissez SUPPRIMER pour confirmer" value={confirmText} onChangeText={setConfirmText} autoCapitalize="characters" autoCorrect={false} />
        {error ? <Banner tone="error" title="Suppression refusée" message={error} /> : null}
        <Button label="Supprimer mon compte" variant="danger" onPress={() => void deleteAccount()} loading={deleting} disabled={!password || !confirmText} />
      </Card>
    </Screen>
  );
}
