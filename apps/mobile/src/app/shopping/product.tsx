import { useQueryClient } from '@tanstack/react-query';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { ExternalLink, Heart, ShoppingBag, Sparkles } from 'lucide-react-native';
import { useState } from 'react';
import { Linking, Pressable, View } from 'react-native';
import { apiRequest, errorMessage } from '@/api/client';
import { formatDate, formatPrice, useApiQuery } from '@/api/hooks';
import type { Product } from '@/api/types';
import { RemoteImage } from '@/components/garment';
import { useToast } from '@/components/toast';
import { Badge, Banner, Button, Card, EmptyState, Loading, Row, Screen, SectionTitle, Txt } from '@/components/ui';
import { useTheme } from '@/theme/ThemeProvider';
import { RADIUS, SPACING } from '@/theme/tokens';

const AVAILABILITY_LABELS = { in_stock: 'En stock', out_of_stock: 'Rupture', unknown: 'À vérifier sur le site' } as const;

export default function ProductScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { colors } = useTheme();
  const router = useRouter();
  const toast = useToast();
  const queryClient = useQueryClient();
  const query = useApiQuery<{ products: Product[] }>(['shopping', 'product', id], `/shopping/compare?ids=${id}`);
  const [busy, setBusy] = useState(false);
  const product = query.data?.products[0];

  async function toggleFavorite() {
    if (!product) return;
    setBusy(true);
    try {
      await apiRequest(`/shopping/favorites/${product.id}`, { method: product.isFavorite ? 'DELETE' : 'POST' });
      void queryClient.invalidateQueries({ queryKey: ['shopping'] });
    } catch (err) {
      toast.show(errorMessage(err), 'error');
    } finally {
      setBusy(false);
    }
  }

  if (query.isLoading) return <Screen scroll={false}><Loading /></Screen>;
  if (!product) {
    return (
      <Screen>
        <EmptyState title="Produit introuvable" message="Cette annonce n’est plus disponible dans la base locale." icon={<ShoppingBag size={24} color={colors.accent} />} />
      </Screen>
    );
  }

  return (
    <Screen>
      <Card style={{ alignItems: 'center', padding: 14 }}>
        <RemoteImage uri={product.imageUrl} style={{ width: '100%', aspectRatio: 3 / 4, borderRadius: RADIUS.md }} />
      </Card>

      <Row style={{ justifyContent: 'space-between', alignItems: 'flex-start' }}>
        <View style={{ flex: 1, gap: 4 }}>
          <Txt variant="h1">{product.title}</Txt>
          <Txt variant="body" color={colors.textMuted}>{[product.brand, product.category, product.color].filter(Boolean).join(' · ') || product.source}</Txt>
        </View>
        <Pressable accessibilityRole="button" accessibilityLabel="Favori" onPress={() => void toggleFavorite()} disabled={busy} style={{ padding: 8 }}>
          <Heart size={22} color={product.isFavorite ? colors.accent : colors.textMuted} fill={product.isFavorite ? colors.accent : 'transparent'} />
        </Pressable>
      </Row>

      <Banner
        tone="info"
        title="Informations vérifiées à la source"
        message="Les prix et la disponibilité proviennent de la boutique au moment de la dernière synchronisation et peuvent changer. Vérifiez sur le site officiel avant tout achat."
      />

      <Button
        label="Demander au styliste avec mon dressing"
        variant="secondary"
        onPress={() =>
          router.push({
            pathname: '/stylist',
            params: {
              prompt: `J’hésite sur « ${product.title} »${product.color ? ` (${product.color})` : ''}. Avec quelles pièces de mon dressing puis-je le porter ?`,
            },
          })
        }
        icon={<Sparkles size={16} color={colors.accent} />}
      />

      <SectionTitle>Offres</SectionTitle>
      {product.offers.length ? (
        product.offers.map((offer) => (
          <Card key={offer.id} style={{ gap: 10 }}>
            <Row style={{ justifyContent: 'space-between' }}>
              <Txt variant="title">{offer.shopName}</Txt>
              <Txt variant="h2">{formatPrice(offer.priceCents, offer.currency)}</Txt>
            </Row>
            {offer.previousPriceCents ? (
              <Txt variant="caption" color={colors.textMuted}>Prix précédent : {formatPrice(offer.previousPriceCents, offer.currency)}</Txt>
            ) : null}
            <Row gap={SPACING.sm} style={{ flexWrap: 'wrap' }}>
              <Badge label={AVAILABILITY_LABELS[offer.availability]} tone={offer.availability === 'in_stock' ? 'success' : offer.availability === 'out_of_stock' ? 'danger' : 'neutral'} />
              <Badge label={`Livraison : ${offer.shippingCents != null ? formatPrice(offer.shippingCents, offer.currency) : 'à vérifier'}`} />
            </Row>
            <Txt variant="caption" color={colors.textMuted}>Vérifié le {formatDate(offer.sourceVerifiedAt)}</Txt>
            <Button
              label="Voir l’offre officielle"
              onPress={() => void Linking.openURL(offer.affiliateUrl ?? offer.offerUrl)}
              icon={<ExternalLink size={17} color={colors.onAccent} />}
            />
          </Card>
        ))
      ) : (
        <EmptyState title="Aucune offre" message="Aucune offre vérifiée n’est enregistrée pour ce produit." icon={<ShoppingBag size={24} color={colors.accent} />} />
      )}
    </Screen>
  );
}
