import { useQueryClient } from '@tanstack/react-query';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { Camera, ExternalLink, Heart, Search, ShoppingBag, SlidersHorizontal, X } from 'lucide-react-native';
import { useEffect, useRef, useState } from 'react';
import { Linking, Pressable, ScrollView, View } from 'react-native';
import { apiRequest, errorMessage } from '@/api/client';
import { formatPrice, useApiQuery } from '@/api/hooks';
import type { Catalog, Product, SearchResult } from '@/api/types';
import { RemoteImage } from '@/components/garment';
import { useToast } from '@/components/toast';
import { Badge, Banner, Button, Card, Chip, EmptyState, Input, Loading, PageHeader, Row, Screen, SegmentedControl, Txt } from '@/components/ui';
import { pickImage, uploadImage } from '@/utils/picker';
import { useTheme } from '@/theme/ThemeProvider';
import { RADIUS, SPACING } from '@/theme/tokens';

export default function ShoppingScreen() {
  const { colors } = useTheme();
  const router = useRouter();
  const routeParams = useLocalSearchParams<{ q?: string }>();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [segment, setSegment] = useState<'search' | 'favorites'>('search');
  const [query, setQuery] = useState(routeParams.q ?? '');
  const [showFilters, setShowFilters] = useState(false);
  const [category, setCategory] = useState('');
  const [color, setColor] = useState('');
  const [minPrice, setMinPrice] = useState('');
  const [maxPrice, setMaxPrice] = useState('');
  const [sort, setSort] = useState<'best' | 'price_asc' | 'price_desc' | 'newest'>('best');
  const [result, setResult] = useState<SearchResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [compare, setCompare] = useState<string[]>([]);
  const autoQueryRef = useRef<string | null>(null);

  const catalog = useApiQuery<Catalog>(['catalog'], '/catalog');
  const favorites = useApiQuery<{ products: Product[] }>(['shopping', 'favorites'], '/shopping/favorites', { enabled: segment === 'favorites' });

  function params(extra: Record<string, string> = {}, queryOverride?: string) {
    const p = new URLSearchParams(extra);
    const activeQ = (queryOverride ?? query).trim();
    if (activeQ) p.set('q', activeQ);
    if (category) p.set('category', category);
    if (color) p.set('color', color);
    if (minPrice) p.set('minPrice', minPrice);
    if (maxPrice) p.set('maxPrice', maxPrice);
    if (sort !== 'best') p.set('sort', sort);
    return p;
  }

  async function search(queryOverride?: string) {
    if (queryOverride !== undefined) setQuery(queryOverride);
    setLoading(true);
    setError(null);
    try {
      const data = await apiRequest<SearchResult>(`/shopping/search?${params({}, queryOverride).toString()}`);
      setResult(data);
      setCompare([]);
    } catch (err) {
      setResult(null);
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    const incoming = routeParams.q?.trim();
    if (!incoming || autoQueryRef.current === incoming) return;
    autoQueryRef.current = incoming;
    setSegment('search');
    void search(incoming);
  }, [routeParams.q]);

  async function searchByPhoto() {
    setError(null);
    try {
      const asset = await pickImage('library');
      if (!asset) return;
      setLoading(true);
      const file = await uploadImage('garment', asset);
      const p = params({ fileId: file.id });
      p.delete('q');
      const data = await apiRequest<SearchResult>('/shopping/search/photo', { method: 'POST', body: Object.fromEntries(p.entries()) });
      setResult(data);
      setCompare([]);
    } catch (err) {
      setResult(null);
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }

  async function toggleFavorite(product: Product) {
    try {
      await apiRequest(`/shopping/favorites/${product.id}`, { method: product.isFavorite ? 'DELETE' : 'POST' });
      setResult((r) => (r ? { ...r, products: r.products.map((p) => (p.id === product.id ? { ...p, isFavorite: !p.isFavorite } : p)) } : r));
      void queryClient.invalidateQueries({ queryKey: ['shopping', 'favorites'] });
    } catch (err) {
      toast.show(errorMessage(err), 'error');
    }
  }

  function toggleCompare(id: string) {
    setCompare((c) => (c.includes(id) ? c.filter((x) => x !== id) : c.length < 3 ? [...c, id] : c));
  }

  const compared = (result?.products ?? []).filter((p) => compare.includes(p.id));

  return (
    <Screen>
      <PageHeader eyebrow="SÉLECTION VÉRIFIÉE" title="Shopping" />

      <SegmentedControl
        value={segment}
        onChange={setSegment}
        options={[
          { value: 'search', label: 'Recherche' },
          { value: 'favorites', label: 'Favoris' },
        ]}
      />

      {segment === 'search' ? (
        <>
          <Row gap={SPACING.sm} style={{ alignItems: 'center', flexWrap: 'wrap' }}>
            <Input
              placeholder="Rechercher un article, une matière…"
              value={query}
              onChangeText={setQuery}
              onSubmitEditing={() => void search()}
              returnKeyType="search"
              leftIcon={<Search size={16} color={colors.textMuted} />}
              style={{ flex: 1, minWidth: 180 }}
            />
            <Button label="Chercher" onPress={() => void search()} loading={loading} compact style={{ minHeight: 46, paddingHorizontal: 18 }} />
          </Row>
          <Row gap={SPACING.sm} style={{ flexWrap: 'wrap' }}>
            <Button label="Par photo" variant="secondary" compact onPress={() => void searchByPhoto()} icon={<Camera size={15} color={colors.text} />} />
            <Button
              label={showFilters ? 'Masquer les filtres' : 'Filtres'}
              variant={showFilters ? 'secondary' : 'outline'}
              compact
              onPress={() => setShowFilters((v) => !v)}
              icon={<SlidersHorizontal size={15} color={colors.text} />}
            />
          </Row>

          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
            {['Blazer noir', 'Robe satin', 'Bottes cuir', 'Chemise lin', 'Manteau camel'].map((idea) => (
              <Chip key={idea} label={idea} selected={query === idea} onPress={() => void search(idea)} />
            ))}
          </ScrollView>

          {showFilters ? (
            <Card style={{ gap: SPACING.sm }}>
              <Txt variant="label">Catégorie</Txt>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: SPACING.sm }}>
                <Chip label="Toutes" selected={!category} onPress={() => setCategory('')} />
                {catalog.data?.categories.map((c) => (
                  <Chip key={c.slug} label={c.label} selected={category === c.slug} onPress={() => setCategory(category === c.slug ? '' : c.slug)} />
                ))}
              </ScrollView>
              <Txt variant="label">Couleur</Txt>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: SPACING.sm }}>
                <Chip label="Toutes" selected={!color} onPress={() => setColor('')} />
                {catalog.data?.colors.map((c) => (
                  <Chip key={c.slug} label={c.label} color={c.hex} selected={color === c.slug} onPress={() => setColor(color === c.slug ? '' : c.slug)} />
                ))}
              </ScrollView>
              <Row gap={SPACING.sm}>
                <Input label="Prix min (€)" value={minPrice} onChangeText={setMinPrice} keyboardType="numeric" style={{ flex: 1 }} />
                <Input label="Prix max (€)" value={maxPrice} onChangeText={setMaxPrice} keyboardType="numeric" style={{ flex: 1 }} />
              </Row>
              <Txt variant="label">Tri</Txt>
              <Row gap={SPACING.sm} style={{ flexWrap: 'wrap' }}>
                {(['best', 'price_asc', 'price_desc', 'newest'] as const).map((s) => (
                  <Chip key={s} label={{ best: 'Pertinence', price_asc: 'Prix croissant', price_desc: 'Prix décroissant', newest: 'Nouveautés' }[s]} selected={sort === s} onPress={() => setSort(s)} />
                ))}
              </Row>
            </Card>
          ) : null}

          {error ? <Banner tone="warning" title="Recherche impossible" message={error} /> : null}
          {loading ? <Loading label="Recherche en cours…" /> : null}

          {result ? (
            <>
              <Card style={{ gap: 6 }}>
                <Row style={{ justifyContent: 'space-between' }}>
                  <Txt variant="label">Source : {result.source.name}</Txt>
                  <Badge label={`${result.total} résultat${result.total > 1 ? 's' : ''}`} tone="accent" />
                </Row>
                <Txt variant="caption" color={colors.textMuted}>
                  Pour « {result.query} ». {result.notice}
                </Txt>
                {result.detected ? (
                  <Txt variant="caption" color={colors.textMuted}>
                    Photo reconnue : {result.detected.type ?? 'type non reconnu'} · {result.detected.colorLabel}
                  </Txt>
                ) : null}
              </Card>

              {compared.length >= 2 ? (
                <Card variant="accent" style={{ gap: SPACING.sm }}>
                  <Row style={{ justifyContent: 'space-between' }}>
                    <Txt variant="title">Comparaison ({compared.length})</Txt>
                    <Button label="Fermer" variant="ghost" compact onPress={() => setCompare([])} icon={<X size={15} color={colors.textMuted} />} />
                  </Row>
                  <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                    <View style={{ flexDirection: 'row', gap: SPACING.sm }}>
                      {compared.map((p) => {
                        const offer = p.offers[0];
                        return (
                          <View key={p.id} style={{ width: 170, gap: 5 }}>
                            <RemoteImage uri={p.imageUrl} style={{ width: 170, height: 205, borderRadius: RADIUS.sm }} />
                            <Txt variant="label" numberOfLines={2}>{p.title}</Txt>
                            <Txt variant="title" color={colors.accent}>{formatPrice(offer?.priceCents, offer?.currency)}</Txt>
                            <Txt variant="caption" color={colors.textMuted}>Livraison : {offer?.shippingCents != null ? formatPrice(offer.shippingCents, offer.currency) : 'à vérifier'}</Txt>
                            <Txt variant="caption" color={colors.textMuted}>Vendeur : {offer?.shopName ?? '—'}</Txt>
                            <Txt variant="caption" color={colors.textMuted}>Disponibilité : à vérifier sur le site</Txt>
                          </View>
                        );
                      })}
                    </View>
                  </ScrollView>
                </Card>
              ) : null}

              {result.products.length ? (
                result.products.map((product) => {
                  const offer = product.offers[0];
                  return (
                    <Card key={product.id} style={{ gap: SPACING.sm }}>
                      <Row style={{ alignItems: 'flex-start' }} gap={SPACING.md}>
                        <Pressable onPress={() => router.push({ pathname: '/shopping/product', params: { id: product.id } })}>
                          <RemoteImage uri={product.imageUrl} style={{ width: 96, height: 128, borderRadius: RADIUS.sm }} />
                        </Pressable>
                        <View style={{ flex: 1, gap: 5 }}>
                          <Txt variant="title" numberOfLines={2}>{product.title}</Txt>
                          <Txt variant="h2">{formatPrice(offer?.priceCents, offer?.currency)}</Txt>
                          {offer?.previousPriceCents ? (
                            <Txt variant="caption" color={colors.textMuted}>Prix précédent : {formatPrice(offer.previousPriceCents, offer.currency)}</Txt>
                          ) : null}
                          <Txt variant="caption" color={colors.textMuted}>{offer?.shopName ?? product.source}</Txt>
                          <Row gap={SPACING.sm} style={{ marginTop: 6, flexWrap: 'wrap' }}>
                            <Button label="Comparer" variant={compare.includes(product.id) ? 'primary' : 'secondary'} compact onPress={() => toggleCompare(product.id)} />
                            <Pressable accessibilityRole="button" accessibilityLabel="Favori" onPress={() => void toggleFavorite(product)} style={{ padding: 6 }}>
                              <Heart size={19} color={product.isFavorite ? colors.accent : colors.textMuted} fill={product.isFavorite ? colors.accent : 'transparent'} />
                            </Pressable>
                            {offer ? (
                              <Pressable accessibilityRole="link" accessibilityLabel="Ouvrir l’offre officielle" onPress={() => void Linking.openURL(offer.offerUrl)} style={{ padding: 6 }}>
                                <ExternalLink size={19} color={colors.text} />
                              </Pressable>
                            ) : null}
                          </Row>
                        </View>
                      </Row>
                    </Card>
                  );
                })
              ) : (
                <EmptyState title="Aucun résultat" message="Aucune annonce ne correspond à cette recherche." icon={<Search size={24} color={colors.accent} />} />
              )}
            </>
          ) : !loading && !error ? (
            <EmptyState
              title="Trouvez votre prochaine pièce"
              message="Recherchez par mot-clé ou à partir d’une photo. Les résultats proviennent uniquement de boutiques réellement connectées : aucun produit ni prix n’est inventé."
              icon={<ShoppingBag size={24} color={colors.accent} />}
            />
          ) : null}
        </>
      ) : favorites.isLoading ? (
        <Loading />
      ) : favorites.data && favorites.data.products.length ? (
        favorites.data.products.map((product) => {
          const offer = product.offers[0];
          return (
            <Card key={product.id}>
              <Row style={{ alignItems: 'flex-start' }} gap={SPACING.md}>
                <RemoteImage uri={product.imageUrl} style={{ width: 84, height: 112, borderRadius: RADIUS.sm }} />
                <View style={{ flex: 1, gap: 5 }}>
                  <Txt variant="title" numberOfLines={2}>{product.title}</Txt>
                  <Txt variant="h2">{formatPrice(offer?.priceCents, offer?.currency)}</Txt>
                  <Txt variant="caption" color={colors.textMuted}>
                    Vérifié le {new Date(offer?.sourceVerifiedAt ?? Date.now()).toLocaleDateString('fr-FR')}
                  </Txt>
                  <Row gap={SPACING.sm} style={{ marginTop: 4, flexWrap: 'wrap' }}>
                    <Button label="Voir" variant="secondary" compact onPress={() => router.push({ pathname: '/shopping/product', params: { id: product.id } })} />
                    {offer ? <Button label="Offre officielle" variant="ghost" compact onPress={() => void Linking.openURL(offer.offerUrl)} /> : null}
                  </Row>
                </View>
              </Row>
            </Card>
          );
        })
      ) : (
        <EmptyState
          title="Aucun favori"
          message="Enregistrez les articles qui vous plaisent pour les retrouver ici."
          icon={<Heart size={24} color={colors.accent} />}
        />
      )}
    </Screen>
  );
}
