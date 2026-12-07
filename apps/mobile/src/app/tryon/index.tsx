import { useQueryClient } from '@tanstack/react-query';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { Camera, Check, Lock, Plus, Trash2, WandSparkles } from 'lucide-react-native';
import { useEffect, useState } from 'react';
import { Pressable, ScrollView, useWindowDimensions, View } from 'react-native';
import { apiRequest, errorMessage } from '@/api/client';
import { formatDate, useApiQuery } from '@/api/hooks';
import type { Credits, Garment, PersonPhoto, TryOnJob, TryOnStatus } from '@/api/types';
import { RemoteImage } from '@/components/garment';
import { GuidedFullBodyCameraModal } from '@/components/GuidedFullBodyCameraModal';
import { InteractiveBodyStudio } from '@/components/InteractiveBodyStudio';
import { TryOnExampleShowcase } from '@/components/TryOnExampleShowcase';
import { useToast } from '@/components/toast';
import { Badge, Banner, Button, Card, Chip, EmptyState, Loading, PageHeader, Row, Screen, SectionTitle, Txt } from '@/components/ui';
import { useTheme } from '@/theme/ThemeProvider';
import { RADIUS, SPACING } from '@/theme/tokens';
import { confirmDialog } from '@/utils/dialog';
import { JOB_STATUS_LABELS, launchBody, launchConfirmation } from '@/utils/tryon';
import { type PickedImage, pickImage, uploadImage } from '@/utils/picker';

interface Quota {
  plan: 'free' | 'premium';
  limit: number;
  used: number;
  remaining: number;
  oneTime?: boolean;
  eligible?: boolean;
  credits: Credits;
}

export default function TryOnScreen() {
  const { colors } = useTheme();
  const router = useRouter();
  const toast = useToast();
  const queryClient = useQueryClient();
  const params = useLocalSearchParams<{ garmentId?: string; garmentIds?: string; action?: string }>();
  const { width } = useWindowDimensions();
  const [personFileId, setPersonFileId] = useState<string | null>(null);
  const [selected, setSelected] = useState<string[]>(() => {
    if (params.garmentIds) {
      return params.garmentIds
        .split(',')
        .map((id) => id.trim())
        .filter(Boolean)
        .slice(0, 4);
    }
    return params.garmentId ? [params.garmentId] : [];
  });
  const [quality, setQuality] = useState<'standard' | 'hd'>('standard');
  const [launching, setLaunching] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [cameraModalOpen, setCameraModalOpen] = useState(params.action === 'camera');
  const [showExamples, setShowExamples] = useState(false);

  useEffect(() => {
    if (params.action === 'camera') setCameraModalOpen(true);
  }, [params.action]);

  useEffect(() => {
    if (params.garmentIds) {
      const ids = params.garmentIds
        .split(',')
        .map((id) => id.trim())
        .filter(Boolean)
        .slice(0, 4);
      if (ids.length) setSelected(ids);
    } else if (params.garmentId) {
      setSelected([params.garmentId]);
    }
  }, [params.garmentId, params.garmentIds]);

  const status = useApiQuery<TryOnStatus>(['tryon', 'status'], '/tryon/status');
  const photos = useApiQuery<{ photos: PersonPhoto[] }>(['tryon', 'photos'], '/tryon/photos');
  const garments = useApiQuery<{ garments: Garment[] }>(['garments'], '/wardrobe/garments');
  const quota = useApiQuery<Quota>(['tryon', 'quota'], '/tryon/quota');
  const jobs = useApiQuery<{ jobs: TryOnJob[] }>(['tryon', 'jobs'], '/tryon', {
    refetchInterval: (query) => (query.state.data?.jobs.some((j) => j.status === 'queued' || j.status === 'processing') ? 4000 : false),
  });

  useEffect(() => {
    const list = photos.data?.photos ?? [];
    if (!personFileId && list.length) setPersonFileId((list.find((p) => p.isDefault) ?? list[0])!.fileId);
  }, [photos.data, personFileId]);

  const available = status.data?.available === true;
  const readyProviders = (status.data?.providers ?? []).filter((p) => p.ready);
  const hdProvider = readyProviders.find((p) => p.isHd || p.provider === 'fashn-max');
  const usableGarments = (garments.data?.garments ?? []).filter((g) => g.signedUrl);
  const selectedGarments = usableGarments.filter((g) => selected.includes(g.id));
  const selectedSlots = selectedGarments.map((g) => g.slot);
  const supportingProviders = selectedSlots.length
    ? readyProviders.filter((p) => !p.supportedSlots?.length || selectedSlots.every((s) => p.supportedSlots.includes(s)))
    : readyProviders;
  const multiProvider = selected.length > 1 ? supportingProviders.find((p) => p.provider === status.data?.routing.multiGarment) : undefined;
  const readyProvider =
    quality === 'hd' && hdProvider
      ? hdProvider
      : (multiProvider ?? supportingProviders.find((p) => !p.isHd) ?? supportingProviders[0] ?? readyProviders[0]);
  const calls = selected.length ? (readyProvider?.multiGarment ? 1 : selected.length) : 0;
  const creditsPerCall = quality === 'hd' ? Math.max(2, readyProvider?.creditsPerGeneration ?? 2) : (readyProvider?.creditsPerGeneration ?? 1);
  const estimatedCents = calls * (readyProvider?.costPerGenerationCents ?? 0);
  const horizontalPad = width < 360 ? 28 : width >= 768 ? 48 : 36;
  const cols = width >= 560 ? 4 : 3;
  const tile = Math.floor((Math.min(width, 760) - horizontalPad - SPACING.sm * (cols - 1)) / cols);

  async function uploadCapturedAsset(asset: PickedImage) {
    try {
      setUploading(true);
      const file = await uploadImage('person', asset);
      const res = await apiRequest<{ photo: PersonPhoto }>('/tryon/photos', {
        method: 'POST',
        body: { fileId: file.id, label: 'Face', isDefault: true },
      });
      setPersonFileId(res.photo.fileId);
      void queryClient.invalidateQueries({ queryKey: ['tryon', 'photos'] });
      toast.show('Photo de face enregistrée et chiffrée.', 'success');
    } catch (err) {
      toast.show(errorMessage(err), 'error');
    } finally {
      setUploading(false);
    }
  }

  function openGuidedCamera() {
    setCameraModalOpen(true);
  }

  async function addPhoto(source: 'library' | 'camera') {
    try {
      const asset = await pickImage(source);
      if (!asset) return;
      setUploading(true);
      const file = await uploadImage('person', asset);
      const res = await apiRequest<{ photo: PersonPhoto }>('/tryon/photos', { method: 'POST', body: { fileId: file.id, isDefault: true } });
      setPersonFileId(res.photo.fileId);
      void queryClient.invalidateQueries({ queryKey: ['tryon', 'photos'] });
      toast.show('Photo ajoutée.', 'success');
    } catch (err) {
      toast.show(errorMessage(err), 'error');
    } finally {
      setUploading(false);
    }
  }

  async function removePhoto(photo: PersonPhoto) {
    if (!(await confirmDialog('Supprimer cette photo ?', 'La photo sera supprimée du serveur. Les essayages déjà réalisés ne seront pas supprimés.', 'Supprimer'))) return;
    try {
      await apiRequest(`/tryon/photos/${photo.id}`, { method: 'DELETE' });
      if (personFileId === photo.fileId) setPersonFileId(null);
      void queryClient.invalidateQueries({ queryKey: ['tryon', 'photos'] });
      toast.show('Photo supprimée.', 'info');
    } catch (err) {
      toast.show(errorMessage(err), 'error');
    }
  }

  function toggleGarment(id: string) {
    setSelected((current) => {
      if (current.includes(id)) return current.filter((x) => x !== id);
      if (current.length >= 4) {
        toast.show('Quatre vêtements maximum par essayage.', 'info');
        return current;
      }
      return [...current, id];
    });
  }

  async function launch() {
    if (!personFileId) {
      toast.show('Choisissez d’abord une photo de vous.', 'error');
      return;
    }
    if (!selected.length) {
      toast.show('Choisissez au moins un vêtement.', 'error');
      return;
    }
    const confirmation = launchConfirmation({
      providerLabel: readyProvider?.label ?? 'le fournisseur d’essayage',
      simulated: readyProvider?.simulated === true,
      garmentCount: selected.length,
      calls,
      costPerGenerationCents: readyProvider?.costPerGenerationCents ?? 0,
      currency: readyProvider?.currency ?? 'USD',
      dataRetention: readyProvider?.dataRetention ?? null,
      trainsOnData: readyProvider?.trainsOnData === true,
    });
    if (!(await confirmDialog(confirmation.title, confirmation.message, confirmation.confirmLabel, false))) return;
    setLaunching(true);
    try {
      const res = await apiRequest<{ job: TryOnJob }>('/tryon', { method: 'POST', body: launchBody(personFileId, selected, quality) });
      void queryClient.invalidateQueries({ queryKey: ['tryon', 'jobs'] });
      void queryClient.invalidateQueries({ queryKey: ['tryon', 'quota'] });
      router.push({ pathname: '/tryon/[id]', params: { id: res.job.id } });
    } catch (err) {
      toast.show(errorMessage(err), 'error');
    } finally {
      setLaunching(false);
    }
  }

  if (status.isLoading) return <Screen scroll={false}><Loading /></Screen>;

  return (
    <Screen>
      <PageHeader eyebrow="STUDIO IA" title="Essayage virtuel" />

      {!available ? (
        <Banner
          tone="warning"
          title={status.data?.spendCapReached ? 'Plafond de dépense atteint' : 'Essayage IA non disponible'}
          message={status.data?.message ?? 'Aucun fournisseur de génération n’est configuré. Aucun résultat n’est simulé.'}
        />
      ) : status.data?.simulated ? (
        <Banner
          tone="info"
          title="Mode essai simulé"
          message="Aucun fournisseur externe n’est configuré : l’image est composée sur le serveur, sans envoi de vos photos ni coût. Le résultat porte la mention « ESSAI SIMULÉ »."
        />
      ) : (
        <Card style={{ gap: 6 }}>
          <Row style={{ justifyContent: 'space-between' }}>
            <Txt variant="label">Fournisseur : {readyProvider?.label}</Txt>
            <Badge label="Prêt" tone="success" />
          </Row>
          <Txt variant="caption" color={colors.textMuted}>
            {readyProvider && readyProvider.costPerGenerationCents > 0
              ? `Coût estimé : ${(readyProvider.costPerGenerationCents / 100).toFixed(3)} ${readyProvider.currency} par appel.`
              : 'Coût par appel non renseigné.'}
            {readyProvider?.dataRetention ? ` Conservation : ${readyProvider.dataRetention}` : ''}
          </Txt>
          <Txt variant="caption" color={colors.textMuted}>
            {readyProvider?.trainsOnData ? 'Ce fournisseur peut entraîner ses modèles sur les images : désactivé par l’administrateur.' : 'Ce fournisseur n’entraîne pas ses modèles sur vos photos.'}
          </Txt>
        </Card>
      )}

      <SectionTitle>1. Mettre mon corps (tête aux pieds)</SectionTitle>
      <Card variant="accent" style={{ gap: SPACING.sm, padding: 14 }}>
        <Row gap={SPACING.xs} style={{ alignItems: 'center' }}>
          <Lock size={15} color={colors.accent} />
          <Txt variant="label" color={colors.accent}>
            Tout est chiffré de bout en bout
          </Txt>
        </Row>
        <Txt variant="caption" color={colors.textMuted}>
          Éloignez-vous d’environ 2 mètres face à la caméra pour cadrer votre corps entier de la tête aux pieds, puis touchez les flèches ci-dessous pour vous habiller.
        </Txt>
        <Row gap={SPACING.sm} style={{ flexWrap: 'wrap' }}>
          <Button
            label="Me prendre en photo (tête aux pieds)"
            onPress={openGuidedCamera}
            style={{ flex: 1, minWidth: 200 }}
            icon={<Camera size={16} color={colors.onAccent} />}
          />
          <Button
            label="Choisir une photo"
            variant="secondary"
            loading={uploading}
            onPress={() => void addPhoto('library')}
            icon={<Plus size={16} color={colors.text} />}
          />
        </Row>
      </Card>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: SPACING.sm }}>
        {(photos.data?.photos ?? []).map((photo) => {
          const active = personFileId === photo.fileId;
          return (
            <View key={photo.id} style={{ width: 122, gap: 6 }}>
              <Pressable onPress={() => setPersonFileId(photo.fileId)} accessibilityRole="button" accessibilityState={{ selected: active }}>
                <RemoteImage
                  uri={photo.file.signedUrl}
                  style={{ width: 122, height: 164, borderRadius: RADIUS.md, borderWidth: active ? 2.5 : 1, borderColor: active ? colors.accent : colors.border }}
                />
              </Pressable>
              <Row style={{ justifyContent: 'space-between' }}>
                <Txt variant="caption" color={active ? colors.accent : colors.textMuted}>{photo.label ? photo.label : active ? 'Sélectionnée' : 'Choisir'}</Txt>
                <Pressable accessibilityRole="button" accessibilityLabel="Supprimer la photo" onPress={() => void removePhoto(photo)}>
                  <Trash2 size={15} color={colors.danger} />
                </Pressable>
              </Row>
            </View>
          );
        })}
        <Pressable
          accessibilityRole="button"
          onPress={() => void addPhoto('library')}
          disabled={uploading}
          style={{ width: 122, height: 164, borderRadius: RADIUS.md, borderWidth: 1, borderStyle: 'dashed', borderColor: colors.border, backgroundColor: colors.surface, alignItems: 'center', justifyContent: 'center', gap: 6 }}
        >
          {uploading ? <Loading label="Envoi…" /> : <Plus size={24} color={colors.accent} />}
          <Txt variant="caption" color={colors.textMuted}>Galerie</Txt>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          onPress={openGuidedCamera}
          disabled={uploading}
          style={{ width: 122, height: 164, borderRadius: RADIUS.md, borderWidth: 1, borderStyle: 'dashed', borderColor: colors.accentBorder, backgroundColor: colors.surface, alignItems: 'center', justifyContent: 'center', gap: 6, paddingHorizontal: 8 }}
        >
          <Camera size={24} color={colors.accent} />
          <Txt variant="caption" color={colors.accent} style={{ textAlign: 'center' }}>Caméra guidée</Txt>
        </Pressable>
      </ScrollView>

      <InteractiveBodyStudio
        photos={photos.data?.photos ?? []}
        selectedPersonFileId={personFileId}
        garments={usableGarments}
        selectedGarmentIds={selected}
        onToggleGarment={toggleGarment}
        onOpenGuidedCamera={openGuidedCamera}
        onAddGarment={() => router.push('/wardrobe/add')}
        onLaunchTryOn={() => void launch()}
        launching={launching}
        tryOnAvailable={available}
      />

      <GuidedFullBodyCameraModal
        visible={cameraModalOpen}
        onClose={() => setCameraModalOpen(false)}
        onCaptured={uploadCapturedAsset}
        onPickFromLibrary={() => addPhoto('library')}
      />

      <Row style={{ justifyContent: 'center' }}>
        <Button
          label={showExamples ? 'Masquer les exemples avant/après' : 'Voir des exemples avant/après (4 profils)'}
          variant="ghost"
          compact
          onPress={() => setShowExamples((v) => !v)}
        />
      </Row>
      {showExamples ? (
        <Card style={{ gap: SPACING.sm }}>
          <TryOnExampleShowcase compact />
        </Card>
      ) : null}

      <SectionTitle>2. Vêtements à essayer</SectionTitle>
      {garments.isLoading ? (
        <Loading />
      ) : usableGarments.length ? (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: SPACING.sm }}>
          {usableGarments.map((g) => {
            const active = selected.includes(g.id);
            return (
              <Pressable key={g.id} accessibilityRole="button" accessibilityState={{ selected: active }} onPress={() => toggleGarment(g.id)} style={{ width: tile }}>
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
        <EmptyState
          title="Aucun vêtement"
          message="Ajoutez d’abord un vêtement à votre dressing."
          actionLabel="Ajouter un vêtement"
          onAction={() => router.push('/wardrobe/add')}
        />
      )}

      <SectionTitle>3. Lancer</SectionTitle>
      <Card variant="accent" style={{ gap: SPACING.sm }}>
        {quota.data ? (
          <Txt variant="body" color={colors.textMuted}>
            {quota.data.remaining > 0
              ? `${quota.data.remaining} essai${quota.data.remaining > 1 ? 's' : ''} gratuit${quota.data.remaining > 1 ? 's' : ''} restant${quota.data.remaining > 1 ? 's' : ''} (${quota.data.used}/${quota.data.limit} utilisés · offerts une seule fois).`
              : quota.data.credits.available > 0
                ? `Essais gratuits épuisés : ${quota.data.credits.available} crédit${quota.data.credits.available > 1 ? 's' : ''} disponible${quota.data.credits.available > 1 ? 's' : ''}.`
                : 'Vos 3 essais gratuits sont épuisés et votre solde est à 0 crédit.'}
          </Txt>
        ) : null}
        {hdProvider ? (
          <Row gap={SPACING.sm} style={{ flexWrap: 'wrap' }}>
            <Chip label="Standard · 1 crédit" selected={quality === 'standard'} onPress={() => setQuality('standard')} />
            <Chip
              label={`FASHN Max (Le meilleur) · ${hdProvider.creditsPerGeneration ?? 2} crédit${(hdProvider.creditsPerGeneration ?? 2) > 1 ? 's' : ''}`}
              selected={quality === 'hd'}
              onPress={() => setQuality('hd')}
            />
          </Row>
        ) : null}
        {quality === 'hd' ? (
          <Txt variant="caption" color={colors.warning}>
            Le mode Haute Qualité (HD) consomme {creditsPerCall} crédits achetés par pièce et n’utilise pas les essais gratuits.
          </Txt>
        ) : null}
        {quota.data && quota.data.remaining === 0 && quota.data.credits.available === 0 ? (
          <Button label="Découvrir les packs de crédits (dès 1,99 €)" variant="secondary" onPress={() => router.push('/profile/credits')} />
        ) : null}
        {selected.length > 1 && readyProvider ? (
          <Txt variant="caption" color={colors.textMuted}>
            {readyProvider.multiGarment
              ? `Les ${selected.length} vêtements sont envoyés en un seul appel.`
              : `Les ${selected.length} vêtements sont essayés l’un après l’autre : ${calls} appels.`}
          </Txt>
        ) : null}
        {selected.length > 0 && readyProvider ? (
          <Txt variant="caption" color={colors.textMuted}>
            Coût estimé pour cette sélection : {(estimatedCents / 100).toFixed(3)} {readyProvider.currency}
            {calls > 1 ? ` (${calls} × ${(readyProvider.costPerGenerationCents / 100).toFixed(3)})` : ''}.
          </Txt>
        ) : null}
        <Button
          label="Lancer l’essayage"
          onPress={() => void launch()}
          loading={launching}
          disabled={!available || !personFileId || !selected.length}
          icon={<WandSparkles size={17} color={colors.onAccent} />}
        />
        <Txt variant="caption" color={colors.textMuted}>Aucun crédit n’est débité si la génération échoue.</Txt>
      </Card>

      <SectionTitle action={jobs.data?.jobs.some((j) => j.resultUrl) ? <Chip label="Comparer" onPress={() => router.push('/tryon/compare')} /> : undefined}>
        Mes essayages
      </SectionTitle>
      {jobs.isLoading ? (
        <Loading />
      ) : jobs.data?.jobs.length ? (
        jobs.data.jobs.map((job) => (
          <Card key={job.id} onPress={() => router.push({ pathname: '/tryon/[id]', params: { id: job.id } })} style={{ gap: SPACING.sm }}>
            <Row gap={SPACING.md}>
              <RemoteImage uri={job.resultUrl ?? job.personUrl} style={{ width: 60, height: 80, borderRadius: RADIUS.sm }} />
              <View style={{ flex: 1, gap: 4 }}>
                <Txt variant="title" numberOfLines={1}>{job.garments.map((g) => g.name).join(' + ')}</Txt>
                <Badge
                  label={`${JOB_STATUS_LABELS[job.status]}${job.simulated ? ' · simulé' : ''}`}
                  tone={job.status === 'failed' ? 'danger' : job.status === 'succeeded' ? 'success' : 'neutral'}
                />
                <Txt variant="caption" color={colors.textMuted}>{formatDate(job.createdAt)}</Txt>
              </View>
            </Row>
          </Card>
        ))
      ) : (
        <EmptyState
          title="Aucun essayage"
          message="Vos essayages enregistrés apparaîtront ici."
          icon={<WandSparkles size={24} color={colors.accent} />}
        />
      )}
    </Screen>
  );
}
