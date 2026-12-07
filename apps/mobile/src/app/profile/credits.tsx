import { useQueryClient } from '@tanstack/react-query';
import * as WebBrowser from 'expo-web-browser';
import { Award, Check, Coins, CreditCard, Gift, MessageSquareHeart, ShieldCheck, Sparkles, Star } from 'lucide-react-native';
import { useState } from 'react';
import { Platform, Pressable, View } from 'react-native';
import { apiRequest, errorMessage } from '@/api/client';
import { formatDate, formatPrice, useApiQuery } from '@/api/hooks';
import type { Credits, LedgerEntry, Plan, ReferralSummary, ReviewsResponse } from '@/api/types';
import { useToast } from '@/components/toast';
import { Badge, Banner, Button, Card, EmptyState, Eyebrow, Input, Loading, PageHeader, Row, Screen, SectionTitle, Txt } from '@/components/ui';
import { useAuth } from '@/store/auth';
import { useTheme } from '@/theme/ThemeProvider';
import { SPACING } from '@/theme/tokens';
import { makeUuid } from '@/utils/uuid';

interface Payment {
  id: string;
  provider: string;
  planId: string;
  amountCents: number;
  currency: string;
  status: string;
  createdAt: string;
}

interface PlansResponse {
  plans: Plan[];
  upcoming: Plan[];
  notice: string | null;
  trial: { freeTryons: number; oneTime: boolean; eligible: boolean };
  unitCosts: {
    standard: { dressiaCreditsRequired: number; fashnCostEurCents: number };
    hdBalanced1k: { dressiaCreditsRequired: number; fashnCostEurCents: number };
    hdQuality4k: { dressiaCreditsRequired: number; fashnCostEurCents: number };
  };
  paymentMethods: { web: string | null; mobile: string | null };
  paymentChannels: {
    livePaymentsEnabled: boolean;
    web: { configured: boolean; active: boolean; feeLabel: string };
    ios: { configured: boolean; active: boolean; feeLabel: string };
  };
}

interface QuotaResponse {
  plan: 'free' | 'premium';
  limit: number;
  used: number;
  remaining: number;
  oneTime: boolean;
  eligible: boolean;
}

const STATUS_LABELS: Record<string, string> = {
  pending: 'En attente',
  succeeded: 'Réussi',
  failed: 'Échoué',
  refunded: 'Remboursé',
};

const REASON_LABELS: Record<string, string> = {
  purchase: 'Achat de pack',
  subscription: 'Abonnement',
  tryon: 'Essayage IA',
  admin: 'Geste commercial',
  refund: 'Remboursement',
  welcome: 'Bienvenue',
  referral: 'Parrainage',
  expiry: 'Expiration',
};

function formatPerTryon(cents: number): string {
  return `${(cents / 100).toFixed(2).replace('.', ',')} € / essayage`;
}

/** Grille tarifaire sans abonnement forcé, solde, parrainage contrôlé et avis authentiques. */
export default function CreditsScreen() {
  const { refresh } = useAuth();
  const { colors } = useTheme();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [buying, setBuying] = useState<string | null>(null);
  const [referralInput, setReferralInput] = useState('');
  const [claimingRef, setClaimingRef] = useState(false);
  const [rating, setRating] = useState(5);
  const [comment, setComment] = useState('');
  const [submittingReview, setSubmittingReview] = useState(false);

  const credits = useApiQuery<Credits & { history: LedgerEntry[] }>(['credits'], '/billing/credits');
  const quota = useApiQuery<QuotaResponse>(['tryon', 'quota'], '/tryon/quota');
  const plans = useApiQuery<PlansResponse>(['billing', 'plans'], '/billing/plans');
  const payments = useApiQuery<{ payments: Payment[] }>(['billing', 'payments'], '/billing/payments');
  const referral = useApiQuery<ReferralSummary>(['billing', 'referral'], '/billing/referral');
  const reviews = useApiQuery<ReviewsResponse>(['billing', 'reviews'], '/billing/reviews');

  const stripeReady = plans.data?.paymentMethods.web === 'stripe';
  const liveEnabled = plans.data?.paymentChannels.livePaymentsEnabled === true;
  const freePlan = (plans.data?.plans ?? []).find((p) => p.kind === 'free');
  const packPlans = (plans.data?.plans ?? []).filter((p) => p.kind === 'pack');
  const freeExhausted = (quota.data?.remaining ?? 0) === 0 && (credits.data?.available ?? 0) === 0;

  async function buy(plan: Plan) {
    setBuying(plan.id);
    try {
      const res = await apiRequest<{ url: string }>('/billing/checkout', {
        method: 'POST',
        body: { planId: plan.id, idempotencyKey: makeUuid() },
      });
      await WebBrowser.openBrowserAsync(res.url);
      await Promise.all([credits.refetch(), payments.refetch(), referral.refetch(), refresh()]);
      void queryClient.invalidateQueries({ queryKey: ['home'] });
    } catch (err) {
      toast.show(errorMessage(err), 'error');
    } finally {
      setBuying(null);
    }
  }

  async function claimReferral() {
    if (!referralInput.trim()) return;
    setClaimingRef(true);
    try {
      const res = await apiRequest<{ message: string }>('/billing/referral/claim', {
        method: 'POST',
        body: { code: referralInput.trim() },
      });
      setReferralInput('');
      toast.show(res.message, 'success');
      void referral.refetch();
    } catch (err) {
      toast.show(errorMessage(err), 'error');
    } finally {
      setClaimingRef(false);
    }
  }

  async function submitReview() {
    if (comment.trim().length < 10) {
      toast.show('Votre avis doit contenir au moins 10 caractères.', 'error');
      return;
    }
    setSubmittingReview(true);
    try {
      await apiRequest('/billing/reviews', {
        method: 'POST',
        body: { rating, comment: comment.trim() },
      });
      setComment('');
      toast.show('Merci, votre avis vérifié a été publié.', 'success');
      void reviews.refetch();
    } catch (err) {
      toast.show(errorMessage(err), 'error');
    } finally {
      setSubmittingReview(false);
    }
  }

  if (credits.isLoading || plans.isLoading) {
    return (
      <Screen scroll={false}>
        <Loading />
      </Screen>
    );
  }

  return (
    <Screen>
      <PageHeader eyebrow="CRÉDITS & TARIFS TRANSPARENTS" title="Votre Atelier DRESSIA" />

      <Card variant="accent" style={{ gap: 10, padding: 20 }}>
        <Eyebrow>SOLDE ACTUEL</Eyebrow>
        <Row style={{ justifyContent: 'space-between', alignItems: 'baseline', flexWrap: 'wrap' }}>
          <Txt variant="display">
            {credits.data?.balance ?? 0} crédit{(credits.data?.balance ?? 0) > 1 ? 's' : ''}
          </Txt>
          <Badge
            label={
              (quota.data?.remaining ?? 0) > 0
                ? `${quota.data?.remaining} essai${(quota.data?.remaining ?? 0) > 1 ? 's' : ''} gratuit${(quota.data?.remaining ?? 0) > 1 ? 's' : ''}`
                : 'Essais gratuits utilisés'
            }
            tone={(quota.data?.remaining ?? 0) > 0 ? 'accent' : 'neutral'}
          />
        </Row>
        <Txt variant="body" color={colors.textMuted}>
          Essayez gratuitement, découvrez la valeur de DRESSIA, puis achetez uniquement les crédits dont vous avez besoin — sans abonnement ni renouvellement caché.
        </Txt>
        {credits.data?.held ? (
          <Txt variant="caption" color={colors.warning}>
            {credits.data.held} crédit(s) réservé(s) pour un essayage en cours · {credits.data.available} disponible(s).
          </Txt>
        ) : null}
      </Card>

      {freeExhausted ? (
        <Banner
          tone="info"
          title="Vos 3 essayages gratuits sont terminés"
          message="Choisissez un pack ci-dessous pour continuer. Paiement unique : vos crédits restent valables sans date d’expiration."
        />
      ) : null}

      <SectionTitle>1. Découverte gratuite (une seule fois)</SectionTitle>
      <Card style={{ gap: 8 }}>
        <Row style={{ justifyContent: 'space-between', alignItems: 'center' }}>
          <Row gap={8}>
            <Sparkles size={18} color={colors.accent} />
            <Txt variant="title">{freePlan?.name ?? '3 essayages standard offerts'}</Txt>
          </Row>
          <Badge
            label={
              quota.data?.eligible === false
                ? 'Non éligible'
                : `${quota.data?.remaining ?? 0}/${quota.data?.limit ?? 3} restants`
            }
            tone={quota.data?.remaining ? 'success' : 'neutral'}
          />
        </Row>
        <Txt variant="caption" color={colors.textMuted}>
          {(freePlan?.features ?? ['3 essayages standard offerts à l’inscription (une seule fois)']).join(' · ')}
        </Txt>
        {quota.data?.eligible === false ? (
          <Txt variant="caption" color={colors.warning}>
            Les essais gratuits de bienvenue sont réservés à un seul compte par personne.
          </Txt>
        ) : null}
      </Card>

      <SectionTitle>2. Packs à l’unité (paiement unique)</SectionTitle>
      <Card style={{ gap: 8 }}>
        <Row gap={8}>
          <ShieldCheck size={17} color={colors.accent} />
          <Txt variant="label">Transparence Standard vs Haute Qualité (HD)</Txt>
        </Row>
        <Txt variant="caption" color={colors.textMuted}>
          • Essayage Standard (FASHN v1.6) = {plans.data?.unitCosts.standard.dressiaCreditsRequired ?? 1} crédit par pièce.{'\n'}
          • Essayage Haute Qualité HD (FASHN Max) = {plans.data?.unitCosts.hdBalanced1k.dressiaCreditsRequired ?? 2} à {plans.data?.unitCosts.hdQuality4k.dressiaCreditsRequired ?? 5} crédits selon la résolution choisie.{'\n'}
          • En cas d’échec technique, aucun crédit n’est débité.
        </Txt>
      </Card>

      {packPlans.map((plan) => {
        const econ = plan.economics;
        const best = econ?.isBestValue === true;
        return (
          <Card key={plan.id} variant={best ? 'accent' : 'default'} style={{ gap: 10 }}>
            <Row style={{ justifyContent: 'space-between', alignItems: 'flex-start', gap: 8 }}>
              <View style={{ flex: 1, gap: 4 }}>
                <Row gap={8} style={{ flexWrap: 'wrap' }}>
                  <Txt variant="title">{plan.name}</Txt>
                  {best ? <Badge label="Le plus avantageux" tone="accent" /> : null}
                  {econ && econ.savingsVsBasePct > 0 ? <Badge label={`-${econ.savingsVsBasePct} % / essai`} tone="success" /> : null}
                </Row>
                <Txt variant="label" color={best ? colors.accent : colors.textMuted}>
                  {econ ? formatPerTryon(econ.pricePerTryonCents) : `${plan.credits} crédits`}
                </Txt>
              </View>
              <View style={{ alignItems: 'flex-end' }}>
                <Txt variant="h2">{formatPrice(plan.priceCents, plan.currency)}</Txt>
                <Txt variant="caption" color={colors.textMuted}>Paiement unique</Txt>
              </View>
            </Row>

            <View style={{ gap: 4 }}>
              {plan.features.map((f) => (
                <Row key={f} gap={6}>
                  <Check size={14} color={colors.accent} />
                  <Txt variant="caption" color={colors.textMuted}>{f}</Txt>
                </Row>
              ))}
            </View>

            {Platform.OS === 'web' && stripeReady ? (
              <Button
                label={`Choisir ce pack · ${formatPrice(plan.priceCents, plan.currency)}`}
                onPress={() => void buy(plan)}
                loading={buying === plan.id}
                variant={best ? 'primary' : 'secondary'}
              />
            ) : (
              <Txt variant="caption" color={colors.warning}>
                {Platform.OS === 'web'
                  ? liveEnabled
                    ? 'Paiement Web (Stripe) non activé sur ce serveur : aucune transaction possible.'
                    : 'Paiement en préparation : aucune transaction réelle n’est activée sans votre autorisation.'
                  : 'Achats intégrés iOS App Store (RevenueCat) en préparation : aucune transaction active.'}
              </Txt>
            )}
          </Card>
        );
      })}

      <Card style={{ gap: 6 }}>
        <Row gap={8}>
          <Award size={16} color={colors.accent} />
          <Txt variant="label">Canaux de paiement préparés</Txt>
        </Row>
        <Txt variant="caption" color={colors.textMuted}>
          • Web (Stripe) : {plans.data?.paymentChannels.web.feeLabel ?? '1,5 % + 0,25 €'} · {plans.data?.paymentChannels.web.active ? 'Prêt (mode test)' : 'En attente d’activation'}{'\n'}
          • iOS App Store (RevenueCat) : {plans.data?.paymentChannels.ios.feeLabel ?? '15 % Small Business / 26 % UE'} · {plans.data?.paymentChannels.ios.active ? 'Prêt' : 'En attente d’activation'}
        </Txt>
      </Card>

      <SectionTitle>Parrainage contrôlé</SectionTitle>
      <Card style={{ gap: 10 }}>
        <Row style={{ justifyContent: 'space-between', alignItems: 'center' }}>
          <Row gap={8}>
            <Gift size={18} color={colors.accent} />
            <Txt variant="title">Votre code : {referral.data?.code ?? '—'}</Txt>
          </Row>
          <Badge
            label={`${referral.data?.rewardedCount ?? 0}/${referral.data?.maxRewarded ?? 5} récompensés`}
            tone="neutral"
          />
        </Row>
        <Txt variant="caption" color={colors.textMuted}>
          Offrez +{referral.data?.refereeRewardCredits ?? 1} crédit à un proche lors de son 1er achat de pack, et recevez +{referral.data?.referrerRewardCredits ?? 2} crédits (limité à {referral.data?.maxRewarded ?? 5} parrainages récompensés, uniquement après un vrai premier achat).
        </Txt>
        {referral.data?.claimedByMe ? (
          <Badge
            label={
              referral.data.claimedByMe.status === 'rewarded'
                ? 'Parrainage validé · bonus crédité'
                : 'Code parrain enregistré · bonus activé à votre 1er achat'
            }
            tone={referral.data.claimedByMe.status === 'rewarded' ? 'success' : 'accent'}
          />
        ) : (
          <Row gap={8} style={{ alignItems: 'flex-end' }}>
            <View style={{ flex: 1 }}>
              <Input
                label="Saisir un code parrain (dans les 48 h)"
                value={referralInput}
                onChangeText={setReferralInput}
                autoCapitalize="characters"
                placeholder="Ex. : DRS-A1B2C3"
              />
            </View>
            <Button label="Valider" onPress={() => void claimReferral()} loading={claimingRef} disabled={!referralInput.trim()} />
          </Row>
        )}
      </Card>

      <SectionTitle>Avis clients vérifiés</SectionTitle>
      <Card style={{ gap: 10 }}>
        <Row style={{ justifyContent: 'space-between', alignItems: 'center' }}>
          <Row gap={8}>
            <MessageSquareHeart size={18} color={colors.accent} />
            <Txt variant="title">
              {reviews.data?.totalCount
                ? `${reviews.data.averageRating}/5 (${reviews.data.totalCount} avis vérifié${reviews.data.totalCount > 1 ? 's' : ''})`
                : 'Aucun avis publié pour le moment'}
            </Txt>
          </Row>
          <Badge label="100 % authentiques" tone="accent" />
        </Row>
        <Txt variant="caption" color={colors.textMuted}>
          DRESSIA n’affiche que les avis rédigés par des membres ayant réalisé au moins un essayage virtuel réussi.
        </Txt>

        {reviews.data?.canReview ? (
          <View style={{ gap: 8, paddingTop: 4 }}>
            <Txt variant="label">{reviews.data.myReview ? 'Modifier votre avis vérifié' : 'Partager votre retour'}</Txt>
            <Row gap={6}>
              {[1, 2, 3, 4, 5].map((star) => (
                <Pressable key={star} onPress={() => setRating(star)} accessibilityRole="button" accessibilityLabel={`${star} étoile${star > 1 ? 's' : ''}`}>
                  <Star size={22} color={star <= rating ? colors.accent : colors.border} fill={star <= rating ? colors.accent : 'transparent'} />
                </Pressable>
              ))}
            </Row>
            <Input
              label="Votre commentaire (10 caractères min.)"
              value={comment}
              onChangeText={setComment}
              placeholder="Décrivez la qualité de vos essayages..."
            />
            <Button label="Publier mon avis vérifié" onPress={() => void submitReview()} loading={submittingReview} variant="secondary" />
          </View>
        ) : (
          <Txt variant="caption" color={colors.textMuted}>
            Réalisez un premier essayage réussi pour pouvoir déposer votre avis.
          </Txt>
        )}

        {(reviews.data?.reviews ?? []).map((rev) => (
          <View key={rev.id} style={{ borderTopWidth: 1, borderTopColor: colors.border, paddingTop: 10, gap: 4 }}>
            <Row style={{ justifyContent: 'space-between' }}>
              <Txt variant="label">{rev.authorName}</Txt>
              <Badge label={`${rev.rating}/5 · ${rev.verifiedTryonsCount} essai${rev.verifiedTryonsCount > 1 ? 's' : ''}`} tone="success" />
            </Row>
            <Txt variant="body" color={colors.textMuted}>{rev.comment}</Txt>
          </View>
        ))}
      </Card>

      <SectionTitle>Historique des crédits</SectionTitle>
      {credits.data?.history.length ? (
        credits.data.history.map((entry) => (
          <Card key={entry.id}>
            <Row style={{ justifyContent: 'space-between' }}>
              <View style={{ flex: 1, gap: 2 }}>
                <Txt variant="label">{REASON_LABELS[entry.reason] ?? entry.reason}</Txt>
                <Txt variant="caption" color={colors.textMuted}>{entry.description ?? formatDate(entry.createdAt)}</Txt>
              </View>
              <Badge label={entry.delta > 0 ? `+${entry.delta}` : String(entry.delta)} tone={entry.delta >= 0 ? 'success' : 'neutral'} />
            </Row>
          </Card>
        ))
      ) : (
        <EmptyState
          title="Aucun mouvement"
          message="Vos attributions et consommations de crédits apparaîtront ici."
          icon={<Coins size={24} color={colors.accent} />}
        />
      )}

      <SectionTitle>Paiements</SectionTitle>
      {payments.data?.payments.length ? (
        payments.data.payments.map((payment) => (
          <Card key={payment.id}>
            <Row style={{ justifyContent: 'space-between' }}>
              <View style={{ flex: 1, gap: 2 }}>
                <Txt variant="label">{payment.planId}</Txt>
                <Txt variant="caption" color={colors.textMuted}>{payment.provider} · {formatDate(payment.createdAt)}</Txt>
              </View>
              <Badge
                label={`${formatPrice(payment.amountCents, payment.currency)} · ${STATUS_LABELS[payment.status] ?? payment.status}`}
                tone={payment.status === 'succeeded' ? 'success' : payment.status === 'failed' ? 'danger' : 'neutral'}
              />
            </Row>
          </Card>
        ))
      ) : (
        <EmptyState
          title="Aucun paiement enregistré"
          message="Votre historique de facturation reste vide tant qu’aucun achat n’a été effectué."
          icon={<CreditCard size={24} color={colors.accent} />}
        />
      )}
    </Screen>
  );
}
