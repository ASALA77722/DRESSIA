import { useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { Check, Sparkles } from 'lucide-react-native';
import { useState } from 'react';
import { Pressable, useWindowDimensions, View } from 'react-native';
import { apiRequest, errorMessage } from '@/api/client';
import { useApiQuery } from '@/api/hooks';
import type { Catalog, Garment, Outfit, Proposal } from '@/api/types';
import { RemoteImage } from '@/components/garment';
import { useToast } from '@/components/toast';
import { Banner, Button, Card, Chip, EmptyState, Input, Loading, PageHeader, Row, Screen, SectionTitle, Txt } from '@/components/ui';
import { useTheme } from '@/theme/ThemeProvider';
import { RADIUS, SPACING } from '@/theme/tokens';

/** Composition d'une tenue : sélection manuelle ou propositions calculées à partir du dressing. */
export default function NewOutfitScreen() {
  const { colors } = useTheme();
  const router = useRouter();
  const toast = useToast();
  const queryClient = useQueryClient();
  const { width } = useWindowDimensions();
  const garments = useApiQuery<{ garments: Garment[] }>(['garments'], '/wardrobe/garments');
  const catalog = useApiQuery<Catalog>(['catalog'], '/catalog');
  const [name, setName] = useState('');
  const [occasion, setOccasion] = useState('');
  const [season, setSeason] = useState('');
  const [selected, setSelected] = useState<string[]>([]);
  const [proposals, setProposals] = useState<Proposal[]>([]);
  const [reason, setReason] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const list = garments.data?.garments ?? [];
  const byId = new Map(list.map((g) => [g.id, g]));
  const horizontalPad = width < 360 ? 28 : width >= 768 ? 48 : 36;
  const cols = width >= 560 ? 4 : 3;
  const tile = Math.floor((Math.min(width, 760) - horizontalPad - SPACING.sm * (cols - 1)) / cols);

  function toggle(id: string) {
    setSelected((current) => (current.includes(id) ? current.filter((x) => x !== id) : [...current, id]));
  }

  async function suggest() {
    setLoading(true);
    setError(null);
    try {
      const res = await apiRequest<{ proposals: Proposal[]; engine: string; reason: string | null }>('/wardrobe/outfits/suggest', {
        method: 'POST',
        body: { occasion: occasion || null, season: season || null, count: 3, mustInclude: selected.slice(0, 3) },
      });
      setProposals(res.proposals);
      setReason(res.reason);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }

  async function save() {
    if (!selected.length) {
      setError('Choisissez au moins un vêtement.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const defaultName = [catalog.data?.occasions.find((o) => o.slug === occasion)?.label, catalog.data?.seasons.find((s) => s.slug === season)?.label]
        .filter(Boolean)
        .join(' · ');
      await apiRequest<{ outfit: Outfit }>('/wardrobe/outfits', {
        method: 'POST',
        body: {
          name: name.trim() || defaultName || `Tenue du ${new Date().toLocaleDateString('fr-FR')}`,
          garmentIds: selected,
          occasion: occasion || null,
          season: season || null,
          source: 'manual',
        },
      });
      void queryClient.invalidateQueries({ queryKey: ['outfits'] });
      void queryClient.invalidateQueries({ queryKey: ['home'] });
      toast.show('Tenue enregistrée.', 'success');
      router.replace({ pathname: '/(tabs)/dressing', params: { segment: 'outfits' } });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Screen>
      <PageHeader eyebrow="LOOKBOOK" title="Composer une tenue" />

      <Input label="Nom de la tenue" value={name} onChangeText={setName} placeholder="Ex. : Tenue de bureau" />

      <Txt variant="label" color={colors.textMuted}>Occasion</Txt>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: SPACING.sm }}>
        {catalog.data?.occasions.map((o) => (
          <Chip key={o.slug} label={o.label} selected={occasion === o.slug} onPress={() => setOccasion(occasion === o.slug ? '' : o.slug)} />
        ))}
      </View>
      <Txt variant="label" color={colors.textMuted}>Saison</Txt>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: SPACING.sm }}>
        {catalog.data?.seasons.map((s) => (
          <Chip key={s.slug} label={s.label} selected={season === s.slug} onPress={() => setSeason(season === s.slug ? '' : s.slug)} />
        ))}
      </View>

      <SectionTitle>Vêtements</SectionTitle>
      {garments.isLoading ? (
        <Loading />
      ) : list.length ? (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: SPACING.sm }}>
          {list.map((g) => {
            const active = selected.includes(g.id);
            return (
              <Pressable key={g.id} accessibilityRole="button" accessibilityState={{ selected: active }} onPress={() => toggle(g.id)} style={{ width: tile }}>
                <RemoteImage
                  uri={g.signedUrl}
                  style={{ width: tile, height: tile * 4 / 3, borderRadius: RADIUS.md, borderWidth: active ? 2.5 : 1, borderColor: active ? colors.accent : colors.border }}
                />
                {active ? (
                  <View style={{ position: 'absolute', top: 8, right: 8, width: 24, height: 24, borderRadius: 12, backgroundColor: colors.accent, alignItems: 'center', justifyContent: 'center' }}>
                    <Check size={14} color={colors.onAccent} />
                  </View>
                ) : null}
                <Txt variant="caption" numberOfLines={1} style={{ marginTop: 6 }}>{g.name}</Txt>
              </Pressable>
            );
          })}
        </View>
      ) : (
        <EmptyState title="Dressing vide" message="Ajoutez des vêtements avant de composer une tenue." actionLabel="Ajouter un vêtement" onAction={() => router.push('/wardrobe/add')} />
      )}

      <SectionTitle>Propositions automatiques</SectionTitle>
      <Txt variant="caption" color={colors.textMuted}>
        Calculées à partir de votre dressing (harmonie des couleurs, occasion, saison). Les vêtements sélectionnés sont imposés.
      </Txt>
      <Button label="Proposer des tenues" variant="secondary" onPress={() => void suggest()} loading={loading} icon={<Sparkles size={17} color={colors.text} />} />
      {reason ? <Banner tone="info" title="Aucune proposition" message={reason} /> : null}
      {proposals.map((proposal, index) => (
        <Card key={`${proposal.title}-${index}`} style={{ gap: SPACING.sm }}>
          <Txt variant="title">{proposal.title}</Txt>
          <Row gap={SPACING.sm} style={{ flexWrap: 'wrap' }}>
            {proposal.garmentIds.map((id) => {
              const g = byId.get(id);
              return g ? (
                <View key={id} style={{ width: 72, gap: 4 }}>
                  <RemoteImage uri={g.signedUrl} style={{ width: 72, height: 96, borderRadius: RADIUS.sm }} />
                  <Txt variant="caption" color={colors.textMuted} numberOfLines={1}>{g.name}</Txt>
                </View>
              ) : null;
            })}
          </Row>
          <Txt variant="body" color={colors.textMuted}>{proposal.explanation}</Txt>
          <Button label="Utiliser cette tenue" variant="ghost" compact onPress={() => { setSelected(proposal.garmentIds); setName(proposal.title); }} />
        </Card>
      ))}

      {error ? <Banner tone="error" title="Erreur" message={error} /> : null}
      <Button label={`Enregistrer la tenue (${selected.length} pièce${selected.length > 1 ? 's' : ''})`} onPress={() => void save()} loading={saving} disabled={!selected.length} />
    </Screen>
  );
}
