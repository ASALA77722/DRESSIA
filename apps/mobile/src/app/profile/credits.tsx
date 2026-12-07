import { useQueryClient } from '@tanstack/react-query';
import * as WebBrowser from 'expo-web-browser';
import { Coins, CreditCard } from 'lucide-react-native';
import { useState } from 'react';
import { Platform, View } from 'react-native';
import { apiRequest, errorMessage } from '@/api/client';
import { formatDate, formatPrice, useApiQuery } from '@/api/hooks';
import type { Credits, LedgerEntry, Plan } from '@/api/types';
import { useToast } from '@/components/toast';
import { Badge, Banner, Button, Card, EmptyState, Eyebrow, Loading, PageHeader, Row, Screen, SectionTitle, Txt } from '@/components/ui';
import { useAuth } from '@/store/auth';
import { useTheme } from '@/theme/ThemeProvider';
import { SPACING } from '@/theme/tokens';
import { intervalLabel } from '@/utils/price';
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
  paymentMethods: { web: string | null; mobile: string | null };
}

const STATUS_LABELS: Record<string, string> = {
  pending: 'En attente',
  succeeded: 'Réussi',
  failed: 'Échoué',
  refunded: 'Remboursé',
};

const REASON_LABELS: Record<string, string> = {
  purchase: 'Achat',
  subscription: 'Abonnement',
  tryon: 'Essayage',
  admin: 'Geste commercial',
  refund: 'Remboursement',
  welcome: 'Bienvenue',
  expiry: 'Expiration',
};

/** Crédits, offres et historique des paiements. Aucun paiement n'est simulé. */
export default function CreditsScreen() {
  const { user, refresh } = useAuth();
  const { colors } = useTheme();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [buying, setBuying] = useState<string | null>(null);
  const credits = useApiQuery<Credits & { history: LedgerEntry[] }>(['credits'], '/billing/credits');
  const plans = useApiQuery<PlansResponse>(['billing', 'plans'], '/billing/plans');
  const payments = useApiQuery<{ payments: Payment[] }>(['billing', 'payments'], '/billing/payments');
  const subscription = useApiQuery<{ plan: string; planExpiresAt: string | null; subscription: { status: string; currentPeriodEnd: string | null } | null }>(
    ['billing', 'subscription'],
    '/billing/subscription'
  );

  const stripeReady = plans.data?.paymentMethods.web === 'stripe';

  async function buy(plan: Plan) {
    setBuying(plan.id);
    try {
      const res = await apiRequest<{ url: string }>('/billing/checkout', { method: 'POST', body: { planId: plan.id, idempotencyKey: makeUuid() } });
      await WebBrowser.openBrowserAsync(res.url);
      await Promise.all([credits.refetch(), payments.refetch(), subscription.refetch(), refresh()]);
      void queryClient.invalidateQueries({ queryKey: ['home'] });
    } catch (err) {
      toast.show(errorMessage(err), 'error');
    } finally {
      setBuying(null);
    }
  }

  if (credits.isLoading || plans.isLoading) return <Screen scroll={false}><Loading /></Screen>;

  return (
    <Screen>
      <PageHeader eyebrow="ABONNEMENT & SOLDE" title="Crédits et offres" />

      <Card variant="accent" style={{ gap: 10, padding: 20 }}>
        <Eyebrow>SOLDE ACTUEL</Eyebrow>
        <Txt variant="display">
          {credits.data?.balance ?? 0} crédit{(credits.data?.balance ?? 0) > 1 ? 's' : ''}
        </Txt>
        <Txt variant="caption" color={colors.textMuted}>
          {credits.data?.held ? `${credits.data.held} crédit(s) réservé(s) par un essayage en cours · ` : ''}
          {credits.data?.available ?? 0} disponible(s)
        </Txt>
        <Row gap={SPACING.sm} style={{ marginTop: 4, flexWrap: 'wrap' }}>
          <Badge label={user?.plan === 'premium' ? 'Premium' : 'Offre gratuite'} tone="accent" />
          {subscription.data?.planExpiresAt ? <Badge label={`Échéance : ${formatDate(subscription.data.planExpiresAt)}`} /> : null}
        </Row>
      </Card>

      {plans.data?.notice ? <Banner tone="warning" title="Tarifs à valider" message={plans.data.notice} /> : null}

      <SectionTitle>Offres disponibles</SectionTitle>
      {(plans.data?.plans ?? []).map((plan) => (
        <Card key={plan.id} style={{ gap: 10 }}>
          <Row style={{ justifyContent: 'space-between', alignItems: 'baseline' }}>
            <Txt variant="title">{plan.name}</Txt>
            <Txt variant="h2">
              {formatPrice(plan.priceCents, plan.currency)}
              {plan.interval ? ` / ${intervalLabel(plan.interval)}` : ''}
            </Txt>
          </Row>
          <Txt variant="body" color={colors.textMuted}>{plan.features.join(' · ')}</Txt>
          {plan.isHypothesis ? <Txt variant="caption" color={colors.warning}>Hypothèse de tarif : à valider avant commercialisation.</Txt> : null}
          {plan.kind === 'free' ? null : Platform.OS === 'web' && stripeReady ? (
            <Button label={plan.kind === 'subscription' ? 'S’abonner' : 'Acheter'} onPress={() => void buy(plan)} loading={buying === plan.id} />
          ) : (
            <Txt variant="caption" color={colors.warning}>
              {Platform.OS === 'web'
                ? 'Paiement non configuré : aucun achat n’est possible pour le moment.'
                : 'Les achats intégrés (App Store / Google Play) ne sont pas encore connectés : aucun achat n’est possible sur l’application.'}
            </Txt>
          )}
        </Card>
      ))}

      {plans.data?.upcoming.length ? (
        <>
          <SectionTitle>Offres envisagées</SectionTitle>
          <Txt variant="caption" color={colors.textMuted}>
            Ces offres ne sont pas activées : elles ne peuvent pas être achetées. Les tarifs indiqués sont des hypothèses de travail.
          </Txt>
          {plans.data.upcoming.map((plan) => (
            <Card key={plan.id} style={{ gap: 6, opacity: 0.78 }}>
              <Row style={{ justifyContent: 'space-between' }}>
                <Txt variant="title">{plan.name}</Txt>
                <Txt variant="label">
                  {formatPrice(plan.priceCents, plan.currency)}
                  {plan.interval ? ` / ${intervalLabel(plan.interval)}` : ''}
                </Txt>
              </Row>
              <Txt variant="caption" color={colors.textMuted}>{plan.features.join(' · ')}</Txt>
              <Txt variant="caption" color={colors.warning}>{plan.isHypothesis ? 'Hypothèse non validée · non disponible' : 'Non disponible'}</Txt>
            </Card>
          ))}
        </>
      ) : null}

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
