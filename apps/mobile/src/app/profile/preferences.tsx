import { useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { apiRequest, errorMessage } from '@/api/client';
import { useApiQuery } from '@/api/hooks';
import type { AccountSummary, Catalog } from '@/api/types';
import { useToast } from '@/components/toast';
import { Button, Card, Chip, Divider, Input, Loading, PageHeader, Row, Screen, SectionTitle, Txt } from '@/components/ui';
import { useAuth } from '@/store/auth';
import { useTheme } from '@/theme/ThemeProvider';
import { SPACING } from '@/theme/tokens';

const STYLES = ['Classique', 'Décontracté', 'Minimaliste', 'Élégant', 'Sportswear', 'Bohème', 'Streetwear', 'Romantique'];
const RECOMMENDATIONS: Array<{ key: 'unworn' | 'complete' | 'favorite' | 'season'; label: string; description: string }> = [
  { key: 'unworn', label: 'Pièces jamais portées', description: 'Rappeler les vêtements qui n’ont pas encore été portés' },
  { key: 'complete', label: 'Compléter le dressing', description: 'Signaler les catégories manquantes (haut, bas, chaussures…)' },
  { key: 'favorite', label: 'Autour des favoris', description: 'Proposer une tenue construite autour d’un favori' },
  { key: 'season', label: 'Préparer la saison', description: 'Signaler l’absence de pièces pour la saison en cours' },
];

/** Préférences du compte : identité, couleurs, styles, tailles et recommandations. */
export default function PreferencesScreen() {
  const { user, preferences, savePreferences, refresh } = useAuth();
  const { colors } = useTheme();
  const toast = useToast();
  const router = useRouter();
  const catalog = useApiQuery<Catalog>(['catalog'], '/catalog');
  const [displayName, setDisplayName] = useState(user?.displayName ?? '');
  const [favoriteColors, setFavoriteColors] = useState<string[]>([]);
  const [styles, setStyles] = useState<string[]>([]);
  const [sizes, setSizes] = useState<Record<string, string>>({});
  const [personalization, setPersonalization] = useState(true);
  const [recommendationPrefs, setRecommendationPrefs] = useState<Record<string, boolean>>({});
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!preferences) return;
    setFavoriteColors(preferences.favoriteColors);
    setStyles(preferences.preferredStyles);
    setSizes(preferences.sizes);
    setPersonalization(preferences.personalizationEnabled);
    setRecommendationPrefs(preferences.recommendationPrefs);
  }, [preferences]);

  function toggle(list: string[], value: string): string[] {
    return list.includes(value) ? list.filter((v) => v !== value) : [...list, value];
  }

  async function saveName() {
    if (displayName.trim().length < 1) {
      toast.show('Le nom ne peut pas être vide.', 'error');
      return;
    }
    setSaving(true);
    try {
      await apiRequest<AccountSummary>('/profile', { method: 'PATCH', body: { displayName: displayName.trim() } });
      await refresh();
      toast.show('Profil mis à jour.', 'success');
    } catch (err) {
      toast.show(errorMessage(err), 'error');
    } finally {
      setSaving(false);
    }
  }

  async function save() {
    setSaving(true);
    try {
      await savePreferences({ favoriteColors, preferredStyles: styles, sizes, personalizationEnabled: personalization, recommendationPrefs });
      toast.show('Préférences enregistrées.', 'success');
      if (router.canGoBack()) router.back();
      else router.replace('/profil');
    } catch (err) {
      toast.show(errorMessage(err), 'error');
    } finally {
      setSaving(false);
    }
  }

  if (!preferences) return <Screen scroll={false}><Loading /></Screen>;

  return (
    <Screen>
      <PageHeader
        eyebrow="SUR MESURE"
        title="Préférences"
        subtitle="Affinez vos couleurs, styles et tailles pour des tenues adaptées."
      />

      <SectionTitle>Identité</SectionTitle>
      <Card style={{ gap: SPACING.sm }}>
        <Input label="Nom affiché" value={displayName} onChangeText={setDisplayName} />
        <Row style={{ justifyContent: 'flex-end' }}>
          <Button label="Enregistrer le nom" variant="secondary" compact onPress={() => void saveName()} loading={saving} />
        </Row>
      </Card>

      <SectionTitle>Couleurs préférées</SectionTitle>
      <Card>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: SPACING.sm }}>
          {catalog.data?.colors.map((c) => (
            <Chip key={c.slug} label={c.label} color={c.hex} selected={favoriteColors.includes(c.slug)} onPress={() => setFavoriteColors((v) => toggle(v, c.slug))} />
          ))}
        </View>
      </Card>

      <SectionTitle>Styles</SectionTitle>
      <Card>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: SPACING.sm }}>
          {STYLES.map((style) => (
            <Chip key={style} label={style} selected={styles.includes(style)} onPress={() => setStyles((v) => toggle(v, style))} />
          ))}
        </View>
      </Card>

      <SectionTitle>Tailles</SectionTitle>
      <Card style={{ gap: SPACING.sm }}>
        <Row gap={SPACING.sm}>
          <Input label="Hauts" value={sizes.top ?? ''} onChangeText={(v) => setSizes((s) => ({ ...s, top: v }))} placeholder="Ex. : M" style={{ flex: 1 }} />
          <Input label="Bas" value={sizes.bottom ?? ''} onChangeText={(v) => setSizes((s) => ({ ...s, bottom: v }))} placeholder="Ex. : 38" style={{ flex: 1 }} />
        </Row>
        <Input label="Chaussures" value={sizes.shoes ?? ''} onChangeText={(v) => setSizes((s) => ({ ...s, shoes: v }))} placeholder="Ex. : 39" />
      </Card>

      <SectionTitle>Recommandations</SectionTitle>
      <Card style={{ gap: SPACING.sm }}>
        <Txt variant="body" color={colors.textMuted}>
          Les recommandations utilisent uniquement les informations de votre dressing (catégories, couleurs, favoris, saison). Aucune caractéristique sensible n’est déduite de vos photos.
        </Txt>
        <Divider />
        <Row style={{ justifyContent: 'space-between' }}>
          <Txt variant="label">Personnalisation</Txt>
          <Chip label={personalization ? 'Activée' : 'Désactivée'} selected={personalization} onPress={() => setPersonalization((v) => !v)} />
        </Row>
        {personalization
          ? RECOMMENDATIONS.map((item) => (
              <View key={item.key} style={{ gap: SPACING.sm }}>
                <Divider />
                <Row style={{ justifyContent: 'space-between' }} gap={SPACING.sm}>
                  <View style={{ flex: 1, gap: 2 }}>
                    <Txt variant="label">{item.label}</Txt>
                    <Txt variant="caption" color={colors.textMuted}>{item.description}</Txt>
                  </View>
                  <Chip
                    label={recommendationPrefs[item.key] !== false ? 'Active' : 'Inactive'}
                    selected={recommendationPrefs[item.key] !== false}
                    onPress={() => setRecommendationPrefs((p) => ({ ...p, [item.key]: p[item.key] === false }))}
                  />
                </Row>
              </View>
            ))
          : null}
      </Card>

      <Button label="Enregistrer les préférences" onPress={() => void save()} loading={saving} />
    </Screen>
  );
}
