import { useQueryClient } from '@tanstack/react-query';
import { useLocalSearchParams } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import { Check, Coins, CreditCard, Crown, ExternalLink, Gift, MessageSquareHeart, ShieldCheck, Sparkles, Star } from 'lucide-react-native';
import { useEffect, useState } from 'react';
import { Linking, Platform, Pressable, StyleSheet, View } from 'react-native';
import { apiRequest, errorMessage } from '@/api/client';
import { formatDate, formatPrice, useApiQuery } from '@/api/hooks';
import type { Credits, LedgerEntry, Plan, ReferralSummary, ReviewsResponse } from '@/api/types';
import { useToast } from '@/components/toast';
import { Badge, Banner, Button, Card, EmptyState, Eyebrow, Input, Loading, PageHeader, Row, Screen, SectionTitle, Txt } from '@/components/ui';
import { useAuth } from '@/store/auth';
import { useTheme } from '@/theme/ThemeProvider';
import { RADIUS, SPACING } from '@/theme/tokens';
import { makeUuid } from '@/utils/uuid';

interface Payment {
  id: string;
  provider: string;
  externalId?: string;
  planId: string | null;
  amountCents: number;
  refundedCents?: number;
  currency: string;
  status: 'pending' | 'succeeded' | 'failed' | 'refunded' | string;
  paymentMethodType?: string | null;
  receiptUrl?: string | null;
  failureMessage?: string | null;
  livemode?: boolean;
  createdAt: string;
}

interface PlansResponse {
  plans: Plan[];
  previewPacks?: Plan[];
  trial: { freeTryons: number; oneTime: boolean; eligible: boolean };
  paymentMethods: { web: string | null; mobile: string | null };
  paymentChannels: {
    livePaymentsEnabled: boolean;
    web?: { mode?: 'unconfigured' | 'test' | 'live'; active?: boolean };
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
  succeeded: 'Validé',
  failed: 'Refusé',
  refunded: 'Remboursé',
};

const REASON_LABELS: Record<string, string> = {
  purchase: 'Pack de crédits',
  subscription: 'Formule mensuelle',
  tryon: 'Essayage virtuel',
  admin: 'Crédit offert',
  refund: 'Remboursement',
  welcome: 'Bienvenue',
  referral: 'Parrainage',
  expiry: 'Expiration',
};

function formatPerTryon(cents: number): string {
  return `${(cents / 100).toFixed(2).replace('.', ',')} € / essayage`;
}

function formatSavingsEur(cents: number): string {
  return `${(cents / 100).toFixed(2).replace('.', ',')} €`;
}

/** Espace crédits, offres, parrainage et avis vérifiés — design éditorial sombre DRESSIA. */
export default function CreditsScreen() {
  const { user, refresh } = useAuth();
  const { colors } = useTheme();
  const toast = useToast();
  const queryClient = useQueryClient();
  const params = useLocalSearchParams<{ checkout?: string; session_id?: string }>();
  const [buying, setBuying] = useState<string | null>(null);
  const [checkoutBanner, setCheckoutBanner] = useState<{ tone: 'success' | 'info' | 'warning'; title: string; message: string } | null>(null);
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
  const stripeMode = plans.data?.paymentChannels.web?.mode ?? 'unconfigured';
  const liveEnabled = plans.data?.paymentChannels.livePaymentsEnabled === true;
  const canCheckoutWeb = stripeReady && (stripeMode === 'test' || liveEnabled);
  const activePacks = (plans.data?.plans ?? []).filter((p) => p.kind === 'pack');
  const previewPacks = user?.role === 'admin' ? (plans.data?.previewPacks ?? []) : [];
  const displayedPacks = activePacks.length ? activePacks : previewPacks;
  const isPreviewMode = activePacks.length === 0 && previewPacks.length > 0;

  useEffect(() => {
    if (params.checkout === 'cancel') {
      setCheckoutBanner({
        tone: 'info',
        title: 'Paiement annulé',
        message: 'La page de paiement a été fermée avant confirmation. Aucun montant n’a été débité.',
      });
      return;
    }
    if (params.checkout === 'success' && params.session_id) {
      let active = true;
      const pollSession = async (attempt = 0) => {
        try {
          const res = await apiRequest<{ payment: Payment }>(`/billing/checkout/${encodeURIComponent(params.session_id!)}`);
          if (!active) return;
          if (res.payment.status === 'succeeded') {
            setCheckoutBanner({
              tone: 'success',
              title: 'Paiement confirmé',
              message: 'Vos crédits ont été ajoutés automatiquement après validation Stripe.',
            });
            void Promise.all([credits.refetch(), payments.refetch(), referral.refetch(), refresh()]);
            void queryClient.invalidateQueries({ queryKey: ['home'] });
            return;
          }
          if (res.payment.status === 'failed') {
            setCheckoutBanner({
              tone: 'warning',
              title: 'Paiement non abouti',
              message: res.payment.failureMessage ?? 'Le paiement a été refusé ou annulé. Aucun crédit n’a été ajouté.',
            });
            return;
          }
          if (attempt < 4) {
            setCheckoutBanner({
              tone: 'info',
              title: 'Confirmation en cours',
              message: 'Nous attendons la confirmation sécurisée de Stripe avant d’attribuer vos crédits.',
            });
            setTimeout(() => void pollSession(attempt + 1), 1500);
          }
        } catch {
          // Session introuvable ou hors ligne : ne rien inventer.
        }
      };
      void pollSession();
      return () => {
        active = false;
      };
    }
  }, [params.checkout, params.session_id]);

  // Hiérarchie commerciale : mettre le pack le plus avantageux (75 crédits) en tête.
  const orderedPacks = [...displayedPacks].sort((a, b) => {
    if (a.economics?.isBestValue && !b.economics?.isBestValue) return -1;
    if (!a.economics?.isBestValue && b.economics?.isBestValue) return 1;
    return b.credits - a.credits;
  });

  const freeRemaining = quota.data?.remaining ?? 0;
  const freeLimit = quota.data?.limit ?? 3;
  const freeExhausted = freeRemaining === 0 && (credits.data?.available ?? 0) === 0;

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
      <PageHeader eyebrow="ATELIER DRESSIA · CRÉDITS" title="Votre solde et nos formules" />

      {checkoutBanner ? <Banner tone={checkoutBanner.tone} title={checkoutBanner.title} message={checkoutBanner.message} /> : null}

      {/* Carte Héro : Solde et essai gratuit unique */}
      <Card variant="accent" style={styles.heroCard}>
        <Row style={{ justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap' }} gap={8}>
          <Eyebrow>SOLDE DISPONIBLE</Eyebrow>
          <Badge
            label={
              freeRemaining > 0
                ? `${freeRemaining} essai${freeRemaining > 1 ? 's' : ''} offert${freeRemaining > 1 ? 's' : ''}`
                : 'Essais offerts utilisés'
            }
            tone={freeRemaining > 0 ? 'accent' : 'neutral'}
          />
        </Row>

        <View style={{ gap: 4 }}>
          <Txt variant="display">
            {credits.data?.balance ?? 0} crédit{(credits.data?.balance ?? 0) > 1 ? 's' : ''}
          </Txt>
          {credits.data?.held ? (
            <Txt variant="caption" color={colors.accent}>
              {credits.data.held} crédit(s) en cours d’utilisation · {credits.data.available} disponible(s)
            </Txt>
          ) : null}
        </View>

        <View style={[styles.divider, { backgroundColor: colors.border }]} />

        <Row gap={10} style={{ alignItems: 'flex-start' }}>
          <View style={[styles.iconBadge, { backgroundColor: colors.accentSoft, borderColor: colors.accentBorder }]}>
            <Sparkles size={16} color={colors.accent} />
          </View>
          <View style={{ flex: 1, gap: 4 }}>
            <Txt variant="label">
              {quota.data?.eligible === false
                ? 'Essais gratuits réservés à un seul compte par personne'
                : `${freeRemaining} sur ${freeLimit} essayages gratuits restants`}
            </Txt>
            <Txt variant="caption" color={colors.textMuted}>
              Chaque nouveau membre reçoit 3 essayages gratuits au total, utilisables une seule fois, sans carte bancaire ni abonnement.
            </Txt>
          </View>
        </Row>
      </Card>

      {freeExhausted && activePacks.length > 0 ? (
        <Banner
          tone="info"
          title="Vos 3 essayages offerts sont terminés"
          message="Prolongez l’expérience avec un pack à l’unité : vos crédits restent valables sans limite de durée."
        />
      ) : null}

      {/* Offres de packs (uniquement validées pour les clients, ou aperçu privé admin) */}
      <SectionTitle>Packs à la carte · Sans abonnement</SectionTitle>

      {orderedPacks.length > 0 ? (
        <View style={{ gap: SPACING.md }}>
          {isPreviewMode ? (
            <Banner
              tone="info"
              title="Aperçu administrateur uniquement"
              message="Ces tarifs proposés ne sont pas encore activés ni visibles pour les membres. Aucun paiement ne peut être déclenché."
            />
          ) : null}

          <Txt variant="body" color={colors.textMuted}>
            Un essai Standard utilise 1 crédit. Un rendu Haute Définition utilise 2 à 5 crédits selon la finesse souhaitée. En cas d’imprévu, aucun crédit n’est décompté.
          </Txt>

          {orderedPacks.map((plan) => {
            const econ = plan.economics;
            const best = econ?.isBestValue === true;
            const savingsPct = econ?.savingsVsBasePct ?? 0;
            const savingsCents = econ?.savingsVsBaseCents ?? 0;

            return (
              <Card
                key={plan.id}
                variant={best ? 'accent' : 'default'}
                style={[
                  styles.packCard,
                  best && { borderWidth: 1.5, borderColor: colors.accent },
                ]}
              >
                {best ? (
                  <Row gap={8} style={{ flexWrap: 'wrap' }}>
                    <Badge label="Meilleur prix à l’unité" tone="accent" />
                    {savingsPct > 0 ? (
                      <Badge
                        label={`Économisez ${savingsPct} %${savingsCents > 0 ? ` · ${formatSavingsEur(savingsCents)}` : ''}`}
                        tone="success"
                      />
                    ) : null}
                  </Row>
                ) : savingsPct > 0 ? (
                  <Row gap={8} style={{ flexWrap: 'wrap' }}>
                    <Badge
                      label={`Économisez ${savingsPct} %${savingsCents > 0 ? ` · ${formatSavingsEur(savingsCents)}` : ''}`}
                      tone="success"
                    />
                  </Row>
                ) : (
                  <Row gap={8}>
                    <Badge label="Format découverte" tone="neutral" />
                  </Row>
                )}

                <Row style={{ justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 12 }}>
                  <View style={{ flexGrow: 1, flexShrink: 1, minWidth: 150, gap: 6 }}>
                    <Row gap={8}>
                      {best ? <Crown size={18} color={colors.accent} /> : null}
                      <Txt variant="h2">{plan.credits} crédits</Txt>
                    </Row>
                    <Txt variant="label" color={best ? colors.accent : colors.text}>
                      {econ ? formatPerTryon(econ.pricePerTryonCents) : `${plan.credits} essayages`}
                    </Txt>
                  </View>

                  <View style={{ alignItems: 'flex-end', gap: 2 }}>
                    <Txt variant="display" style={styles.packPrice}>
                      {formatPrice(plan.priceCents, plan.currency)}
                    </Txt>
                    <Txt variant="caption" color={colors.textMuted}>Paiement unique</Txt>
                  </View>
                </Row>

                <View style={[styles.divider, { backgroundColor: colors.border }]} />

                <View style={{ gap: 8 }}>
                  {plan.features
                    .filter((f) => !f.toLowerCase().includes('hypothèse'))
                    .map((f) => (
                      <Row key={f} gap={8}>
                        <Check size={15} color={colors.accent} />
                        <Txt variant="caption" color={colors.textMuted} style={{ flex: 1 }}>{f}</Txt>
                      </Row>
                    ))}
                </View>

                {!isPreviewMode && Platform.OS === 'web' && canCheckoutWeb ? (
                  <Button
                    label={`Choisir ${plan.credits} crédits · ${formatPrice(plan.priceCents, plan.currency)}`}
                    onPress={() => void buy(plan)}
                    loading={buying === plan.id}
                    variant={best ? 'primary' : 'secondary'}
                  />
                ) : (
                  <View style={[styles.lockedNote, { backgroundColor: colors.surfaceAlt, borderColor: colors.border }]}>
                    <ShieldCheck size={15} color={colors.textMuted} />
                    <Txt variant="caption" color={colors.textMuted} style={{ flex: 1 }}>
                      {isPreviewMode
                        ? 'En attente de validation tarifaire avant mise en ligne'
                        : 'Achat bientôt disponible · Paiement sécurisé sans abonnement'}
                    </Txt>
                  </View>
                )}
              </Card>
            );
          })}
        </View>
      ) : (
        <Card style={{ gap: 10, padding: 22 }}>
          <Row gap={10}>
            <View style={[styles.iconBadge, { backgroundColor: colors.accentSoft, borderColor: colors.accentBorder }]}>
              <Crown size={17} color={colors.accent} />
            </View>
            <Txt variant="title" style={{ flex: 1 }}>Nos packs de crédits arrivent prochainement</Txt>
          </Row>
          <Txt variant="body" color={colors.textMuted}>
            Profitez dès maintenant de vos 3 essayages gratuits offerts. Nos packs sans abonnement seront bientôt disponibles ici.
          </Txt>
        </Card>
      )}

      {/* Parrainage contrôlé */}
      <SectionTitle>Inviter une amie</SectionTitle>
      <Card style={{ gap: 12, padding: 20 }}>
        <Row style={{ justifyContent: 'space-between', alignItems: 'center' }}>
          <Row gap={8}>
            <Gift size={18} color={colors.accent} />
            <Txt variant="title">Code : {referral.data?.code ?? '—'}</Txt>
          </Row>
          <Badge
            label={`${referral.data?.rewardedCount ?? 0}/${referral.data?.maxRewarded ?? 5} invitations`}
            tone="neutral"
          />
        </Row>
        <Txt variant="caption" color={colors.textMuted}>
          Partagez votre code : votre invitée reçoit +{referral.data?.refereeRewardCredits ?? 1} crédit lors de son premier achat de pack, et vous recevez +{referral.data?.referrerRewardCredits ?? 2} crédits (jusqu’à {referral.data?.maxRewarded ?? 5} parrainages récompensés).
        </Txt>
        {referral.data?.claimedByMe ? (
          <Badge
            label={
              referral.data.claimedByMe.status === 'rewarded'
                ? 'Parrainage validé · bonus crédité'
                : 'Code enregistré · bonus offert au premier achat'
            }
            tone={referral.data.claimedByMe.status === 'rewarded' ? 'success' : 'accent'}
          />
        ) : (
          <Row gap={8} style={{ alignItems: 'flex-end' }}>
            <View style={{ flex: 1 }}>
              <Input
                label="Code reçu d’une amie"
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

      {/* Avis authentiques */}
      <SectionTitle>Avis vérifiés</SectionTitle>
      <Card style={{ gap: 12, padding: 20 }}>
        <Row style={{ justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
          <Row gap={8}>
            <MessageSquareHeart size={18} color={colors.accent} />
            <Txt variant="title">
              {reviews.data?.totalCount
                ? `${reviews.data.averageRating}/5 · ${reviews.data.totalCount} avis vérifié${reviews.data.totalCount > 1 ? 's' : ''}`
                : 'Aucun avis publié pour le moment'}
            </Txt>
          </Row>
          <Badge label="Membres vérifiés" tone="accent" />
        </Row>
        <Txt variant="caption" color={colors.textMuted}>
          Seuls les membres ayant déjà réalisé au moins un essayage peuvent publier leur retour d’expérience.
        </Txt>

        {reviews.data?.canReview ? (
          <View style={{ gap: 10, paddingTop: 4 }}>
            <Txt variant="label">{reviews.data.myReview ? 'Mettre à jour votre avis' : 'Partager votre avis'}</Txt>
            <Row gap={8}>
              {[1, 2, 3, 4, 5].map((star) => (
                <Pressable key={star} onPress={() => setRating(star)} accessibilityRole="button" accessibilityLabel={`${star} étoile${star > 1 ? 's' : ''}`}>
                  <Star size={22} color={star <= rating ? colors.accent : colors.border} fill={star <= rating ? colors.accent : 'transparent'} />
                </Pressable>
              ))}
            </Row>
            <Input
              label="Votre retour (10 caractères minimum)"
              value={comment}
              onChangeText={setComment}
              placeholder="Décrivez votre expérience d’essayage..."
            />
            <Button label="Publier mon avis" onPress={() => void submitReview()} loading={submittingReview} variant="secondary" />
          </View>
        ) : null}

        {(reviews.data?.reviews ?? []).map((rev) => (
          <View key={rev.id} style={{ borderTopWidth: 1, borderTopColor: colors.border, paddingTop: 12, gap: 4 }}>
            <Row style={{ justifyContent: 'space-between' }}>
              <Txt variant="label">{rev.authorName}</Txt>
              <Badge label={`${rev.rating}/5 · ${rev.verifiedTryonsCount} essai${rev.verifiedTryonsCount > 1 ? 's' : ''}`} tone="success" />
            </Row>
            <Txt variant="body" color={colors.textMuted}>{rev.comment}</Txt>
          </View>
        ))}
      </Card>

      {/* Historique crédits & paiements */}
      <SectionTitle>Mouvements de crédits</SectionTitle>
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
          message="Vos crédits offerts, packs et essayages apparaîtront ici."
          icon={<Coins size={24} color={colors.accent} />}
        />
      )}

      <SectionTitle>Facturation</SectionTitle>
      {payments.data?.payments.length ? (
        payments.data.payments.map((payment) => (
          <Card key={payment.id} style={{ gap: 8 }}>
            <Row style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
              <View style={{ flex: 1, minWidth: 160, gap: 2 }}>
                <Row gap={6} style={{ flexWrap: 'wrap' }}>
                  <Txt variant="label">{payment.planId ?? 'Pack de crédits'}</Txt>
                  {payment.livemode === false ? <Badge label="Mode test" tone="neutral" /> : null}
                </Row>
                <Txt variant="caption" color={colors.textMuted}>
                  {formatDate(payment.createdAt)}
                  {payment.paymentMethodType ? ` · ${payment.paymentMethodType}` : ''}
                </Txt>
              </View>
              <Badge
                label={`${formatPrice(payment.amountCents, payment.currency)} · ${STATUS_LABELS[payment.status] ?? payment.status}`}
                tone={payment.status === 'succeeded' ? 'success' : payment.status === 'failed' ? 'danger' : payment.status === 'refunded' ? 'warning' : 'neutral'}
              />
            </Row>
            {payment.failureMessage ? (
              <Txt variant="caption" color={colors.danger}>{payment.failureMessage}</Txt>
            ) : null}
            {payment.status === 'refunded' && payment.refundedCents ? (
              <Txt variant="caption" color={colors.warning}>
                Montant remboursé : {formatPrice(payment.refundedCents, payment.currency)}
              </Txt>
            ) : null}
            {payment.receiptUrl ? (
              <Row style={{ justifyContent: 'flex-end' }}>
                <Button
                  label="Reçu Stripe"
                  variant="ghost"
                  compact
                  icon={<ExternalLink size={14} color={colors.accent} />}
                  onPress={() => void Linking.openURL(payment.receiptUrl!)}
                />
              </Row>
            ) : null}
          </Card>
        ))
      ) : (
        <EmptyState
          title="Aucun achat enregistré"
          message="Vos reçus apparaîtront ici si vous choisissez un pack ultérieurement."
          icon={<CreditCard size={24} color={colors.accent} />}
        />
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  heroCard: {
    gap: 14,
    padding: 22,
  },
  divider: {
    height: 1,
    width: '100%',
    opacity: 0.7,
  },
  iconBadge: {
    width: 34,
    height: 34,
    borderRadius: 17,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  packCard: {
    gap: 14,
    padding: 22,
  },
  packPrice: {
    fontSize: 28,
    lineHeight: 32,
  },
  lockedNote: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderWidth: 1,
    borderRadius: RADIUS.md,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
});
