import { useQueryClient } from '@tanstack/react-query';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { Columns2, Download, RefreshCw, Trash2 } from 'lucide-react-native';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, View } from 'react-native';
import { absoluteUrl } from '@/api/config';
import { apiRequest, errorMessage } from '@/api/client';
import { formatDate, useApiQuery } from '@/api/hooks';
import type { TryOnJob, TryOnStatus } from '@/api/types';
import { RemoteImage } from '@/components/garment';
import { useToast } from '@/components/toast';
import { Banner, Button, Card, EmptyState, Loading, Row, Screen, Txt } from '@/components/ui';
import { useTheme } from '@/theme/ThemeProvider';
import { RADIUS, SPACING } from '@/theme/tokens';
import { confirmDialog } from '@/utils/dialog';
import { saveImageToDevice } from '@/utils/save';
import { deleteConfirmation, JOB_STATUS_LABELS, retryConfirmation } from '@/utils/tryon';

export default function TryOnResultScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { colors } = useTheme();
  const router = useRouter();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [retrying, setRetrying] = useState(false);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  // Une fois l'essayage supprimé, la fiche n'est plus interrogée : le serveur renverrait 404.
  const [deleted, setDeleted] = useState(false);
  const notified = useRef<string | null>(null);

  const query = useApiQuery<{ job: TryOnJob }>(['tryon', 'job', id], `/tryon/${id}`, {
    enabled: !deleted,
    refetchInterval: (q) => {
      const s = q.state.data?.job.status;
      return s === 'queued' || s === 'processing' ? 3000 : false;
    },
  });
  // État du service : fournisseur qui traitera une relance, coût par appel, verrou et plafond de dépense.
  const status = useApiQuery<TryOnStatus>(['tryon', 'status'], '/tryon/status');
  const job = query.data?.job;

  useEffect(() => {
    if (!job || notified.current === `${job.id}:${job.status}`) return;
    notified.current = `${job.id}:${job.status}`;
    if (job.status === 'succeeded') {
      void queryClient.invalidateQueries({ queryKey: ['tryon', 'jobs'] });
      void queryClient.invalidateQueries({ queryKey: ['tryon', 'quota'] });
      void queryClient.invalidateQueries({ queryKey: ['home'] });
      void queryClient.invalidateQueries({ queryKey: ['credits'] });
    }
  }, [job, queryClient]);

  async function retry() {
    if (!job) return;
    // Une relance est un nouvel envoi : elle exige la même confirmation explicite que le premier lancement.
    const provider = status.data?.providers.find((p) => p.provider === job.provider) ?? status.data?.providers[0];
    const calls = Math.max(1, provider?.multiGarment ? 1 : job.garments.length);
    const confirmation = retryConfirmation({
      providerLabel: provider?.label ?? job.provider ?? 'le fournisseur d’essayage',
      simulated: job.simulated || provider?.simulated === true,
      garmentCount: job.garments.length,
      calls,
      costPerGenerationCents: provider?.costPerGenerationCents ?? 0,
    });
    if (!(await confirmDialog(confirmation.title, confirmation.message, confirmation.confirmLabel, false))) return;
    setRetrying(true);
    try {
      const res = await apiRequest<{ job: TryOnJob }>(`/tryon/${id}/retry`, { method: 'POST', body: { confirm: true } });
      router.replace({ pathname: '/tryon/[id]', params: { id: res.job.id } });
    } catch (err) {
      toast.show(errorMessage(err), 'error');
    } finally {
      setRetrying(false);
    }
  }

  async function remove() {
    if (!job) return;
    const confirmation = deleteConfirmation();
    if (!(await confirmDialog(confirmation.title, confirmation.message, confirmation.confirmLabel))) return;
    setDeleting(true);
    try {
      await apiRequest(`/tryon/${id}`, { method: 'DELETE' });
      setDeleted(true);
      void queryClient.invalidateQueries({ queryKey: ['tryon', 'jobs'] });
      void queryClient.invalidateQueries({ queryKey: ['tryon', 'quota'] });
      void queryClient.invalidateQueries({ queryKey: ['home'] });
      toast.show('Essayage supprimé.', 'info');
      router.replace('/tryon');
    } catch (err) {
      toast.show(errorMessage(err), 'error');
    } finally {
      setDeleting(false);
    }
  }

  async function save() {
    const url = absoluteUrl(job?.resultUrl);
    if (!url || !job) return;
    setSaving(true);
    try {
      await saveImageToDevice(url, `ourlet-essayage-${job.id.slice(0, 8)}.jpg`);
      toast.show('Image enregistrée sur votre appareil.', 'success');
    } catch (err) {
      toast.show(errorMessage(err), 'error');
    } finally {
      setSaving(false);
    }
  }

  if (query.isLoading) return <Screen scroll={false}><Loading /></Screen>;
  if (query.error || !job) {
    return (
      <Screen>
        <EmptyState title="Essayage introuvable" message={query.error ? errorMessage(query.error) : ''} actionLabel="Retour" onAction={() => router.replace('/tryon')} />
      </Screen>
    );
  }

  const pending = job.status === 'queued' || job.status === 'processing';
  // La relance est impossible si le service n'accepte plus d'appel ou si la photo utilisée a été supprimée.
  // Tant que l'état du service n'est pas connu, le bouton reste disponible (le serveur tranchera).
  const statusLoaded = status.isSuccess;
  const canRetry = !statusLoaded || (status.data?.available === true && job.personUrl !== null);

  return (
    <Screen>
      <Card style={{ gap: SPACING.sm, alignItems: 'center' }}>
        {job.resultUrl ? (
          <RemoteImage uri={job.resultUrl} style={{ width: '100%', aspectRatio: 3 / 4, borderRadius: RADIUS.md }} />
        ) : (
          <Row gap={SPACING.sm}>
            <RemoteImage uri={job.personUrl} style={{ width: 140, height: 186, borderRadius: RADIUS.sm }} />
            {pending ? (
              <View style={{ alignItems: 'center', gap: 8, flex: 1 }}>
                <ActivityIndicator color={colors.accent} />
                <Txt variant="body" color={colors.textMuted}>{JOB_STATUS_LABELS[job.status]}…</Txt>
                <Txt variant="caption" color={colors.textMuted}>Vous pouvez quitter cet écran : le résultat sera conservé.</Txt>
              </View>
            ) : null}
          </Row>
        )}
        <Txt variant="label" color={job.status === 'failed' ? colors.danger : job.status === 'succeeded' ? colors.success : colors.textMuted}>
          {JOB_STATUS_LABELS[job.status]}
        </Txt>
      </Card>

      {job.simulated ? (
        <Banner
          tone="info"
          title="Essai simulé"
          message="Image de démonstration composée sur le serveur, sans appel à un fournisseur externe et sans coût."
        />
      ) : null}

      {job.status === 'failed' ? (
        <Banner
          tone="error"
          title={job.errorCode ?? 'Génération impossible'}
          message={job.errorMessage ?? 'La génération a échoué.'}
        />
      ) : null}

      {job.status === 'succeeded' ? (
        <Row gap={SPACING.sm} style={{ flexWrap: 'wrap' }}>
          <Button label="Enregistrer" onPress={() => void save()} loading={saving} icon={<Download size={18} color={colors.onAccent} />} style={{ flex: 1 }} />
          <Button
            label="Comparer"
            variant="secondary"
            onPress={() => router.push({ pathname: '/tryon/compare', params: { a: job.id } })}
            icon={<Columns2 size={18} color={colors.text} />}
            style={{ flex: 1 }}
          />
        </Row>
      ) : null}

      <Button label="Relancer" variant="secondary" onPress={() => void retry()} loading={retrying} disabled={pending || !canRetry} icon={<RefreshCw size={18} color={colors.text} />} />
      {!pending && statusLoaded && !canRetry ? (
        <Txt variant="caption" color={colors.textMuted}>
          {job.personUrl === null
            ? 'La photo utilisée pour cet essayage a été supprimée : la relance est impossible.'
            : status.data?.message ?? 'La relance est impossible pour le moment.'}
        </Txt>
      ) : null}
      {!pending ? (
        <Button label="Supprimer" variant="danger" onPress={() => void remove()} loading={deleting} icon={<Trash2 size={18} color="#FFFFFF" />} />
      ) : null}

      <Card style={{ gap: 6 }}>
        <Txt variant="title">Vêtements</Txt>
        <Txt variant="body" color={colors.textMuted}>{job.garments.map((g) => g.name).join(' + ')}</Txt>
        <Txt variant="caption" color={colors.textMuted}>
          {job.provider ? `Fournisseur : ${job.provider}${job.model ? ` (${job.model})` : ''}` : 'Fournisseur non attribué'}
          {job.generations ? ` · ${job.generations} génération${job.generations > 1 ? 's' : ''}` : ''}
        </Txt>
        {job.status === 'succeeded' ? (
          <Txt variant="caption" color={colors.textMuted}>
            {job.usedFreeQuota ? 'Essai inclus dans votre quota mensuel.' : job.creditsCharged ? `${job.creditsCharged} crédit${job.creditsCharged > 1 ? 's' : ''} débité${job.creditsCharged > 1 ? 's' : ''}.` : 'Aucun crédit débité.'}
          </Txt>
        ) : null}
        <Txt variant="caption" color={colors.textMuted}>Créé le {formatDate(job.createdAt)}</Txt>
        {job.steps.length ? (
          <View style={{ gap: 4, marginTop: 6 }}>
            {job.steps.map((step) => (
              <Txt key={`${step.index}-${step.attempt ?? 0}-${step.provider}`} variant="caption" color={step.status === 'failed' ? colors.danger : colors.textMuted}>
                Étape {step.index + 1}
                {step.attempt ? ` (repli ${step.attempt})` : ''} · {step.provider} {step.model} ·{' '}
                {step.status === 'failed' ? `échec${step.error ? ` (${step.error})` : ''}` : 'réussie'} · {Math.round(step.durationMs / 1000)} s ·{' '}
                {step.costCertain === false
                  ? `coût possible ${(step.costCents / 100).toFixed(3)} USD (non vérifié)`
                  : `coût ${(step.costCents / 100).toFixed(3)} USD`}
              </Txt>
            ))}
          </View>
        ) : null}
      </Card>
    </Screen>
  );
}
