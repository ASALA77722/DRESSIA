import { useQueryClient } from '@tanstack/react-query';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { CheckCircle2, Plus, Search, Shirt, Sparkles, Tag, Trash2, WandSparkles } from 'lucide-react-native';
import { useMemo, useState } from 'react';
import { RefreshControl, ScrollView, useWindowDimensions, View } from 'react-native';
import { apiRequest, errorMessage } from '@/api/client';
import { useApiQuery } from '@/api/hooks';
import type { CustomCategory, CategoryDef, Garment, Outfit, Proposal } from '@/api/types';
import { GarmentCard, ProposalCard, RemoteImage } from '@/components/garment';
import { useToast } from '@/components/toast';
import { Badge, Button, Card, Chip, EmptyState, Input, LinkButton, Loading, PageHeader, Row, Screen, SegmentedControl, Txt } from '@/components/ui';
import { useTheme } from '@/theme/ThemeProvider';
import { RADIUS, SPACING } from '@/theme/tokens';
import { useCategoryLabel } from '@/utils/labels';

interface CategoriesResponse {
  system: CategoryDef[];
  custom: CustomCategory[];
  seasons: Array<{ slug: string; label: string }>;
  occasions: Array<{ slug: string; label: string }>;
}

export default function DressingScreen() {
  const { colors } = useTheme();
  const router = useRouter();
  const toast = useToast();
  const queryClient = useQueryClient();
  const { width } = useWindowDimensions();
  const categoryLabel = useCategoryLabel();
  const params = useLocalSearchParams<{ segment?: string }>();
  const [segment, setSegment] = useState<'garments' | 'outfits'>(params.segment === 'outfits' ? 'outfits' : 'garments');
  const [category, setCategory] = useState('');
  const [favoritesOnly, setFavoritesOnly] = useState(false);
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState<'recent' | 'name' | 'wear' | 'price'>('recent');
  const [shuffleOccasion, setShuffleOccasion] = useState<string>('');
  const [shuffledProposals, setShuffledProposals] = useState<Proposal[]>([]);
  const [shuffling, setShuffling] = useState(false);

  const categories = useApiQuery<CategoriesResponse>(['wardrobe', 'categories'], '/wardrobe/categories');
  const query = useMemo(() => {
    const p = new URLSearchParams();
    if (category) p.set('category', category);
    if (favoritesOnly) p.set('favorite', 'true');
    if (search.trim()) p.set('q', search.trim());
    if (sort !== 'recent') p.set('sort', sort);
    const s = p.toString();
    return s ? `?${s}` : '';
  }, [category, favoritesOnly, search, sort]);
  const garments = useApiQuery<{ garments: Garment[] }>(['garments', query], `/wardrobe/garments${query}`);
  const outfits = useApiQuery<{ outfits: Outfit[] }>(['outfits'], '/wardrobe/outfits', { enabled: segment === 'outfits' });

  const containerWidth = Math.min(width, 760);
  const horizontalPad = width < 360 ? 28 : width >= 768 ? 48 : 36;
  const columns = width >= 560 ? 3 : 2;
  const cardWidth = Math.floor((containerWidth - horizontalPad - SPACING.sm * (columns - 1)) / columns);

  async function toggleFavorite(garment: Garment) {
    try {
      await apiRequest(`/wardrobe/garments/${garment.id}`, { method: 'PATCH', body: { isFavorite: !garment.isFavorite } });
      void queryClient.invalidateQueries({ queryKey: ['garments'] });
      void queryClient.invalidateQueries({ queryKey: ['home'] });
    } catch (err) {
      toast.show(errorMessage(err), 'error');
    }
  }

  async function removeOutfit(outfit: Outfit) {
    try {
      await apiRequest(`/wardrobe/outfits/${outfit.id}`, { method: 'DELETE' });
      toast.show('Tenue supprimée.', 'info');
      void queryClient.invalidateQueries({ queryKey: ['outfits'] });
      void queryClient.invalidateQueries({ queryKey: ['home'] });
    } catch (err) {
      toast.show(errorMessage(err), 'error');
    }
  }

  async function shuffleOutfits() {
    setShuffling(true);
    try {
      const res = await apiRequest<{ proposals: Proposal[]; reason: string | null }>('/wardrobe/outfits/suggest', {
        method: 'POST',
        body: { occasion: shuffleOccasion || null, count: 3 },
      });
      const garmentMap = new Map((garments.data?.garments ?? []).map((g) => [g.id, g]));
      const enriched = res.proposals.map((p) => ({
        ...p,
        garments: p.garmentIds.map((id) => garmentMap.get(id)).filter((g): g is Garment => Boolean(g)),
      }));
      setShuffledProposals(enriched);
      if (!enriched.length) toast.show(res.reason ?? 'Ajoutez au moins un haut et un bas pour mélanger.', 'info');
    } catch (err) {
      toast.show(errorMessage(err), 'error');
    } finally {
      setShuffling(false);
    }
  }

  async function saveShuffledProposal(proposal: Proposal) {
    try {
      await apiRequest<{ outfit: Outfit }>('/wardrobe/outfits', {
        method: 'POST',
        body: {
          name: proposal.title,
          garmentIds: proposal.garmentIds,
          source: 'suggestion',
          explanation: proposal.explanation,
          occasion: proposal.occasion ?? null,
          season: proposal.season ?? null,
        },
      });
      toast.show('Tenue enregistrée dans votre dressing.', 'success');
      void queryClient.invalidateQueries({ queryKey: ['outfits'] });
      void queryClient.invalidateQueries({ queryKey: ['home'] });
    } catch (err) {
      toast.show(errorMessage(err), 'error');
    }
  }

  async function markOutfitWorn(outfit: Outfit) {
    try {
      await Promise.all(
        outfit.items.map((item) => apiRequest(`/wardrobe/garments/${item.garment.id}/worn`, { method: 'POST' }))
      );
      toast.show(`« ${outfit.name} » marquée portée aujourd’hui (+1 port).`, 'success');
      void queryClient.invalidateQueries({ queryKey: ['garments'] });
      void queryClient.invalidateQueries({ queryKey: ['home'] });
    } catch (err) {
      toast.show(errorMessage(err), 'error');
    }
  }

  return (
    <Screen refreshControl={<RefreshControl refreshing={garments.isRefetching} onRefresh={() => void garments.refetch()} tintColor={colors.accent} />}>
      <PageHeader
        eyebrow="GARDE-ROBE"
        title="Dressing"
        right={
          <Button
            label="Ajouter"
            onPress={() => router.push('/wardrobe/add')}
            icon={<Plus size={16} color={colors.onAccent} />}
            compact
          />
        }
      />

      <SegmentedControl
        value={segment}
        onChange={setSegment}
        options={[
          { value: 'garments', label: 'Vêtements' },
          { value: 'outfits', label: 'Tenues' },
        ]}
      />

      {segment === 'garments' ? (
        <>
          <Input
            placeholder="Rechercher un nom ou une marque"
            value={search}
            onChangeText={setSearch}
            autoCapitalize="none"
            returnKeyType="search"
            leftIcon={<Search size={16} color={colors.textMuted} />}
          />
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: SPACING.sm }}>
            <Chip
              label="Tout"
              selected={!category && !favoritesOnly}
              onPress={() => {
                setCategory('');
                setFavoritesOnly(false);
              }}
            />
            <Chip label="Favoris" selected={favoritesOnly} onPress={() => setFavoritesOnly((v) => !v)} />
            {categories.data?.system.map((c) => (
              <Chip key={c.slug} label={c.label} selected={category === c.slug} onPress={() => setCategory(category === c.slug ? '' : c.slug)} />
            ))}
            {categories.data?.custom.map((c) => (
              <Chip key={c.id} label={c.label} selected={category === c.slug} onPress={() => setCategory(category === c.slug ? '' : c.slug)} />
            ))}
          </ScrollView>

          <Row style={{ justifyContent: 'space-between', flexWrap: 'wrap' }} gap={SPACING.sm}>
            <Txt variant="caption" color={colors.textMuted}>
              {garments.data ? `${garments.data.garments.length} pièce${garments.data.garments.length > 1 ? 's' : ''}` : ''}
            </Txt>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
              {(['recent', 'name', 'wear', 'price'] as const).map((s) => (
                <Chip
                  key={s}
                  label={{ recent: 'Récents', name: 'Nom', wear: 'Portés', price: 'Prix' }[s]}
                  selected={sort === s}
                  onPress={() => setSort(s)}
                />
              ))}
            </ScrollView>
          </Row>

          {garments.isLoading ? (
            <Loading />
          ) : garments.error ? (
            <EmptyState title="Chargement impossible" message={errorMessage(garments.error)} actionLabel="Réessayer" onAction={() => void garments.refetch()} />
          ) : garments.data && garments.data.garments.length ? (
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: SPACING.sm }}>
              {garments.data.garments.map((g) => (
                <GarmentCard
                  key={g.id}
                  garment={g}
                  width={cardWidth}
                  categoryLabel={categoryLabel(g.category)}
                  onPress={() => router.push({ pathname: '/wardrobe/[id]', params: { id: g.id } })}
                  onToggleFavorite={() => void toggleFavorite(g)}
                />
              ))}
            </View>
          ) : (
            <EmptyState
              title="Aucun vêtement"
              message={
                search || category || favoritesOnly
                  ? 'Aucun résultat pour ces filtres.'
                  : 'Ajoutez votre premier vêtement : la catégorie et la couleur sont détectées automatiquement.'
              }
              actionLabel={search || category || favoritesOnly ? 'Effacer les filtres' : 'Ajouter un vêtement'}
              onAction={() => {
                if (search || category || favoritesOnly) {
                  setSearch('');
                  setCategory('');
                  setFavoritesOnly(false);
                } else {
                  router.push('/wardrobe/add');
                }
              }}
              icon={search || category || favoritesOnly ? <Search size={24} color={colors.accent} /> : <Shirt size={24} color={colors.accent} />}
            />
          )}

          <Row style={{ justifyContent: 'center', paddingTop: 4 }}>
            <LinkButton label="Gérer les catégories personnalisées" onPress={() => router.push('/wardrobe/categories')} />
          </Row>
        </>
      ) : (
        <>
          <Card variant="accent" style={{ gap: SPACING.sm }}>
            <Row style={{ justifyContent: 'space-between', alignItems: 'center' }}>
              <View style={{ flex: 1, gap: 2 }}>
                <Txt variant="title">Surprenez-moi · Mélanger</Txt>
                <Txt variant="caption" color={colors.textMuted}>
                  Combinez vos pièces en nouvelles tenues selon l’occasion.
                </Txt>
              </View>
              <Button
                label="Mélanger"
                compact
                loading={shuffling}
                onPress={() => void shuffleOutfits()}
                icon={<Sparkles size={14} color={colors.onAccent} />}
              />
            </Row>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
              {[
                { slug: '', label: 'Toutes' },
                { slug: 'quotidien', label: 'Quotidien' },
                { slug: 'travail', label: 'Travail' },
                { slug: 'soiree', label: 'Soirée' },
                { slug: 'rendez-vous', label: 'Rendez-vous' },
              ].map((occ) => (
                <Chip
                  key={occ.slug || 'all'}
                  label={occ.label}
                  selected={shuffleOccasion === occ.slug}
                  onPress={() => setShuffleOccasion(occ.slug)}
                />
              ))}
            </ScrollView>
          </Card>

          {shuffledProposals.map((proposal, index) => (
            <ProposalCard
              key={`shuffle-${proposal.title}-${index}`}
              proposal={proposal}
              onTryOn={() => router.push({ pathname: '/tryon', params: { garmentIds: proposal.garmentIds.slice(0, 4).join(',') } })}
              onSave={() => void saveShuffledProposal(proposal)}
            />
          ))}

          <Button label="Composer une tenue" onPress={() => router.push('/wardrobe/outfit-new')} icon={<Plus size={17} color={colors.onAccent} />} />
          {outfits.isLoading ? (
            <Loading />
          ) : outfits.data && outfits.data.outfits.length ? (
            outfits.data.outfits.map((outfit) => (
              <Card key={outfit.id} style={{ gap: SPACING.sm }}>
                <Row style={{ justifyContent: 'space-between', alignItems: 'flex-start' }}>
                  <View style={{ flex: 1, gap: 4 }}>
                    <Txt variant="title">{outfit.name}</Txt>
                    <Row gap={6} style={{ flexWrap: 'wrap' }}>
                      {outfit.occasion ? <Badge label={outfit.occasion} /> : null}
                      {outfit.season ? <Badge label={outfit.season} /> : null}
                      {outfit.source === 'stylist' ? <Badge label="Styliste" tone="accent" /> : null}
                      {outfit.source === 'suggestion' ? <Badge label="Suggestion" tone="accent" /> : null}
                    </Row>
                  </View>
                  <Button label="Supprimer" variant="ghost" compact onPress={() => void removeOutfit(outfit)} icon={<Trash2 size={15} color={colors.danger} />} />
                </Row>
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: SPACING.sm }}>
                  {outfit.items.map((item) => (
                    <View key={item.garment.id} style={{ width: 84, gap: 4 }}>
                      <RemoteImage uri={item.garment.signedUrl} style={{ width: 84, height: 112, borderRadius: RADIUS.sm }} />
                      <Txt variant="caption" color={colors.textMuted} numberOfLines={1}>{item.garment.name}</Txt>
                    </View>
                  ))}
                </ScrollView>
                {outfit.explanation ? <Txt variant="body" color={colors.textMuted}>{outfit.explanation}</Txt> : null}
                <Row gap={SPACING.xs} style={{ flexWrap: 'wrap' }}>
                  <Button
                    label="Essayer sur moi"
                    compact
                    onPress={() => router.push({ pathname: '/tryon', params: { garmentIds: outfit.items.slice(0, 4).map((i) => i.garment.id).join(',') } })}
                    icon={<WandSparkles size={14} color={colors.onAccent} />}
                  />
                  <Button
                    label="Portée aujourd’hui"
                    variant="secondary"
                    compact
                    onPress={() => void markOutfitWorn(outfit)}
                    icon={<CheckCircle2 size={14} color={colors.text} />}
                  />
                </Row>
              </Card>
            ))
          ) : (
            <EmptyState
              title="Aucune tenue"
              message="Composez une tenue à partir de vos vêtements ou enregistrez une suggestion du styliste."
              actionLabel="Composer une tenue"
              onAction={() => router.push('/wardrobe/outfit-new')}
              icon={<Tag size={24} color={colors.accent} />}
            />
          )}
        </>
      )}
    </Screen>
  );
}
