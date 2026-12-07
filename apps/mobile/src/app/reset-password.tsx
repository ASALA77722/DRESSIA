import { useLocalSearchParams, useRouter } from 'expo-router';
import { KeyRound, Lock } from 'lucide-react-native';
import { useState } from 'react';
import { apiRequest, errorMessage } from '@/api/client';
import { Banner, Button, Card, Input, PageHeader, Screen, Txt } from '@/components/ui';
import { useTheme } from '@/theme/ThemeProvider';
import { SPACING } from '@/theme/tokens';

/** Ouvert par le lien ourlet://reset-password?token=… ou depuis l'écran de connexion. */
export default function ResetPasswordScreen() {
  const params = useLocalSearchParams<{ token?: string }>();
  const router = useRouter();
  const { colors } = useTheme();
  const [token, setToken] = useState(params.token ?? '');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [loading, setLoading] = useState(false);

  async function submit() {
    setError(null);
    setLoading(true);
    try {
      await apiRequest('/auth/reset-password', { method: 'POST', body: { token: token.trim(), password } });
      setDone(true);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }

  return (
    <Screen>
      <PageHeader eyebrow="SÉCURITÉ" title="Nouveau mot de passe" />
      {done ? (
        <Card variant="accent" style={{ gap: SPACING.md }}>
          <Banner tone="success" title="Mot de passe mis à jour" message="Vous pouvez maintenant vous connecter." />
          <Button label="Se connecter" onPress={() => router.replace('/auth')} />
        </Card>
      ) : (
        <Card style={{ gap: SPACING.md }}>
          <Txt variant="body" color={colors.textMuted}>
            Saisissez le code reçu par e-mail (ou collez le lien complet : le code est la partie après « token= »).
          </Txt>
          <Input
            label="Code de réinitialisation"
            value={token}
            onChangeText={setToken}
            autoCapitalize="none"
            autoCorrect={false}
            leftIcon={<KeyRound size={16} color={colors.textMuted} />}
          />
          <Input
            label="Nouveau mot de passe"
            value={password}
            onChangeText={setPassword}
            secureTextEntry
            textContentType="newPassword"
            placeholder="10 caractères minimum"
            leftIcon={<Lock size={16} color={colors.textMuted} />}
          />
          {error ? <Banner tone="error" title="Erreur" message={error} /> : null}
          <Button label="Enregistrer le mot de passe" onPress={() => void submit()} loading={loading} />
        </Card>
      )}
    </Screen>
  );
}
