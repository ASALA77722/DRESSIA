import { useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { ArrowRight, CalendarHeart, Camera, CheckCircle2, Palette, Plus, RefreshCw, Shirt, Sparkles, WandSparkles } from 'lucide-react-native';
import { useState } from 'react';
import { Pressable, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { apiRequest, errorMessage } from '@/api/client';
import { useApiQuery } from '@/api/hooks';
import type { HomeData, Outfit, Proposal } from '@/api/types';
import { GarmentCard, ProposalCard, RemoteImage, SimulatedBadge } from '@/components/garment';
import { TryOnExampleShowcase } from '@/components/TryOnExampleShowcase';
import { useToast } from '@/components/toast';
import { Badge, Banner, Button, Card, Chip, EmptyState, Eyebrow, FadeInBlock, LinkButton, Loading, PageHeader, Row, Screen, SectionTitle, StatTile, Txt } from '@/components/ui';
import { useAuth } from '@/store/auth';
import { useTheme } from '@/theme/ThemeProvider';
import { RADIUS, SPACING } from '@/theme/tokens';
import { useCategoryLabel } from '@/utils/labels';

const OCCASION_SHORTCUTS = [
  { label: 'Travail', prompt: 'Compose-moi une tenue élégante pour le travail aujourd’hui.' },
  { label: 'Soirée', prompt: 'Que porter pour une soirée chic ?' },
  { label: 'Rendez-vous', prompt: 'Propose-moi une tenue séduisante pour un rendez-vous.' },
  { label: 'Week-end', prompt: 'Une tenue confortable et stylée pour le week-end.' },
  { label: 'Mariage', prompt: 'Une tenue habillée pour un mariage.' },
  { label: 'Sport', prompt: 'Une tenue pratique et moderne pour le sport.' },
] as const;

export default function HomeScreen() {
  const { user, preferences } = useAuth();
  const { colors } = useTheme();
  const router = useRouter();
  const toast = useToast();
  const queryClient = useQueryClient();
  const categoryLabel = useCategoryLabel();
  const { data, isLoading, error, refetch, isRefetching } = useApiQuery<HomeData>(['home'], '/home');
  const [dailyIdx, setDailyIdx] = useState(0);
  const [shufflingDaily, setShufflingDaily] = useState(false);
  const [freshProposals, setFreshProposals] = useState<Proposal[] | null>(null);
  const [loggingWear, setLoggingWear] = useState(false);

  async function saveProposal(proposal: Proposal) {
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
      void refetch();
    } catch (err) {
      toast.show(errorMessage(err), 'error');
    }
  }

  function tryOnGarmentIds(ids: string[]) {
    if (!ids.length) return;
    router.push({ pathname: '/tryon', params: { garmentIds: ids.slice(0, 4).join(',') } });
  }

  async function shuffleDailyLook() {
    const baseList = freshProposals ?? data?.suggestions.proposals ?? [];
    if (baseList.length > 1 && dailyIdx + 1 < baseList.length) {
      setDailyIdx((i) => i + 1);
      return;
    }
    setShufflingDaily(true);
    try {
      const res = await apiRequest<{ proposals: Proposal[] }>('/wardrobe/outfits/suggest', {
        method: 'POST',
        body: { count: 4 },
      });
      if (res.proposals.length) {
        const map = new Map(data?.recentGarments.map((g) => [g.id, g]) ?? []);
        for (const p of data?.suggestions.proposals ?? []) {
          for (const g of p.garments ?? []) map.set(g.id, g);
        }
        setFreshProposals(
          res.proposals.map((p) => ({
            ...p,
            garments: p.garmentIds.map((id) => map.get(id)).filter((g): g is NonNullable<typeof g> => Boolean(g)),
          }))
        );
        setDailyIdx(0);
      } else {
        setDailyIdx(0);
      }
    } catch {
      setDailyIdx((i) => (baseList.length ? (i + 1) % baseList.length : 0));
    } finally {
      setShufflingDaily(false);
    }
  }

  async function markLookWornToday(proposal: Proposal) {
    if (!proposal.garmentIds.length) return;
    setLoggingWear(true);
    try {
      await Promise.all(
        proposal.garmentIds.map((id) => apiRequest(`/wardrobe/garments/${id}/worn`, { method: 'POST' }))
      );
      toast.show('Tenue portée aujourd’hui : +1 port enregistré sur chaque pièce.', 'success');
      void queryClient.invalidateQueries({ queryKey: ['garments'] });
      void refetch();
    } catch (err) {
      toast.show(errorMessage(err), 'error');
    } finally {
      setLoggingWear(false);
    }
  }

  if (isLoading) return <Screen scroll={false}><Loading /></Screen>;
  if (error || !data) {
    return (
      <Screen>
        <EmptyState title="Accueil indisponible" message={error ? errorMessage(error) : 'Réessayez dans un instant.'} actionLabel="Réessayer" onAction={() => void refetch()} />
      </Screen>
    );
  }

  const quotaText =
    data.quota.remaining > 0
      ? `${data.quota.remaining} essai${data.quota.remaining > 1 ? 's' : ''} gratuit${data.quota.remaining > 1 ? 's' : ''}`
      : `${data.credits.available} crédit${data.credits.available > 1 ? 's' : ''} disponible${data.credits.available > 1 ? 's' : ''}`;
  const freeExhaustedNoCredits = data.quota.remaining === 0 && data.credits.available === 0;
  const proposalsList = freshProposals ?? data.suggestions.proposals;
  const dailyLook = proposalsList[dailyIdx % Math.max(1, proposalsList.length)] ?? null;
  const needsStylePassport =
    preferences != null &&
    preferences.favoriteColors.length === 0 &&
    preferences.preferredStyles.length === 0;

  return (
    <Screen refreshControl={<RefreshControl refreshing={isRefetching} onRefresh={() => void refetch()} tintColor={colors.accent} />}>
      <PageHeader
        eyebrow={`${data.brand.toUpperCase()} · ATELIER`}
        title={`Bonjour, ${user?.displayName || 'vous'}`}
        right={<Badge label={quotaText} tone="accent" />}
      />

      <FadeInBlock delay={40}>
        <Card variant="accent" style={styles.heroCard}>
          <Row style={{ justifyContent: 'space-between', alignItems: 'flex-start' }}>
            <View style={{ flex: 1, gap: 6 }}>
              <Eyebrow>STUDIO D’ESSAYAGE</Eyebrow>
              <Txt variant="h1">Essayez un vêtement</Txt>
            </View>
            <View style={[styles.heroIcon, { backgroundColor: colors.accentSoft, borderColor: colors.accentBorder }]}>
              <WandSparkles size={20} color={colors.accent} />
            </View>
          </Row>
          <Txt variant="body" color={colors.textMuted}>
            1. Prenez-vous en photo de la tête aux pieds (chiffré de bout en bout) · 2. Touchez les flèches sur votre corps pour choisir, générer ou habiller.
          </Txt>

          <View style={{ gap: SPACING.xs }}>
            <Button
              label="Mettre mon corps · Prendre ma photo"
              onPress={() => router.push({ pathname: '/tryon', params: { action: 'camera' } })}
              icon={<Camera size={17} color={colors.onAccent} />}
            />
            {data.quickActions.tryon.available ? (
              <Button
                label="Habiller mon corps (Atelier & flèches)"
                onPress={() => router.push('/tryon')}
                variant="secondary"
                icon={<WandSparkles size={17} color={colors.text} />}
              />
            ) : (
              <Banner
                tone="warning"
                title="Essayage IA non configuré"
                message="Aucun fournisseur de génération n’est activé sur le serveur. L’essayage n’est pas disponible tant qu’il n’est pas configuré ; rien n’est simulé."
              />
            )}
          </View>

          {freeExhaustedNoCredits ? (
            <Button
              label="Vos 3 essais offerts sont utilisés · Voir les packs (dès 1,99 €)"
              onPress={() => router.push('/profile/credits')}
              variant="ghost"
            />
          ) : null}

          <TryOnExampleShowcase />
        </Card>
      </FadeInBlock>

      <FadeInBlock delay={80}>
        <Row gap={SPACING.sm} style={{ flexWrap: 'wrap' }}>
          <StatTile label="Pièces" value={data.counts.garments} hint="Dans mon dressing" />
          <StatTile label="Tenues" value={data.counts.outfits} hint="Enregistrées" />
          <StatTile label="Favoris" value={data.counts.favorites} hint="Coups de cœur" />
        </Row>
      </FadeInBlock>

      {needsStylePassport ? (
        <FadeInBlock delay={95}>
          <Card style={{ gap: 10 }}>
            <Row gap={SPACING.sm} style={{ alignItems: 'center' }}>
              <View style={[styles.tileMedallion, { backgroundColor: colors.accentSoft, borderColor: colors.accentBorder }]}>
                <Palette size={18} color={colors.accent} />
              </View>
              <View style={{ flex: 1, gap: 2 }}>
                <Txt variant="title">Votre Passeport de Style</Txt>
                <Txt variant="caption" color={colors.textMuted}>
                  Indiquez vos couleurs, styles et tailles pour recevoir des tenues vraiment à votre goût.
                </Txt>
              </View>
            </Row>
            <Button
              label="Personnaliser mon style (30 s)"
              variant="secondary"
              compact
              onPress={() => router.push('/profile/preferences')}
            />
          </Card>
        </FadeInBlock>
      ) : null}

      <FadeInBlock delay={110}>
        <Row gap={SPACING.sm} style={{ alignItems: 'stretch' }}>
          <Card onPress={() => router.push('/(tabs)/dressing')} style={styles.quickTile}>
            <View style={[styles.tileMedallion, { backgroundColor: colors.accentSoft, borderColor: colors.accentBorder }]}>
              <Shirt size={18} color={colors.accent} />
            </View>
            <View style={{ gap: 2 }}>
              <Txt variant="title">Mon dressing</Txt>
              <Txt variant="caption" color={colors.textMuted}>Pièces et tenues</Txt>
            </View>
          </Card>

          <Card
            onPress={data.quickActions.stylist.available ? () => router.push('/stylist') : undefined}
            style={[styles.quickTile, !data.quickActions.stylist.available && { opacity: 0.5 }]}
          >
            <View style={[styles.tileMedallion, { backgroundColor: colors.accentSoft, borderColor: colors.accentBorder }]}>
              <Sparkles size={18} color={colors.accent} />
            </View>
            <View style={{ gap: 2 }}>
              <Txt variant="title">Styliste IA</Txt>
              <Txt variant="caption" color={colors.textMuted}>Idées sur mesure</Txt>
            </View>
          </Card>
        </Row>
      </FadeInBlock>

      {dailyLook ? (
        <>
          <SectionTitle
            action={
              <Button
                label={shufflingDaily ? 'Mélange…' : 'Autre idée'}
                variant="ghost"
                compact
                loading={shufflingDaily}
                onPress={() => void shuffleDailyLook()}
                icon={<RefreshCw size={14} color={colors.accent} />}
              />
            }
          >
            Tenue du jour
          </SectionTitle>
          <Card variant="accent" style={{ gap: 12 }}>
            <Row style={{ justifyContent: 'space-between', alignItems: 'center' }}>
              <Row gap={6} style={{ alignItems: 'center', flex: 1 }}>
                <CalendarHeart size={16} color={colors.accent} />
                <Txt variant="title" numberOfLines={1} style={{ flex: 1 }}>{dailyLook.title}</Txt>
              </Row>
              <Badge label="Recommandée" tone="accent" />
            </Row>
            <Row gap={10} style={{ flexWrap: 'wrap' }}>
              {(dailyLook.garments ?? []).map((g) => (
                <Pressable
                  key={g.id}
                  onPress={() => router.push({ pathname: '/wardrobe/[id]', params: { id: g.id } })}
                  style={{ alignItems: 'center', width: 72, gap: 4 }}
                >
                  <RemoteImage uri={g.signedUrl} style={{ width: 72, height: 96, borderRadius: RADIUS.sm }} fallback={g.name} />
                  <Txt variant="caption" color={colors.textMuted} numberOfLines={1}>{g.name}</Txt>
                </Pressable>
              ))}
            </Row>
            <Txt variant="body" color={colors.textMuted}>{dailyLook.explanation}</Txt>
            <Row gap={SPACING.xs} style={{ flexWrap: 'wrap' }}>
              <Button
                label="Essayer sur moi"
                compact
                onPress={() => tryOnGarmentIds(dailyLook.garmentIds)}
                icon={<WandSparkles size={14} color={colors.onAccent} />}
              />
              <Button
                label="Portée aujourd’hui"
                variant="secondary"
                compact
                loading={loggingWear}
                onPress={() => void markLookWornToday(dailyLook)}
                icon={<CheckCircle2 size={14} color={colors.text} />}
              />
              <Button
                label="Enregistrer"
                variant="ghost"
                compact
                onPress={() => void saveProposal(dailyLook)}
                icon={<Sparkles size={14} color={colors.accent} />}
              />
            </Row>
          </Card>
        </>
      ) : null}

      {data.quickActions.stylist.available ? (
        <Card style={{ gap: 10 }}>
          <Txt variant="label" color={colors.textMuted}>Je m’habille pour…</Txt>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: SPACING.xs }}>
            {OCCASION_SHORTCUTS.map((occ) => (
              <Chip
                key={occ.label}
                label={occ.label}
                onPress={() => router.push({ pathname: '/stylist', params: { prompt: occ.prompt } })}
              />
            ))}
          </ScrollView>
        </Card>
      ) : null}

      <SectionTitle>Suggestions de tenues</SectionTitle>
      {data.suggestions.proposals.length ? (
        data.suggestions.proposals.map((proposal, index) => (
          <ProposalCard
            key={`${proposal.title}-${index}`}
            proposal={proposal}
            onTryOn={() => tryOnGarmentIds(proposal.garmentIds)}
            onSave={() => void saveProposal(proposal)}
          />
        ))
      ) : (
        <EmptyState
          title="Pas encore de suggestion"
          message={data.suggestions.reason ?? 'Ajoutez quelques vêtements pour recevoir des idées de tenues.'}
          actionLabel="Ajouter un vêtement"
          onAction={() => router.push('/wardrobe/add')}
          icon={<Plus size={24} color={colors.accent} />}
        />
      )}

      <SectionTitle action={<LinkButton label="Tout voir" onPress={() => router.push('/tryon')} />}>Derniers essayages</SectionTitle>
      {data.recentTryons.filter((j) => j.resultUrl).length ? (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: SPACING.sm }}>
          {data.recentTryons
            .filter((j) => j.resultUrl)
            .map((job) => (
              <Pressable
                key={job.id}
                onPress={() => router.push({ pathname: '/tryon/[id]', params: { id: job.id } })}
                style={({ pressed }) => [
                  styles.tryonTile,
                  { backgroundColor: colors.surface, borderColor: colors.border, opacity: pressed ? 0.88 : 1 },
                ]}
              >
                <View>
                  <RemoteImage uri={job.resultUrl} style={{ width: 138, height: 184 }} />
                  {job.simulated ? <SimulatedBadge /> : null}
                </View>
                <View style={{ padding: 10 }}>
                  <Txt variant="caption" color={colors.textMuted} numberOfLines={1}>
                    {job.garments.map((g) => g.name).join(' + ')}
                  </Txt>
                </View>
              </Pressable>
            ))}
        </ScrollView>
      ) : (
        <EmptyState
          title="Aucun essayage récent"
          message="Vos essayages enregistrés apparaîtront ici en accès direct."
          icon={<WandSparkles size={24} color={colors.accent} />}
        />
      )}

      {data.recommendations.enabled && data.recommendations.items.length ? (
        <>
          <SectionTitle>Recommandations</SectionTitle>
          {data.recommendations.items.map((item, index) => (
            <Card key={`${item.type}-${index}`} style={{ gap: SPACING.sm }}>
              <Txt variant="title">{item.title}</Txt>
              <Txt variant="body" color={colors.textMuted}>{item.message}</Txt>
              {item.garments.length ? (
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: SPACING.sm }}>
                  {item.garments.map((g) => (
                    <GarmentCard
                      key={g.id}
                      garment={g}
                      width={116}
                      categoryLabel={categoryLabel(g.category)}
                      onPress={() => router.push({ pathname: '/wardrobe/[id]', params: { id: g.id } })}
                    />
                  ))}
                </ScrollView>
              ) : null}
              <Row style={{ justifyContent: 'flex-end' }}>
                <Button
                  label={item.action === 'add_garment' ? 'Ajouter une pièce' : 'Voir'}
                  variant="ghost"
                  compact
                  icon={<ArrowRight size={15} color={colors.accent} />}
                  onPress={() =>
                    item.action === 'add_garment'
                      ? router.push('/wardrobe/add')
                      : router.push({ pathname: '/wardrobe/[id]', params: { id: item.garmentIds[0] ?? '' } })
                  }
                />
              </Row>
            </Card>
          ))}
        </>
      ) : null}

      <SectionTitle action={<LinkButton label="Ouvrir" onPress={() => router.push('/(tabs)/dressing')} />}>Derniers ajouts</SectionTitle>
      {data.recentGarments.length ? (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: SPACING.sm }}>
          {data.recentGarments.map((g) => (
            <GarmentCard
              key={g.id}
              garment={g}
              width={126}
              categoryLabel={categoryLabel(g.category)}
              onPress={() => router.push({ pathname: '/wardrobe/[id]', params: { id: g.id } })}
            />
          ))}
        </ScrollView>
      ) : (
        <EmptyState
          title="Votre dressing est prêt"
          message="Ajoutez votre premier vêtement pour activer les suggestions personnalisées."
          actionLabel="Ajouter un vêtement"
          onAction={() => router.push('/wardrobe/add')}
          icon={<Shirt size={24} color={colors.accent} />}
        />
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  heroCard: {
    padding: 20,
    gap: 14,
  },
  heroIcon: {
    width: 42,
    height: 42,
    borderRadius: 21,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  quickTile: {
    flex: 1,
    padding: 16,
    gap: 12,
  },
  tileMedallion: {
    width: 38,
    height: 38,
    borderRadius: 19,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tryonTile: {
    width: 138,
    borderWidth: 1,
    borderRadius: RADIUS.md,
    overflow: 'hidden',
  },
});
