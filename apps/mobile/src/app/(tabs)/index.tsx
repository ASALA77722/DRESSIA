import { useRouter } from 'expo-router';
import { ArrowRight, Camera, Plus, Shirt, Sparkles, WandSparkles } from 'lucide-react-native';
import { Pressable, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { apiRequest, errorMessage } from '@/api/client';
import { useApiQuery } from '@/api/hooks';
import type { HomeData, Outfit, Proposal } from '@/api/types';
import { GarmentCard, ProposalCard, RemoteImage, SimulatedBadge } from '@/components/garment';
import { TryOnExampleShowcase } from '@/components/TryOnExampleShowcase';
import { useToast } from '@/components/toast';
import { Badge, Banner, Button, Card, EmptyState, Eyebrow, FadeInBlock, LinkButton, Loading, PageHeader, Row, Screen, SectionTitle, Txt } from '@/components/ui';
import { useAuth } from '@/store/auth';
import { useTheme } from '@/theme/ThemeProvider';
import { RADIUS, SPACING } from '@/theme/tokens';
import { useCategoryLabel } from '@/utils/labels';

export default function HomeScreen() {
  const { user } = useAuth();
  const { colors } = useTheme();
  const router = useRouter();
  const toast = useToast();
  const categoryLabel = useCategoryLabel();
  const { data, isLoading, error, refetch, isRefetching } = useApiQuery<HomeData>(['home'], '/home');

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
      void refetch();
    } catch (err) {
      toast.show(errorMessage(err), 'error');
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

      <FadeInBlock delay={90}>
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

      <SectionTitle>Suggestions de tenues</SectionTitle>
      {data.suggestions.proposals.length ? (
        data.suggestions.proposals.map((proposal, index) => (
          <ProposalCard key={`${proposal.title}-${index}`} proposal={proposal} onSave={() => void saveProposal(proposal)} />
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
