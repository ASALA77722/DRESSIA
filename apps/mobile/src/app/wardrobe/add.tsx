import { useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { Camera, Image as ImageIcon } from 'lucide-react-native';
import { useState } from 'react';
import { Pressable, ScrollView, View } from 'react-native';
import { apiRequest, errorMessage } from '@/api/client';
import { useApiQuery } from '@/api/hooks';
import type { Analysis, Catalog, CategoryDef, CustomCategory, FileDto, Garment } from '@/api/types';
import { RemoteImage } from '@/components/garment';
import { useToast } from '@/components/toast';
import { Banner, Button, Card, Chip, Input, Loading, PageHeader, Row, Screen, SectionTitle, Txt } from '@/components/ui';
import { useTheme } from '@/theme/ThemeProvider';
import { RADIUS, SPACING } from '@/theme/tokens';
import { pickImage, uploadImage } from '@/utils/picker';
import { priceToCents } from '@/utils/price';

export default function AddGarmentScreen() {
  const { colors } = useTheme();
  const router = useRouter();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [file, setFile] = useState<FileDto | null>(null);
  const [analysis, setAnalysis] = useState<Analysis | null>(null);
  const [analysisNote, setAnalysisNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [name, setName] = useState('');
  const [category, setCategory] = useState('');
  const [type, setType] = useState<string | null>(null);
  const [color, setColor] = useState('');
  const [brand, setBrand] = useState('');
  const [price, setPrice] = useState('');
  const [size, setSize] = useState('');
  const [season, setSeason] = useState('');
  const [occasions, setOccasions] = useState<string[]>([]);
  const [notes, setNotes] = useState('');
  const [isFavorite, setIsFavorite] = useState(false);

  const catalog = useApiQuery<Catalog>(['catalog'], '/catalog');
  const categories = useApiQuery<{ system: CategoryDef[]; custom: CustomCategory[] }>(['wardrobe', 'categories'], '/wardrobe/categories');
  const allCategories = [...(categories.data?.system ?? []), ...(categories.data?.custom ?? [])];

  async function choose(source: 'library' | 'camera') {
    setError(null);
    try {
      const asset = await pickImage(source);
      if (!asset) return;
      setBusy(true);
      const uploaded = await uploadImage('garment', asset);
      setFile(uploaded);
      setAnalysis(null);
      setAnalysisNote(null);
      try {
        const res = await apiRequest<{ analysis: Analysis; classifierAvailable: boolean; message: string | null }>('/wardrobe/garments/analyze', {
          method: 'POST',
          body: { fileId: uploaded.id },
        });
        setAnalysis(res.analysis);
        setAnalysisNote(res.message);
        setCategory(res.analysis.category ?? '');
        setType(res.analysis.type);
        setColor(res.analysis.color);
      } catch (err) {
        setAnalysisNote(errorMessage(err));
      }
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  function toggleOccasion(slug: string) {
    setOccasions((current) => (current.includes(slug) ? current.filter((o) => o !== slug) : [...current, slug]));
  }

  async function save() {
    if (!file) return;
    setSaving(true);
    setError(null);
    try {
      const res = await apiRequest<{ garment: Garment }>('/wardrobe/garments', {
        method: 'POST',
        body: {
          fileId: file.id,
          name: name.trim() || undefined,
          category: category || undefined,
          type: type ?? undefined,
          color: color || undefined,
          brand: brand.trim() || null,
          priceCents: priceToCents(price),
          size: size.trim() || null,
          season: season || null,
          occasions,
          notes: notes.trim() || null,
          isFavorite,
        },
      });
      void queryClient.invalidateQueries({ queryKey: ['garments'] });
      void queryClient.invalidateQueries({ queryKey: ['home'] });
      toast.show('Vêtement ajouté.', 'success');
      router.replace({ pathname: '/wardrobe/[id]', params: { id: res.garment.id } });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Screen>
      <PageHeader eyebrow="GARDE-ROBE" title="Ajouter une pièce" />

      {!file ? (
        <Card variant="accent" style={{ gap: SPACING.md, alignItems: 'center', paddingVertical: SPACING.xl }}>
          <View
            style={{
              width: 56,
              height: 56,
              borderRadius: 28,
              backgroundColor: colors.accentSoft,
              borderColor: colors.accentBorder,
              borderWidth: 1,
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <Camera size={24} color={colors.accent} />
          </View>
          <Txt variant="h2" style={{ textAlign: 'center' }}>Photographiez le vêtement</Txt>
          <Txt variant="body" color={colors.textMuted} style={{ textAlign: 'center', maxWidth: 340 }}>
            Posez le vêtement à plat, bien éclairé. Le type, la catégorie et la couleur sont détectés automatiquement ; vous pourrez les corriger.
          </Txt>
          <Row gap={SPACING.sm} style={{ flexWrap: 'wrap', justifyContent: 'center' }}>
            <Button label="Galerie" onPress={() => void choose('library')} icon={<ImageIcon size={17} color={colors.onAccent} />} />
            <Button label="Appareil photo" variant="secondary" onPress={() => void choose('camera')} icon={<Camera size={17} color={colors.text} />} />
          </Row>
          {busy ? <Loading label="Envoi de la photo…" /> : null}
          {error ? <Banner tone="error" title="Erreur" message={error} /> : null}
        </Card>
      ) : (
        <>
          <Card style={{ gap: SPACING.sm, alignItems: 'center', padding: 14 }}>
            <RemoteImage uri={file.signedUrl} style={{ width: 220, height: 290, borderRadius: RADIUS.md }} />
            <Button label="Changer la photo" variant="ghost" compact onPress={() => setFile(null)} />
          </Card>

          {busy ? <Loading label="Analyse de la photo…" /> : null}
          {analysis ? (
            <Card variant="accent" style={{ gap: 8 }}>
              <Txt variant="title">Détection automatique</Txt>
              <Row gap={SPACING.sm} style={{ flexWrap: 'wrap' }}>
                <Chip label={analysis.type ? `Type : ${analysis.type}` : 'Type non reconnu'} selected={!!analysis.type} />
                <Chip label={analysis.category ? `Catégorie : ${allCategories.find((c) => c.slug === analysis.category)?.label ?? analysis.category}` : 'Catégorie à choisir'} selected={!!analysis.category} />
                <Chip label={`Couleur : ${analysis.colorLabel}`} color={analysis.colorHex} selected />
              </Row>
              {analysis.type ? (
                <Txt variant="caption" color={colors.textMuted}>Confiance du modèle : {Math.round(analysis.typeConfidence * 100)} %</Txt>
              ) : null}
              {analysisNote ? <Txt variant="caption" color={colors.warning}>{analysisNote}</Txt> : null}
            </Card>
          ) : analysisNote ? (
            <Banner tone="warning" title="Analyse indisponible" message={analysisNote} />
          ) : null}

          <SectionTitle>Informations</SectionTitle>
          <Input label="Nom (facultatif)" value={name} onChangeText={setName} placeholder="Ex. : Chemise en lin" />

          <Txt variant="label" color={colors.textMuted}>Catégorie</Txt>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: SPACING.sm }}>
            {allCategories.map((c) => (
              <Chip key={c.slug} label={c.label} selected={category === c.slug} onPress={() => setCategory(c.slug)} />
            ))}
          </View>
          {!category ? <Txt variant="caption" color={colors.warning}>Choisissez une catégorie si la détection n’a pas pu la déterminer.</Txt> : null}

          <Txt variant="label" color={colors.textMuted}>Couleur</Txt>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: SPACING.sm }}>
            {catalog.data?.colors.map((c) => (
              <Chip key={c.slug} label={c.label} color={c.hex} selected={color === c.slug} onPress={() => setColor(c.slug)} />
            ))}
          </ScrollView>

          <Row gap={SPACING.sm}>
            <Input label="Marque (facultatif)" value={brand} onChangeText={setBrand} style={{ flex: 1 }} />
            <Input label="Prix (€, facultatif)" value={price} onChangeText={setPrice} keyboardType="decimal-pad" style={{ flex: 1 }} />
          </Row>
          <Row gap={SPACING.sm}>
            <Input label="Taille (facultatif)" value={size} onChangeText={setSize} style={{ flex: 1 }} />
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
              <Chip key={o.slug} label={o.label} selected={occasions.includes(o.slug)} onPress={() => toggleOccasion(o.slug)} />
            ))}
          </View>

          <Input label="Notes (facultatif)" value={notes} onChangeText={setNotes} multiline />
          <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: isFavorite }} onPress={() => setIsFavorite((v) => !v)}>
            <Row gap={SPACING.sm}>
              <Chip label="Ajouter aux favoris" selected={isFavorite} />
            </Row>
          </Pressable>

          {error ? <Banner tone="error" title="Enregistrement impossible" message={error} /> : null}
          <Button label="Enregistrer dans le dressing" onPress={() => void save()} loading={saving} />
        </>
      )}
    </Screen>
  );
}
