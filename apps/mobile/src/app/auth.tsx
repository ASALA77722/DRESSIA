import { useRouter } from 'expo-router';
import { KeyRound, Lock, Mail, Sparkles, User } from 'lucide-react-native';
import { useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, View } from 'react-native';
import { apiRequest, errorMessage } from '@/api/client';
import { Banner, Badge, Button, Card, Eyebrow, Input, LinkButton, Row, Screen, SegmentedControl, Txt } from '@/components/ui';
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
  const [referralCode, setReferralCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  function switchMode(next: Mode) {
    setMode(next);
    setError(null);
    setInfo(null);
  }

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
          referralCode: referralCode.trim() || undefined,
        });
      } else {
        const res = await apiRequest<{ message: string; emailDelivered: boolean }>('/auth/forgot-password', {
          method: 'POST',
          body: { email: email.trim() },
        });
        setInfo(
          res.emailDelivered
            ? res.message
            : `${res.message} (Le serveur n’est pas configuré pour envoyer des e-mails : aucun message n’a été expédié.)`
        );
      }
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }

  return (
    <Screen scroll={false} padded={false}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1 }}>
        <ScrollView
          contentContainerStyle={styles.scrollContent}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          <View style={styles.container}>
            <View style={styles.brandBlock}>
              <View style={[styles.monogram, { backgroundColor: colors.accentSoft, borderColor: colors.accentBorder }]}>
                <Sparkles size={20} color={colors.accent} />
              </View>
              <Eyebrow>DRESSIA · ATELIER PRIVÉ</Eyebrow>
              <Txt variant="display" style={{ textAlign: 'center' }}>
                {mode === 'login' ? 'Bon retour' : mode === 'register' ? 'Créer un compte' : 'Mot de passe oublié'}
              </Txt>
              <Txt variant="body" color={colors.textMuted} style={{ textAlign: 'center', maxWidth: 340 }}>
                {mode === 'forgot'
                  ? 'Indiquez votre adresse e-mail : vous recevrez un lien de réinitialisation valable 30 minutes.'
                  : 'Votre dressing, vos essayages et vos photos restent strictement privés.'}
              </Txt>
            </View>

            {mode !== 'forgot' ? (
              <SegmentedControl
                value={mode}
                onChange={(v) => switchMode(v)}
                options={[
                  { value: 'login', label: 'Connexion' },
                  { value: 'register', label: 'Créer un compte' },
                ]}
              />
            ) : null}

            <Card variant="accent" style={{ gap: 14 }}>
              {mode === 'register' ? (
                <>
                  <Input
                    label="Prénom ou pseudonyme"
                    value={displayName}
                    onChangeText={setDisplayName}
                    autoCapitalize="words"
                    textContentType="name"
                    placeholder="Ex. : Camille"
                    leftIcon={<User size={16} color={colors.textMuted} />}
                  />
                  <Input
                    label="Code d’invitation"
                    value={invitationCode}
                    onChangeText={setInvitationCode}
                    autoCapitalize="none"
                    autoCorrect={false}
                    placeholder="Code fourni par l’administrateur"
                    leftIcon={<KeyRound size={16} color={colors.textMuted} />}
                  />
                  <Input
                    label="Code de parrainage (facultatif)"
                    value={referralCode}
                    onChangeText={setReferralCode}
                    autoCapitalize="characters"
                    autoCorrect={false}
                    placeholder="Ex. : DRS-A1B2C3"
                    leftIcon={<Sparkles size={16} color={colors.textMuted} />}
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
                leftIcon={<Mail size={16} color={colors.textMuted} />}
              />
              {mode !== 'forgot' ? (
                <Input
                  label="Mot de passe"
                  value={password}
                  onChangeText={setPassword}
                  secureTextEntry
                  textContentType={mode === 'login' ? 'password' : 'newPassword'}
                  placeholder={mode === 'register' ? '10 caractères minimum' : 'Votre mot de passe'}
                  leftIcon={<Lock size={16} color={colors.textMuted} />}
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
                <Txt variant="caption" color={colors.textMuted} style={{ textAlign: 'center' }}>
                  3 essayages standard offerts à la création de votre compte (une seule fois, sans abonnement ni carte bancaire). En créant un compte, vous acceptez les conditions d’utilisation et la politique de confidentialité.
                </Txt>
              ) : null}
            </Card>

            <Row style={{ justifyContent: 'center', flexWrap: 'wrap' }} gap={6}>
              <Badge label="3 essayages offerts" tone="accent" />
              <Badge label="Chiffré de bout en bout" tone="neutral" />
              <Badge label="Photos 100 % privées" tone="neutral" />
            </Row>

            <Row style={{ justifyContent: 'center', flexWrap: 'wrap' }} gap={SPACING.md}>
              {mode === 'forgot' ? (
                <LinkButton label="Retour à la connexion" onPress={() => switchMode('login')} />
              ) : (
                <LinkButton label="Mot de passe oublié ?" onPress={() => switchMode('forgot')} color={colors.textMuted} />
              )}
              <LinkButton label="J’ai un code de réinitialisation" onPress={() => router.push('/reset-password')} color={colors.textMuted} />
            </Row>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  scrollContent: {
    flexGrow: 1,
    justifyContent: 'center',
    paddingHorizontal: 18,
    paddingVertical: 28,
  },
  container: {
    gap: 18,
    maxWidth: 440,
    width: '100%',
    alignSelf: 'center',
  },
  brandBlock: {
    alignItems: 'center',
    gap: 8,
    marginBottom: 4,
  },
  monogram: {
    width: 48,
    height: 48,
    borderRadius: 24,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 4,
  },
});
