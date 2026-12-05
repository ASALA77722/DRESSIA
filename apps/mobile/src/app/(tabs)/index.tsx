import { useRouter } from 'expo-router';
import { ArrowRight, Plus, Shirt, Sparkles, WandSparkles } from 'lucide-react-native';
import { Pressable, RefreshControl, ScrollView, View } from 'react-native';
import { apiRequest, errorMessage } from '@/api/client';
import { useApiQuery } from '@/api/hooks';
import type { HomeData, Outfit, Proposal } from '@/api/types';
import { GarmentCard, ProposalCard, RemoteImage, SimulatedBadge } from '@/components/garment';
import { useToast } from '@/components/toast';
import { Banner, Button, Card, EmptyState, LinkButton, Loading, Row, Screen, SectionTitle, Txt } from '@/components/ui';
import { useAuth } from '@/store/auth';
import { useTheme } from '@/theme/ThemeProvider';
import { SPACING } from '@/theme/tokens';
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

  const quotaText = data.quota.remaining > 0
    ? `${data.quota.remaining} essai${data.quota.remaining > 1 ? 's' : ''} inclus ce mois-ci`
    : `${data.credits.available} crédit${data.credits.available > 1 ? 's' : ''} disponible${data.credits.available > 1 ? 's' : ''}`;

  return (
    <Screen refreshControl={<RefreshControl refreshing={isRefetching} onRefresh={() => void refetch()} tintColor={colors.accent} />}>
      <View style={{ gap: 2 }}>
        <Txt variant="caption" color={colors.textMuted}>{data.brand.toUpperCase()}</Txt>
        <Txt variant="display">Bonjour, {user?.displayName || 'vous'}</Txt>
      </View>

      <Card style={{ gap: SPACING.md, padding: SPACING.lg }}>
        <Txt variant="h1">Essayez un vêtement</Txt>
        <Txt variant="body" color={colors.textMuted}>
          Choisissez une photo de vous et un ou plusieurs vêtements de votre dressing : l’IA génère un essayage réaliste.
        </Txt>
        {data.quickActions.tryon.available ? (
          <>
            <Button label="Essayer un vêtement" onPress={() => router.push('/tryon')} icon={<WandSparkles size={18} color={colors.onAccent} />} />
            <Txt variant="caption" color={colors.textMuted}>{quotaText}</Txt>
          </>
        ) : (
          <Banner
            tone="warning"
            title="Essayage IA non configuré"
            message="Aucun fournisseur de génération n’est activé sur le serveur. L’essayage n’est pas disponible tant qu’il n’est pas configuré ; rien n’est simulé."
          />
        )}
      </Card>

      <Row gap={SPACING.sm}>
        <Button label="Mon dressing" variant="secondary" onPress={() => router.push('/(tabs)/dressing')} icon={<Shirt size={18} color={colors.text} />} style={{ flex: 1 }} />
        <Button
          label="Styliste IA"
          variant="secondary"
          onPress={() => router.push('/stylist')}
          icon={<Sparkles size={18} color={colors.text} />}
          style={{ flex: 1 }}
          disabled={!data.quickActions.stylist.available}
        />
      </Row>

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
          icon={<Plus size={28} color={colors.textMuted} />}
        />
      )}

      <SectionTitle action={<LinkButton label="Tout voir" onPress={() => router.push('/tryon')} />}>Derniers essayages</SectionTitle>
      {data.recentTryons.filter((j) => j.resultUrl).length ? (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: SPACING.sm }}>
          {data.recentTryons
            .filter((j) => j.resultUrl)
            .map((job) => (
              <Pressable key={job.id} onPress={() => router.push({ pathname: '/tryon/[id]', params: { id: job.id } })} style={{ width: 132, gap: 6 }}>
                <View>
                  <RemoteImage uri={job.resultUrl} style={{ width: 132, height: 176, borderRadius: 16 }} />
                  {job.simulated ? <SimulatedBadge /> : null}
                </View>
                <Txt variant="caption" color={colors.textMuted} numberOfLines={1}>{job.garments.map((g) => g.name).join(' + ')}</Txt>
              </Pressable>
            ))}
        </ScrollView>
      ) : (
        <Card>
          <Txt variant="body" color={colors.textMuted}>Vos essayages enregistrés apparaîtront ici.</Txt>
        </Card>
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
                    <GarmentCard key={g.id} garment={g} width={104} categoryLabel={categoryLabel(g.category)} onPress={() => router.push({ pathname: '/wardrobe/[id]', params: { id: g.id } })} />
                  ))}
                </ScrollView>
              ) : null}
              <Row style={{ justifyContent: 'flex-end' }}>
                <Button
                  label={item.action === 'add_garment' ? 'Ajouter une pièce' : 'Voir'}
                  variant="ghost"
                  compact
                  icon={<ArrowRight size={16} color={colors.accent} />}
                  onPress={() =>
                    item.action === 'add_garment' ? router.push('/wardrobe/add') : router.push({ pathname: '/wardrobe/[id]', params: { id: item.garmentIds[0] ?? '' } })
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
            <GarmentCard key={g.id} garment={g} width={112} categoryLabel={categoryLabel(g.category)} onPress={() => router.push({ pathname: '/wardrobe/[id]', params: { id: g.id } })} />
          ))}
        </ScrollView>
      ) : (
        <Card>
          <Txt variant="body" color={colors.textMuted}>Votre dressing est vide. Ajoutez votre premier vêtement.</Txt>
        </Card>
      )}
    </Screen>
  );
}
