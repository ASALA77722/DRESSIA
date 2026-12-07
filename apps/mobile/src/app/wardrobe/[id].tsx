import { useQueryClient } from '@tanstack/react-query';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { Heart, Pencil, Search, Shirt, Sparkles, Trash2, WandSparkles } from 'lucide-react-native';
import { useEffect, useState } from 'react';
import { ScrollView, View } from 'react-native';
import { apiRequest, errorMessage } from '@/api/client';
import { formatPrice, useApiQuery } from '@/api/hooks';
import type { Catalog, CategoryDef, CustomCategory, Garment } from '@/api/types';
import { RemoteImage } from '@/components/garment';
import { useToast } from '@/components/toast';
import { Banner, Button, Card, Chip, Divider, EmptyState, Input, Loading, Row, Screen, SectionTitle, Txt } from '@/components/ui';
import { useTheme } from '@/theme/ThemeProvider';
import { RADIUS, SPACING } from '@/theme/tokens';
import { confirmDialog } from '@/utils/dialog';
import { priceToCents } from '@/utils/price';

export default function GarmentDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { colors } = useTheme();
  const router = useRouter();
  const toast = useToast();
  const queryClient = useQueryClient();
  const list = useApiQuery<{ garments: Garment[] }>(['garments'], '/wardrobe/garments');
  const catalog = useApiQuery<Catalog>(['catalog'], '/catalog');
  const categories = useApiQuery<{ system: CategoryDef[]; custom: CustomCategory[] }>(['wardrobe', 'categories'], '/wardrobe/categories');
  const garment = list.data?.garments.find((g) => g.id === id);

  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [category, setCategory] = useState('');
  const [color, setColor] = useState('');
  const [brand, setBrand] = useState('');
  const [price, setPrice] = useState('');
  const [size, setSize] = useState('');
  const [season, setSeason] = useState('');
  const [occasions, setOccasions] = useState<string[]>([]);
  const [notes, setNotes] = useState('');

  useEffect(() => {
    if (!garment) return;
    setName(garment.name);
    setCategory(garment.category);
    setColor(garment.color ?? '');
    setBrand(garment.brand ?? '');
    setPrice(garment.priceCents != null ? String(garment.priceCents / 100) : '');
    setSize(garment.size ?? '');
    setSeason(garment.season ?? '');
    setOccasions(garment.occasions);
    setNotes(garment.notes ?? '');
  }, [garment]);

  function refresh() {
    void queryClient.invalidateQueries({ queryKey: ['garments'] });
    void queryClient.invalidateQueries({ queryKey: ['home'] });
  }

  async function patch(body: Record<string, unknown>, message: string) {
    setSaving(true);
    setError(null);
    try {
      await apiRequest(`/wardrobe/garments/${id}`, { method: 'PATCH', body });
      refresh();
      toast.show(message, 'success');
      setEditing(false);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  async function markWorn() {
    try {
      await apiRequest(`/wardrobe/garments/${id}/worn`, { method: 'POST' });
      refresh();
      toast.show('Port enregistré.', 'success');
    } catch (err) {
      toast.show(errorMessage(err), 'error');
    }
  }

  async function remove() {
    if (!(await confirmDialog('Supprimer ce vêtement ?', 'Il sera retiré de votre dressing et des tenues qui le contiennent. Cette action est définitive.', 'Supprimer'))) return;
    try {
      await apiRequest(`/wardrobe/garments/${id}`, { method: 'DELETE' });
      refresh();
      toast.show('Vêtement supprimé.', 'info');
      router.replace('/(tabs)/dressing');
    } catch (err) {
      toast.show(errorMessage(err), 'error');
    }
  }

  if (list.isLoading) return <Screen scroll={false}><Loading /></Screen>;
  if (!garment) {
    return (
      <Screen>
        <EmptyState title="Vêtement introuvable" message="Il a peut-être été supprimé." actionLabel="Retour" onAction={() => router.replace('/(tabs)/dressing')} icon={<Shirt size={24} color={colors.accent} />} />
      </Screen>
    );
  }

  const allCategories = [...(categories.data?.system ?? []), ...(categories.data?.custom ?? [])];
  const categoryLabel = allCategories.find((c) => c.slug === garment.category)?.label ?? garment.category;
  const colorLabel = catalog.data?.colors.find((c) => c.slug === garment.color)?.label;

  return (
    <Screen>
      <Card style={{ alignItems: 'center', padding: 14 }}>
        <RemoteImage uri={garment.signedUrl} style={{ width: '100%', aspectRatio: 3 / 4, borderRadius: RADIUS.md }} />
      </Card>

      <Row style={{ justifyContent: 'space-between', alignItems: 'flex-start' }}>
        <View style={{ flex: 1, gap: 4 }}>
          <Txt variant="h1">{garment.name}</Txt>
          <Txt variant="body" color={colors.textMuted}>
            {[categoryLabel, colorLabel, garment.brand, garment.size].filter(Boolean).join(' · ')}
          </Txt>
        </View>
        <Button
          label={garment.isFavorite ? 'Favori' : 'Ajouter aux favoris'}
          variant="ghost"
          compact
          onPress={() => void patch({ isFavorite: !garment.isFavorite }, garment.isFavorite ? 'Retiré des favoris.' : 'Ajouté aux favoris.')}
          icon={<Heart size={18} color={colors.accent} fill={garment.isFavorite ? colors.accent : 'transparent'} />}
        />
      </Row>

      <Row gap={SPACING.sm} style={{ flexWrap: 'wrap' }}>
        <Button label="Essayer" onPress={() => router.push({ pathname: '/tryon', params: { garmentId: garment.id } })} icon={<WandSparkles size={17} color={colors.onAccent} />} style={{ flex: 1 }} />
        <Button label="Modifier" variant="secondary" onPress={() => setEditing((v) => !v)} icon={<Pencil size={17} color={colors.text} />} style={{ flex: 1 }} />
      </Row>

      {editing ? (
        <Card style={{ gap: SPACING.sm }}>
          <Txt variant="title">Modifier</Txt>
          <Input label="Nom" value={name} onChangeText={setName} />
          <Txt variant="label" color={colors.textMuted}>Catégorie</Txt>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: SPACING.sm }}>
            {allCategories.map((c) => (
              <Chip key={c.slug} label={c.label} selected={category === c.slug} onPress={() => setCategory(c.slug)} />
            ))}
          </View>
          <Txt variant="label" color={colors.textMuted}>Couleur</Txt>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: SPACING.sm }}>
            {catalog.data?.colors.map((c) => (
              <Chip key={c.slug} label={c.label} color={c.hex} selected={color === c.slug} onPress={() => setColor(c.slug)} />
            ))}
          </ScrollView>
          <Row gap={SPACING.sm}>
            <Input label="Marque" value={brand} onChangeText={setBrand} style={{ flex: 1 }} />
            <Input label="Prix (€)" value={price} onChangeText={setPrice} keyboardType="decimal-pad" style={{ flex: 1 }} />
          </Row>
          <Row gap={SPACING.sm}>
            <Input label="Taille" value={size} onChangeText={setSize} style={{ flex: 1 }} />
            <View style={{ flex: 1, gap: 6 }}>
              <Txt variant="label" color={colors.textMuted}>Saison</Txt>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: SPACING.sm }}>
                {catalog.data?.seasons.map((s) => (
                  <Chip key={s.slug} label={s.label} selected={season === s.slug} onPress={() => setSeason(season === s.slug ? '' : s.slug)} />
                ))}
              </ScrollView>
            </View>
          </Row>
          <Txt variant="label" color={colors.textMuted}>Occasions</Txt>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: SPACING.sm }}>
            {catalog.data?.occasions.map((o) => (
              <Chip
                key={o.slug}
                label={o.label}
                selected={occasions.includes(o.slug)}
                onPress={() => setOccasions((c) => (c.includes(o.slug) ? c.filter((x) => x !== o.slug) : [...c, o.slug]))}
              />
            ))}
          </View>
          <Input label="Notes" value={notes} onChangeText={setNotes} multiline />
          {error ? <Banner tone="error" title="Erreur" message={error} /> : null}
          <Button
            label="Enregistrer"
            loading={saving}
            onPress={() =>
              void patch(
                {
                  name: name.trim() || garment.name,
                  category,
                  color: color || null,
                  brand: brand.trim() || null,
                  priceCents: priceToCents(price),
                  size: size.trim() || null,
                  season: season || null,
                  occasions,
                  notes: notes.trim() || null,
                },
                'Modifications enregistrées.'
              )
            }
          />
        </Card>
      ) : (
        <Card style={{ gap: 10 }}>
          <Row style={{ justifyContent: 'space-between' }}>
            <Txt variant="label" color={colors.textMuted}>Prix</Txt>
            <Txt variant="body">{formatPrice(garment.priceCents, garment.currency)}</Txt>
          </Row>
          <Divider />
          <Row style={{ justifyContent: 'space-between' }}>
            <Txt variant="label" color={colors.textMuted}>Saison</Txt>
            <Txt variant="body">{catalog.data?.seasons.find((s) => s.slug === garment.season)?.label ?? '—'}</Txt>
          </Row>
          <Divider />
          <Row style={{ justifyContent: 'space-between' }}>
            <Txt variant="label" color={colors.textMuted}>Occasions</Txt>
            <Txt variant="body" numberOfLines={2}>
              {garment.occasions.length ? garment.occasions.map((o) => catalog.data?.occasions.find((x) => x.slug === o)?.label ?? o).join(', ') : '—'}
            </Txt>
          </Row>
          <Divider />
          <Row style={{ justifyContent: 'space-between' }}>
            <Txt variant="label" color={colors.textMuted}>Ports</Txt>
            <Txt variant="body">{garment.wearCount}</Txt>
          </Row>
          {garment.priceCents != null && garment.priceCents > 0 ? (
            <>
              <Divider />
              <Row style={{ justifyContent: 'space-between' }}>
                <Txt variant="label" color={colors.textMuted}>Coût par port</Txt>
                <Txt variant="label" color={garment.wearCount > 0 ? colors.accent : colors.textMuted}>
                  {garment.wearCount > 0
                    ? `${formatPrice(Math.round(garment.priceCents / garment.wearCount), garment.currency)} / port`
                    : 'À porter pour rentabiliser'}
                </Txt>
              </Row>
            </>
          ) : null}
          {garment.notes ? (
            <>
              <Divider />
              <Txt variant="body" color={colors.textMuted}>{garment.notes}</Txt>
            </>
          ) : null}
        </Card>
      )}

      <SectionTitle>Actions & style</SectionTitle>
      <Row gap={SPACING.sm} style={{ flexWrap: 'wrap' }}>
        <Button
          label="Associer avec mon dressing"
          variant="secondary"
          onPress={() => router.push({ pathname: '/stylist', params: { prompt: `Que porter avec « ${garment.name} » ?` } })}
          icon={<Sparkles size={16} color={colors.accent} />}
          style={{ flex: 1, minWidth: 160 }}
        />
        <Button
          label="Pièces similaires"
          variant="secondary"
          onPress={() => router.push({ pathname: '/(tabs)/shopping', params: { q: garment.name } })}
          icon={<Search size={16} color={colors.text} />}
          style={{ flex: 1, minWidth: 150 }}
        />
      </Row>
      <Row gap={SPACING.sm}>
        <Button label="Je l’ai porté" variant="secondary" onPress={() => void markWorn()} style={{ flex: 1 }} />
        <Button label="Supprimer" variant="danger" onPress={() => void remove()} icon={<Trash2 size={17} color="#FFFFFF" />} style={{ flex: 1 }} />
      </Row>
    </Screen>
  );
}
