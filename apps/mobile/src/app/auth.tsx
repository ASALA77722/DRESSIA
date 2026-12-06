import { useRouter } from 'expo-router';
import { useState } from 'react';
import { KeyboardAvoidingView, Platform, View } from 'react-native';
import { apiRequest, errorMessage } from '@/api/client';
import { Banner, Button, Card, Input, Row, Screen, Txt } from '@/components/ui';
import { useAuth } from '@/store/auth';
import { useTheme } from '@/theme/ThemeProvider';
import { SPACING } from '@/theme/tokens';

type Mode = 'login' | 'register' | 'forgot';

export default function AuthScreen() {
  const { signIn, signUp } = useAuth();
  const { colors } = useTheme();
  const router = useRouter();
  const [mode, setMode] = useState<Mode>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [invitationCode, setInvitationCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function submit() {
    setError(null);
    setInfo(null);
    setLoading(true);
    try {
      if (mode === 'login') {
        await signIn(email.trim(), password);
      } else if (mode === 'register') {
        if (password.length < 10) throw new Error('Le mot de passe doit contenir au moins 10 caractères.');
        if (!invitationCode.trim()) throw new Error('Veuillez saisir votre code d’invitation.');
        await signUp({
          email: email.trim(),
          password,
          displayName: displayName.trim() || undefined,
          invitationCode: invitationCode.trim(),
        });
      } else {
        const res = await apiRequest<{ message: string; emailDelivered: boolean }>('/auth/forgot-password', {
          method: 'POST',
          body: { email: email.trim() },
        });
        setInfo(res.emailDelivered ? res.message : `${res.message} (Le serveur n’est pas configuré pour envoyer des e-mails : aucun message n’a été expédié.)`);
      }
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }

  return (
    <Screen scroll={false}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1, justifyContent: 'center' }}>
        <View style={{ gap: SPACING.md, maxWidth: 460, width: '100%', alignSelf: 'center' }}>
          <View style={{ gap: 4 }}>
            <Txt variant="caption" color={colors.textMuted}>OURLET</Txt>
            <Txt variant="display">{mode === 'login' ? 'Bon retour' : mode === 'register' ? 'Créer un compte' : 'Mot de passe oublié'}</Txt>
            <Txt variant="body" color={colors.textMuted}>
              {mode === 'forgot'
                ? 'Indiquez votre adresse e-mail : vous recevrez un lien de réinitialisation valable 30 minutes.'
                : 'Votre dressing, vos essayages et vos photos restent privés.'}
            </Txt>
          </View>

          <Card style={{ gap: SPACING.sm }}>
            {mode === 'register' ? (
              <>
                <Input label="Prénom ou pseudonyme" value={displayName} onChangeText={setDisplayName} autoCapitalize="words" textContentType="name" />
                <Input
                  label="Code d’invitation"
                  value={invitationCode}
                  onChangeText={setInvitationCode}
                  autoCapitalize="none"
                  autoCorrect={false}
                  placeholder="Code fourni par l’administrateur"
                />
              </>
            ) : null}
            <Input
              label="Adresse e-mail"
              value={email}
              onChangeText={setEmail}
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="email-address"
              textContentType="emailAddress"
              placeholder="vous@exemple.fr"
            />
            {mode !== 'forgot' ? (
              <Input
                label="Mot de passe"
                value={password}
                onChangeText={setPassword}
                secureTextEntry
                textContentType={mode === 'login' ? 'password' : 'newPassword'}
                placeholder={mode === 'register' ? '10 caractères minimum' : undefined}
              />
            ) : null}
            {error ? <Banner tone="error" title="Erreur" message={error} /> : null}
            {info ? <Banner tone="success" title="Demande enregistrée" message={info} /> : null}
            <Button
              label={mode === 'login' ? 'Se connecter' : mode === 'register' ? 'Créer mon compte' : 'Envoyer le lien'}
              onPress={() => void submit()}
              loading={loading}
            />
            {mode === 'register' ? (
              <Txt variant="caption" color={colors.textMuted}>
                En créant un compte, vous acceptez les conditions d’utilisation et la politique de confidentialité. Vous pouvez exporter ou supprimer vos données à tout moment.
              </Txt>
            ) : null}
          </Card>

          <Row style={{ justifyContent: 'center' }} gap={SPACING.md}>
            {mode !== 'login' ? <Button label="J’ai déjà un compte" variant="ghost" compact onPress={() => { setMode('login'); setError(null); setInfo(null); }} /> : null}
            {mode !== 'register' ? <Button label="Créer un compte" variant="ghost" compact onPress={() => { setMode('register'); setError(null); setInfo(null); }} /> : null}
            {mode !== 'forgot' ? <Button label="Mot de passe oublié ?" variant="ghost" compact onPress={() => { setMode('forgot'); setError(null); setInfo(null); }} /> : null}
          </Row>
          <Button label="J’ai un code de réinitialisation" variant="ghost" compact onPress={() => router.push('/reset-password')} />
        </View>
      </KeyboardAvoidingView>
    </Screen>
  );
}
