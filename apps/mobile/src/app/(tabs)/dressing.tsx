import { useQueryClient } from '@tanstack/react-query';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { Plus, Search, Tag, Trash2 } from 'lucide-react-native';
import { useMemo, useState } from 'react';
import { RefreshControl, ScrollView, useWindowDimensions, View } from 'react-native';
import { apiRequest, errorMessage } from '@/api/client';
import { useApiQuery } from '@/api/hooks';
import type { CustomCategory, CategoryDef, Garment, Outfit } from '@/api/types';
import { GarmentCard, RemoteImage } from '@/components/garment';
import { useToast } from '@/components/toast';
import { Button, Card, Chip, EmptyState, Input, LinkButton, Loading, Row, Screen, Txt } from '@/components/ui';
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

  const categories = useApiQuery<CategoriesResponse>(['wardrobe', 'categories'], '/wardrobe/categories');
  const query = useMemo(() => {
    const params = new URLSearchParams();
    if (category) params.set('category', category);
    if (favoritesOnly) params.set('favorite', 'true');
    if (search.trim()) params.set('q', search.trim());
    if (sort !== 'recent') params.set('sort', sort);
    const s = params.toString();
    return s ? `?${s}` : '';
  }, [category, favoritesOnly, search, sort]);
  const garments = useApiQuery<{ garments: Garment[] }>(['garments', query], `/wardrobe/garments${query}`);
  const outfits = useApiQuery<{ outfits: Outfit[] }>(['outfits'], '/wardrobe/outfits', { enabled: segment === 'outfits' });

  const cardWidth = Math.min(220, (Math.min(width, 900) - SPACING.md * 2 - SPACING.sm) / 2);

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

  return (
    <Screen refreshControl={<RefreshControl refreshing={garments.isRefetching} onRefresh={() => void garments.refetch()} tintColor={colors.accent} />}>
      <Row style={{ justifyContent: 'space-between' }}>
        <Txt variant="h1">Dressing</Txt>
        <Button label="Ajouter" onPress={() => router.push('/wardrobe/add')} icon={<Plus size={18} color={colors.onAccent} />} compact />
      </Row>

      <Row gap={SPACING.sm}>
        <Chip label="Vêtements" selected={segment === 'garments'} onPress={() => setSegment('garments')} />
        <Chip label="Tenues" selected={segment === 'outfits'} onPress={() => setSegment('outfits')} />
      </Row>

      {segment === 'garments' ? (
        <>
          <Input
            placeholder="Rechercher un nom ou une marque"
            value={search}
            onChangeText={setSearch}
            autoCapitalize="none"
            returnKeyType="search"
          />
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: SPACING.sm }}>
            <Chip label="Tout" selected={!category && !favoritesOnly} onPress={() => { setCategory(''); setFavoritesOnly(false); }} />
            <Chip label="Favoris" selected={favoritesOnly} onPress={() => setFavoritesOnly((v) => !v)} />
            {categories.data?.system.map((c) => (
              <Chip key={c.slug} label={c.label} selected={category === c.slug} onPress={() => setCategory(category === c.slug ? '' : c.slug)} />
            ))}
            {categories.data?.custom.map((c) => (
              <Chip key={c.id} label={c.label} selected={category === c.slug} onPress={() => setCategory(category === c.slug ? '' : c.slug)} />
            ))}
          </ScrollView>
          <Row style={{ justifyContent: 'space-between' }}>
            <Txt variant="caption" color={colors.textMuted}>{garments.data ? `${garments.data.garments.length} pièce${garments.data.garments.length > 1 ? 's' : ''}` : ''}</Txt>
            <Row gap={6}>
              {(['recent', 'name', 'wear', 'price'] as const).map((s) => (
                <Chip
                  key={s}
                  label={{ recent: 'Récents', name: 'Nom', wear: 'Portés', price: 'Prix' }[s]}
                  selected={sort === s}
                  onPress={() => setSort(s)}
                />
              ))}
            </Row>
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
              message={search || category || favoritesOnly ? 'Aucun résultat pour ces filtres.' : 'Ajoutez votre premier vêtement : la catégorie et la couleur sont détectées automatiquement.'}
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
              icon={<Search size={28} color={colors.textMuted} />}
            />
          )}
          <Row style={{ justifyContent: 'center' }}>
            <LinkButton label="Gérer les catégories personnalisées" onPress={() => router.push('/wardrobe/categories')} />
          </Row>
        </>
      ) : (
        <>
          <Button label="Composer une tenue" onPress={() => router.push('/wardrobe/outfit-new')} icon={<Plus size={18} color={colors.onAccent} />} />
          {outfits.isLoading ? (
            <Loading />
          ) : outfits.data && outfits.data.outfits.length ? (
            outfits.data.outfits.map((outfit) => (
              <Card key={outfit.id} style={{ gap: SPACING.sm }}>
                <Row style={{ justifyContent: 'space-between' }}>
                  <View style={{ flex: 1 }}>
                    <Txt variant="title">{outfit.name}</Txt>
                    <Txt variant="caption" color={colors.textMuted}>
                      {[outfit.occasion, outfit.season, outfit.source === 'stylist' ? 'styliste' : outfit.source === 'suggestion' ? 'suggestion' : null].filter(Boolean).join(' · ') || 'Composition libre'}
                    </Txt>
                  </View>
                  <Button label="Supprimer" variant="ghost" compact onPress={() => void removeOutfit(outfit)} icon={<Trash2 size={16} color={colors.danger} />} />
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
              </Card>
            ))
          ) : (
            <EmptyState
              title="Aucune tenue"
              message="Composez une tenue à partir de vos vêtements ou enregistrez une suggestion du styliste."
              actionLabel="Composer une tenue"
              onAction={() => router.push('/wardrobe/outfit-new')}
              icon={<Tag size={28} color={colors.textMuted} />}
            />
          )}
        </>
      )}
    </Screen>
  );
}
