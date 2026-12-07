import { useQueryClient } from '@tanstack/react-query';
import { Activity, Shield, Users } from 'lucide-react-native';
import { useState } from 'react';
import { Linking, ScrollView, View } from 'react-native';
import { apiRequest, errorMessage } from '@/api/client';
import { formatDate, formatPrice, useApiQuery } from '@/api/hooks';
import type { PackEconomics, Plan, SubscriptionEconomics } from '@/api/types';
import { useToast } from '@/components/toast';
import { Badge, Banner, Button, Card, Chip, EmptyState, Input, Loading, PageHeader, Row, Screen, SectionTitle, StatTile, Txt } from '@/components/ui';
import { useAuth } from '@/store/auth';
import { useTheme } from '@/theme/ThemeProvider';
import { SPACING } from '@/theme/tokens';
import { confirmDialog } from '@/utils/dialog';
import { makeUuid } from '@/utils/uuid';

type Tab = 'synthese' | 'rentabilite' | 'utilisateurs' | 'fournisseurs' | 'offres' | 'activite';

const FASHN_MAX_PRESETS = [
  {
    id: 'quality-2k',
    label: 'Quality 2K (Le meilleur · 4 crédits)',
    generationMode: 'quality',
    resolution: '2k',
  },
  {
    id: 'balanced-2k',
    label: 'Balanced 2K (3 crédits)',
    generationMode: 'balanced',
    resolution: '2k',
  },
  {
    id: 'balanced-1k',
    label: 'Balanced 1K (2 crédits)',
    generationMode: 'balanced',
    resolution: '1k',
  },
  {
    id: 'fast-1k',
    label: 'Fast 1K (1 crédit)',
    generationMode: 'fast',
    resolution: '1k',
  },
] as const;

interface ProfitabilityReport {
  generatedAt: string;
  assumptions: { usdToEur: number; vatRate: number; appleIapFeeRate: number; storageCostPerTryonEurCents: number };
  users: {
    total: number;
    freeUsers: number;
    paidUsers: number;
    conversionRatePct: number;
    freeTrialEligibleCount: number;
    blockedAbuseAttempts: number;
  };
  referrals: { pending: number; rewarded: number };
  tryons: {
    totalSucceeded: number;
    freeTryons: number;
    paidTryons: number;
    standardTryons: number;
    hdTryons: number;
    failedJobs: number;
  };
  costs: {
    fashnActualUsdCents: number;
    fashnActualEurCents: number;
    fashnUncertainUsdCents: number;
    freeTrialsFashnEurCents: number;
    stylistAiEurCents: number;
    allAiEurCents: number;
    estimatedStorageEurCents: number;
    totalVariableCostsEurCents: number;
  };
  revenue: {
    grossEurCents: number;
    refundedEurCents: number;
    failedCount?: number;
    vatEurCents: number;
    netExVatEurCents: number;
    paymentFeesEurCents: number;
    byChannel: {
      webStripe: { count: number; grossEurCents: number; feesEurCents: number };
      iosAppStore: { count: number; grossEurCents: number; feesEurCents: number };
    };
  };
  accounting?: {
    paidByCustomersEurCents: number;
    stripeFeesEurCents: number;
    paymentFeesTotalEurCents: number;
    vatEurCents: number;
    aiServicesEurCents: number;
    storageVariableEurCents: number;
    remainingAmountEurCents: number;
    refundedEurCents: number;
    bankPayouts: {
      paidEurCents: number;
      inTransitEurCents: number;
      pendingEurCents: number;
      failedEurCents: number;
      count: number;
    };
  };
  profitability: {
    contributionMarginEurCents: number;
    avgCostPerUserEurCents: number;
    avgFashnCostPerUserEurCents: number;
    avgRevenuePerUserEurCents: number;
    avgRevenuePerPaidUserEurCents: number;
    disclaimer: string;
  };
  packEconomics: PackEconomics[];
  subscriptionEconomics?: SubscriptionEconomics;
}

interface Metrics {
  generatedAt: string;
  users: { total: number; premium: number; suspended: number; new30d: number };
  content: { garments: number; outfits: number };
  tryon: {
    byStatus: Record<string, { jobs: number; generations: number }>;
    generations: number;
    spendLocked: boolean;
    cost: { estimatedCents: number; actualCents: number; uncertainCents: number; currency: string };
  };
  ai: {
    byProvider: Array<{ kind: string; provider: string; currency: string; calls: number; failures: number; costCents: number; uncertainCostCents: number }>;
    estimatedCostEurCents: number;
    usdToEur: number;
    note: string;
  };
  revenue: { byStatus: Array<{ status: string; currency: string; count: number; amountCents: number }>; succeededEurCents: number; note: string };
  credits: { granted: number; consumed: number; outstanding: number };
  errors: { last24h: number; total: number };
  providers: Array<{ kind: string; provider: string; label: string; isEnabled: boolean; ready: boolean; costPerGenerationCents: number; currency: string }>;
}

interface AdminUser {
  id: string;
  email: string;
  displayName: string;
  role: string;
  status: string;
  plan: string;
  createdAt: string;
  lastLoginAt: string | null;
  credits: number;
}

interface ProviderSummary {
  kind: 'tryon' | 'llm';
  provider: string;
  label: string;
  status: 'active' | 'retired';
  retiredReason: string | null;
  isEnabled: boolean;
  isDefault: boolean;
  ready: boolean;
  localOnly: boolean;
  hasSecret: boolean;
  secretFingerprint: string | null;
  config?: Record<string, unknown>;
  model: string | null;
  modelAllowed: boolean;
  modelWarning: string | null;
  costPerGenerationCents: number;
  costOverrideCents: number | null;
  costBasis: string;
  currency: string;
  dataRetention: string;
  trainsOnData: boolean;
  notes: string;
}

interface RoutingState {
  spendLocked: boolean;
  spendCapCents: number;
  routing: { multiGarment: string | null; fallbacks: string[] };
  providers: Array<{ provider: string; label: string; status: 'active' | 'retired'; ready: boolean; isDefault: boolean; localOnly: boolean; multiGarment: boolean }>;
}

interface SpendCap {
  capCents: number;
  currency: string;
  verifiedCents: number;
  uncertainCents: number;
  inProgressCents: number;
  totalCents: number;
  remainingCents: number;
}

interface AdminJob {
  id: string;
  status: string;
  provider: string | null;
  model: string | null;
  generations: number;
  creditsCharged: number;
  estimatedCostCents: number;
  actualCostCents: number | null;
  uncertainCostCents: number | null;
  errorCode: string | null;
  createdAt: string;
}

interface Source {
  id: string;
  name: string;
  kind: string;
  isEnabled: boolean;
  hasSecret: boolean;
  status: string;
  lastSyncedAt: string | null;
  lastError: string | null;
}

interface LogRow {
  id: string;
  level?: string;
  code?: string | null;
  message?: string;
  route?: string | null;
  createdAt: string;
  kind?: string;
  provider?: string;
  model?: string | null;
  status?: string;
  costCents?: number;
  currency?: string;
  errorCode?: string | null;
  action?: string;
  targetType?: string | null;
  targetId?: string | null;
}

interface AdminPayment {
  id: string;
  userEmail?: string | null;
  provider: string;
  externalId?: string;
  planId: string | null;
  amountCents: number;
  stripeFeeCents?: number | null;
  vatCents?: number | null;
  netCents?: number | null;
  refundedCents?: number;
  currency: string;
  status: string;
  paymentIntentId?: string | null;
  paymentMethodType?: string | null;
  failureMessage?: string | null;
  livemode?: boolean;
  createdAt: string;
}

interface AdminPayout {
  id: string;
  provider: string;
  externalId: string;
  amountCents: number;
  currency: string;
  status: string;
  arrivalDate: string | null;
  method: string | null;
  failureMessage: string | null;
  livemode: boolean;
  createdAt: string;
}

interface StripeStatusReport {
  configured: boolean;
  webhookConfigured: boolean;
  mode: 'unconfigured' | 'test' | 'live';
  livePaymentsEnabled: boolean;
  checkoutReady: boolean;
  keyFingerprint: string | null;
  webhookUrl: string;
  payoutScheduleNote: string;
  legalActivationChecklist: Array<{ step: string; detail: string; done: boolean }>;
}

interface CreditEntry {
  id: string;
  email: string | null;
  delta: number;
  reason: string;
  description: string | null;
  createdAt: string;
}

/** Administration : indicateurs, utilisateurs, fournisseurs, offres, coûts, revenus et erreurs. */
export default function AdminScreen() {
  const { user } = useAuth();
  const { colors } = useTheme();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [tab, setTab] = useState<Tab>('synthese');
  const [search, setSearch] = useState('');
  const [grant, setGrant] = useState<Record<string, string>>({});
  const [capInput, setCapInput] = useState('');
  const [fashnQuickKey, setFashnQuickKey] = useState('');
  const [maxPreset, setMaxPreset] = useState<(typeof FASHN_MAX_PRESETS)[number]['id']>('quality-2k');
  const [providerSecrets, setProviderSecrets] = useState<Record<string, string>>({});
  const [providerChecks, setProviderChecks] = useState<Record<string, { ok: boolean; message: string }>>({});
  const [checkingProvider, setCheckingProvider] = useState<string | null>(null);

  const isAdmin = user?.role === 'admin';
  const metrics = useApiQuery<Metrics>(['admin', 'metrics'], '/admin/metrics', { enabled: isAdmin });
  const profitability = useApiQuery<ProfitabilityReport>(['admin', 'profitability'], '/admin/profitability', { enabled: isAdmin && tab === 'rentabilite' });
  const stripeStatus = useApiQuery<StripeStatusReport>(['admin', 'stripe-status'], '/admin/stripe/status', { enabled: isAdmin && tab === 'rentabilite' });
  const revenue = useApiQuery<{ monthly: Array<{ month: string; currency: string; amountCents: number; count: number }> }>(['admin', 'revenue'], '/admin/revenue', { enabled: isAdmin && tab === 'synthese' });
  const errors = useApiQuery<{ errors: LogRow[] }>(['admin', 'errors'], '/admin/errors?limit=30', { enabled: isAdmin && tab === 'synthese' });
  const users = useApiQuery<{ users: AdminUser[] }>(['admin', 'users', search], `/admin/users${search.trim() ? `?q=${encodeURIComponent(search.trim())}` : ''}`, { enabled: isAdmin && tab === 'utilisateurs' });
  const credits = useApiQuery<{ entries: CreditEntry[] }>(['admin', 'credits'], '/admin/credits?limit=30', { enabled: isAdmin && tab === 'utilisateurs' });
  const providers = useApiQuery<{ providers: ProviderSummary[] }>(['admin', 'providers'], '/admin/providers', { enabled: isAdmin && tab === 'fournisseurs' });
  const sources = useApiQuery<{ sources: Source[] }>(['admin', 'sources'], '/admin/sources', { enabled: isAdmin && tab === 'fournisseurs' });
  const settings = useApiQuery<{ settings: Array<{ key: string; value: unknown }>; flags: Array<{ key: string; enabled: boolean; description: string }> }>(
    ['admin', 'settings'],
    '/admin/settings',
    { enabled: isAdmin && tab === 'fournisseurs' }
  );
  const plans = useApiQuery<{ plans: Plan[] }>(['admin', 'plans'], '/admin/plans', { enabled: isAdmin && tab === 'offres' });
  const routing = useApiQuery<RoutingState>(['admin', 'tryon-routing'], '/admin/tryon/routing', { enabled: isAdmin && tab === 'fournisseurs' });
  const spendCap = useApiQuery<SpendCap>(['admin', 'tryon-spend-cap'], '/admin/tryon/spend-cap', { enabled: isAdmin && tab === 'fournisseurs' });
  const jobs = useApiQuery<{ jobs: AdminJob[] }>(['admin', 'jobs'], '/admin/jobs?limit=30', { enabled: isAdmin && tab === 'activite' });
  const aiUsage = useApiQuery<{ usage: LogRow[] }>(['admin', 'ai-usage'], '/admin/ai-usage?limit=30', { enabled: isAdmin && tab === 'activite' });
  const payments = useApiQuery<{ payments: AdminPayment[] }>(['admin', 'payments'], '/admin/payments?limit=30', { enabled: isAdmin && tab === 'activite' });
  const payoutsQuery = useApiQuery<{ payouts: AdminPayout[]; summary: { paidEurCents: number; inTransitEurCents: number; pendingEurCents: number; failedEurCents: number } }>(
    ['admin', 'payouts'],
    '/admin/payouts?limit=30',
    { enabled: isAdmin && tab === 'activite' }
  );
  const audit = useApiQuery<{ audit: LogRow[] }>(['admin', 'audit'], '/admin/audit?limit=30', { enabled: isAdmin && tab === 'activite' });

  async function run(action: () => Promise<unknown>, keys: string[], message: string) {
    try {
      await action();
      for (const key of keys) void queryClient.invalidateQueries({ queryKey: ['admin', key] });
      toast.show(message, 'success');
    } catch (err) {
      toast.show(errorMessage(err), 'error');
    }
  }

  async function toggleSpendLock(locked: boolean) {
    if (
      !locked &&
      !(await confirmDialog(
        'Lever le verrou de dépense ?',
        'Les essayages pourront envoyer des photos aux fournisseurs activés et générer des coûts. Vérifiez le plafond mensuel avant de confirmer.',
        'Lever le verrou',
        false
      ))
    ) {
      return;
    }
    void run(
      () => apiRequest('/admin/tryon/spend-lock', { method: 'PUT', body: { locked } }),
      ['tryon-routing', 'metrics'],
      locked ? 'Appels aux fournisseurs verrouillés.' : 'Appels aux fournisseurs autorisés.'
    );
    void queryClient.invalidateQueries({ queryKey: ['tryon', 'status'] });
  }

  function saveRouting(multiGarment: string | null, fallbacks: string[]) {
    void run(() => apiRequest('/admin/tryon/routing', { method: 'PUT', body: { multiGarment, fallbacks } }), ['tryon-routing'], 'Routage mis à jour.');
  }

  async function saveSpendCap() {
    const usd = Number(capInput.replace(',', '.'));
    if (!Number.isFinite(usd) || usd <= 0) {
      toast.show('Indiquez un montant en dollars supérieur à zéro.', 'error');
      return;
    }
    const capCents = Math.round(usd * 100);
    const current = ((spendCap.data?.capCents ?? 0) / 100).toFixed(2);
    const confirmed = await confirmDialog(
      'Modifier le plafond de dépense ?',
      `Le plafond mensuel des essayages passera de ${current} USD à ${usd.toFixed(2)} USD. Il s’applique à tous les comptes et ne peut pas être désactivé.`,
      'Enregistrer',
      false
    );
    if (!confirmed) return;
    void run(
      () => apiRequest('/admin/tryon/spend-cap', { method: 'PUT', body: { capCents } }),
      ['tryon-spend-cap', 'tryon-routing', 'metrics'],
      'Plafond de dépense mis à jour.'
    );
    setCapInput('');
  }

  function toggleFallback(provider: string) {
    const current = routing.data?.routing.fallbacks ?? [];
    const next = current.includes(provider) ? current.filter((p) => p !== provider) : [...current, provider].slice(0, 5);
    saveRouting(routing.data?.routing.multiGarment ?? null, next);
  }

  async function refundPayment(payment: AdminPayment) {
    const confirmed = await confirmDialog(
      'Rembourser ce paiement Stripe ?',
      `Montant : ${formatPrice(payment.amountCents, payment.currency)}. Les crédits non consommés correspondants seront automatiquement retirés du compte client.`,
      'Rembourser',
      true
    );
    if (!confirmed) return;
    void run(
      () => apiRequest(`/admin/payments/${payment.id}/refund`, { method: 'POST', body: { reason: 'requested_by_customer' } }),
      ['payments', 'profitability', 'metrics', 'revenue', 'audit'],
      'Remboursement enregistré.'
    );
  }

  async function activateFashnSuite() {
    const trimmed = fashnQuickKey.trim();
    if (!trimmed) {
      toast.show('Collez votre clé API FASHN (depuis app.fashn.ai/api).', 'error');
      return;
    }
    const preset = FASHN_MAX_PRESETS.find((p) => p.id === maxPreset) ?? FASHN_MAX_PRESETS[0];
    try {
      await apiRequest('/admin/providers/tryon/fashn-max', {
        method: 'PUT',
        body: {
          secret: trimmed,
          isEnabled: true,
          isDefault: true,
          config: {
            model: 'tryon-max',
            generationMode: preset.generationMode,
            resolution: preset.resolution,
            outputFormat: 'jpeg',
          },
        },
      });
      await apiRequest('/admin/providers/tryon/fashn', {
        method: 'PUT',
        body: {
          secret: trimmed,
          isEnabled: true,
          config: {
            model: 'tryon-v1.6',
            mode: 'quality',
            moderationLevel: 'permissive',
            outputFormat: 'jpeg',
          },
        },
      });
      setFashnQuickKey('');
      void queryClient.invalidateQueries({ queryKey: ['admin', 'providers'] });
      void queryClient.invalidateQueries({ queryKey: ['admin', 'metrics'] });
      void queryClient.invalidateQueries({ queryKey: ['admin', 'tryon-routing'] });
      void queryClient.invalidateQueries({ queryKey: ['tryon', 'status'] });
      toast.show(`FASHN Try-On Max (${preset.label}) activé par défaut + v1.6 Quality pour les essais gratuits.`, 'success');
    } catch (err) {
      toast.show(errorMessage(err), 'error');
    }
  }

  async function applyFashnMaxPreset(presetId: (typeof FASHN_MAX_PRESETS)[number]['id']) {
    const preset = FASHN_MAX_PRESETS.find((p) => p.id === presetId) ?? FASHN_MAX_PRESETS[0];
    setMaxPreset(preset.id);
    await run(
      () =>
        apiRequest('/admin/providers/tryon/fashn-max', {
          method: 'PUT',
          body: {
            isDefault: true,
            isEnabled: true,
            config: {
              model: 'tryon-max',
              generationMode: preset.generationMode,
              resolution: preset.resolution,
              outputFormat: 'jpeg',
            },
          },
        }),
      ['providers', 'metrics', 'tryon-routing'],
      `FASHN Try-On Max réglé sur ${preset.label}.`
    );
    void queryClient.invalidateQueries({ queryKey: ['tryon', 'status'] });
  }

  async function saveProviderSecret(kind: 'tryon' | 'llm', provider: string) {
    const key = `${kind}:${provider}`;
    const trimmed = (providerSecrets[key] ?? '').trim();
    if (!trimmed) {
      toast.show('Saisissez une clé API avant d’enregistrer.', 'error');
      return;
    }
    await run(
      () => apiRequest(`/admin/providers/${kind}/${provider}`, { method: 'PUT', body: { secret: trimmed, isEnabled: true } }),
      ['providers', 'metrics', 'tryon-routing'],
      'Clé enregistrée (chiffrée AES-256-GCM) et fournisseur activé.'
    );
    void queryClient.invalidateQueries({ queryKey: ['tryon', 'status'] });
    setProviderSecrets((prev) => ({ ...prev, [key]: '' }));
  }

  async function clearProviderSecret(kind: 'tryon' | 'llm', provider: string, label: string) {
    if (
      !(await confirmDialog(
        `Retirer la clé de ${label} ?`,
        'La clé enregistrée en base sera supprimée. Si aucune clé n’est définie dans l’environnement serveur, ce fournisseur ne sera plus opérationnel.',
        'Retirer',
        true
      ))
    ) {
      return;
    }
    await run(
      () => apiRequest(`/admin/providers/${kind}/${provider}`, { method: 'PUT', body: { secret: null, isEnabled: false } }),
      ['providers', 'metrics', 'tryon-routing'],
      'Clé retirée.'
    );
    void queryClient.invalidateQueries({ queryKey: ['tryon', 'status'] });
    setProviderChecks((prev) => {
      const next = { ...prev };
      delete next[`${kind}:${provider}`];
      return next;
    });
  }

  async function checkProviderConnection(kind: 'tryon' | 'llm', provider: string) {
    const key = `${kind}:${provider}`;
    try {
      setCheckingProvider(key);
      const res = await apiRequest<{ ok: boolean; status: string; message: string }>(`/admin/providers/${kind}/${provider}/check`, {
        method: 'POST',
      });
      setProviderChecks((prev) => ({ ...prev, [key]: { ok: res.ok, message: res.message } }));
      toast.show(res.message, res.ok ? 'success' : 'error');
    } catch (err) {
      toast.show(errorMessage(err), 'error');
    } finally {
      setCheckingProvider(null);
    }
  }

  if (!isAdmin) {
    return (
      <Screen>
        <EmptyState title="Accès réservé" message="Ce compte n’a pas les droits d’administration." icon={<Shield size={24} color={colors.accent} />} />
      </Screen>
    );
  }

  return (
    <Screen>
      <PageHeader eyebrow="CONSOLE OPÉRATIONS" title="Administration" />

      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: SPACING.sm }}>
        {(['synthese', 'rentabilite', 'utilisateurs', 'fournisseurs', 'offres', 'activite'] as const).map((t) => (
          <Chip
            key={t}
            label={{ synthese: 'Synthèse', rentabilite: 'Rentabilité', utilisateurs: 'Utilisateurs', fournisseurs: 'Fournisseurs', offres: 'Offres', activite: 'Activité' }[t]}
            selected={tab === t}
            onPress={() => setTab(t)}
          />
        ))}
      </ScrollView>

      {tab === 'synthese' ? (
        metrics.isLoading ? (
          <Loading />
        ) : metrics.error || !metrics.data ? (
          <Banner tone="error" title="Indicateurs indisponibles" message={metrics.error ? errorMessage(metrics.error) : ''} />
        ) : (
          <>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: SPACING.sm }}>
              <StatTile label="Comptes" value={metrics.data.users.total} />
              <StatTile label="Nouveaux (30 j)" value={metrics.data.users.new30d} />
              <StatTile label="Premium" value={metrics.data.users.premium} />
              <StatTile label="Suspendus" value={metrics.data.users.suspended} />
              <StatTile label="Vêtements" value={metrics.data.content.garments} />
              <StatTile label="Tenues" value={metrics.data.content.outfits} />
              <StatTile label="Générations" value={metrics.data.tryon.generations} />
              <StatTile label="Erreurs (24 h)" value={metrics.data.errors.last24h} />
              <StatTile label="Coût vérifié" value={`${(metrics.data.tryon.cost.actualCents / 100).toFixed(3)} ${metrics.data.tryon.cost.currency}`} />
              <StatTile label="Coût non vérifié" value={`${(metrics.data.tryon.cost.uncertainCents / 100).toFixed(3)} ${metrics.data.tryon.cost.currency}`} />
            </View>
            <Txt variant="caption" color={colors.textMuted}>
              Coût des essayages : montants vérifiés (consommation renvoyée par le fournisseur) et montants que le fournisseur a pu facturer sans vérification possible (délai dépassé, coupure).
            </Txt>

            <SectionTitle>Coûts IA</SectionTitle>
            <Card style={{ gap: 6 }}>
              <Txt variant="h2">{formatPrice(metrics.data.ai.estimatedCostEurCents)}</Txt>
              <Txt variant="caption" color={colors.textMuted}>{metrics.data.ai.note} (1 USD = {metrics.data.ai.usdToEur} EUR)</Txt>
              {metrics.data.ai.byProvider.map((row) => (
                <Txt key={`${row.kind}-${row.provider}-${row.currency}`} variant="caption" color={colors.textMuted}>
                  {row.kind} · {row.provider} : {row.calls} appel(s), {row.failures} échec(s), {(row.costCents / 100).toFixed(2)} {row.currency}
                  {row.uncertainCostCents > 0 ? ` (dont ${(row.uncertainCostCents / 100).toFixed(2)} non vérifié)` : ''}
                </Txt>
              ))}
              {!metrics.data.ai.byProvider.length ? <Txt variant="body" color={colors.textMuted}>Aucun appel IA enregistré.</Txt> : null}
            </Card>

            <SectionTitle>Revenus</SectionTitle>
            <Card style={{ gap: 6 }}>
              <Txt variant="h2">{formatPrice(metrics.data.revenue.succeededEurCents)}</Txt>
              <Txt variant="caption" color={colors.textMuted}>{metrics.data.revenue.note}</Txt>
              {metrics.data.revenue.byStatus.map((row) => (
                <Txt key={`${row.status}-${row.currency}`} variant="caption" color={colors.textMuted}>
                  {row.status} : {row.count} paiement(s), {formatPrice(row.amountCents, row.currency)}
                </Txt>
              ))}
              {!metrics.data.revenue.byStatus.length ? <Txt variant="body" color={colors.textMuted}>Aucun paiement enregistré.</Txt> : null}
              {revenue.data?.monthly.map((row) => (
                <Txt key={`${row.month}-${row.currency}`} variant="caption" color={colors.textMuted}>
                  {row.month} : {formatPrice(row.amountCents, row.currency)} ({row.count})
                </Txt>
              ))}
            </Card>

            <SectionTitle>Crédits</SectionTitle>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: SPACING.sm }}>
              <StatTile label="Accordés" value={metrics.data.credits.granted} />
              <StatTile label="Consommés" value={metrics.data.credits.consumed} />
              <StatTile label="En circulation" value={metrics.data.credits.outstanding} />
            </View>

            <SectionTitle>Dernières erreurs</SectionTitle>
            {errors.data?.errors.length ? (
              errors.data.errors.map((row) => (
                <Card key={row.id} style={{ gap: 4 }}>
                  <Badge label={row.code ?? row.level ?? 'error'} tone={row.level === 'error' ? 'danger' : 'warning'} />
                  <Txt variant="caption">{row.message}</Txt>
                  <Txt variant="caption" color={colors.textMuted}>{row.route ?? '—'} · {formatDate(row.createdAt)}</Txt>
                </Card>
              ))
            ) : (
              <Card><Txt variant="body" color={colors.textMuted}>Aucune erreur enregistrée.</Txt></Card>
            )}
            <Txt variant="caption" color={colors.textMuted}>Mis à jour le {formatDate(metrics.data.generatedAt)}</Txt>
          </>
        )
      ) : null}

      {tab === 'rentabilite' ? (
        profitability.isLoading ? (
          <Loading />
        ) : profitability.error || !profitability.data ? (
          <Banner tone="error" title="Rentabilité indisponible" message={profitability.error ? errorMessage(profitability.error) : ''} />
        ) : (
          <>
            <Banner tone="info" title="Marge contributive (non-bénéfice net)" message={profitability.data.profitability.disclaimer} />

            <SectionTitle>Acquisition & conversion</SectionTitle>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: SPACING.sm }}>
              <StatTile label="Utilisateurs gratuits" value={profitability.data.users.freeUsers} />
              <StatTile label="Utilisateurs payants" value={profitability.data.users.paidUsers} />
              <StatTile label="Taux de conversion" value={`${profitability.data.users.conversionRatePct.toFixed(1)} %`} />
              <StatTile label="Abus bloqués" value={profitability.data.users.blockedAbuseAttempts} />
              <StatTile label="Parrainages récompensés" value={profitability.data.referrals.rewarded} />
            </View>

            <SectionTitle>Essayages & dépenses FASHN</SectionTitle>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: SPACING.sm }}>
              <StatTile label="Essayages réussis" value={profitability.data.tryons.totalSucceeded} />
              <StatTile label="Standard" value={profitability.data.tryons.standardTryons} />
              <StatTile label="Haute Qualité HD" value={profitability.data.tryons.hdTryons} />
              <StatTile label="Gratuits (3 offerts)" value={profitability.data.tryons.freeTryons} />
              <StatTile label="Dépense FASHN" value={`${(profitability.data.costs.fashnActualUsdCents / 100).toFixed(3)} USD`} />
              <StatTile label="FASHN en EUR" value={formatPrice(Math.round(profitability.data.costs.fashnActualEurCents))} />
            </View>

            <SectionTitle>Comptabilité & Encaissement</SectionTitle>
            <Card style={{ gap: 8 }}>
              <Row style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
                <Txt variant="label">Montant payé par les clients (TTC)</Txt>
                <Txt variant="h2">{formatPrice(profitability.data.accounting?.paidByCustomersEurCents ?? profitability.data.revenue.grossEurCents)}</Txt>
              </Row>
              <Row style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
                <Txt variant="caption" color={colors.textMuted}>Frais Stripe (prélevés automatiquement)</Txt>
                <Txt variant="label">{formatPrice(profitability.data.accounting?.stripeFeesEurCents ?? profitability.data.revenue.byChannel.webStripe.feesEurCents)}</Txt>
              </Row>
              <Row style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
                <Txt variant="caption" color={colors.textMuted}>TVA applicable ({Math.round(profitability.data.assumptions.vatRate * 100)} %)</Txt>
                <Txt variant="label">{formatPrice(profitability.data.accounting?.vatEurCents ?? profitability.data.revenue.vatEurCents)}</Txt>
              </Row>
              <Row style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
                <Txt variant="caption" color={colors.textMuted}>Coût des services IA (FASHN + Styliste)</Txt>
                <Txt variant="label">{formatPrice(Math.round(profitability.data.accounting?.aiServicesEurCents ?? profitability.data.costs.allAiEurCents))}</Txt>
              </Row>
              <Row style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
                <Txt variant="caption" color={colors.textMuted}>Stockage variable estimé</Txt>
                <Txt variant="label">{formatPrice(Math.round(profitability.data.accounting?.storageVariableEurCents ?? profitability.data.costs.estimatedStorageEurCents))}</Txt>
              </Row>
              <Row style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
                <Txt variant="caption" color={colors.textMuted}>Remboursements</Txt>
                <Txt variant="label" color={profitability.data.revenue.refundedEurCents > 0 ? colors.warning : colors.text}>
                  {formatPrice(profitability.data.accounting?.refundedEurCents ?? profitability.data.revenue.refundedEurCents)}
                </Txt>
              </Row>
              <Row style={{ justifyContent: 'space-between', flexWrap: 'wrap', paddingTop: 4 }}>
                <Txt variant="title">Montant restant (marge contributive)</Txt>
                <Txt variant="h2" color={profitability.data.profitability.contributionMarginEurCents >= 0 ? colors.success : colors.danger}>
                  {formatPrice(Math.round(profitability.data.accounting?.remainingAmountEurCents ?? profitability.data.profitability.contributionMarginEurCents))}
                </Txt>
              </Row>
              {profitability.data.accounting?.bankPayouts ? (
                <Txt variant="caption" color={colors.textMuted} style={{ paddingTop: 4 }}>
                  Versements bancaires Stripe : {formatPrice(profitability.data.accounting.bankPayouts.paidEurCents)} versés · {formatPrice(profitability.data.accounting.bankPayouts.inTransitEurCents)} en transit · {formatPrice(profitability.data.accounting.bankPayouts.failedEurCents)} échoués ({profitability.data.accounting.bankPayouts.count} virement(s))
                </Txt>
              ) : null}
              <Txt variant="caption" color={colors.textMuted}>
                Web Stripe : {profitability.data.revenue.byChannel.webStripe.count} paiement(s) · {formatPrice(profitability.data.revenue.byChannel.webStripe.grossEurCents)}{'\n'}
                iOS App Store : {profitability.data.revenue.byChannel.iosAppStore.count} paiement(s) · {formatPrice(profitability.data.revenue.byChannel.iosAppStore.grossEurCents)} (frais {formatPrice(profitability.data.revenue.byChannel.iosAppStore.feesEurCents)})
              </Txt>
              <Txt variant="caption" color={colors.textMuted}>
                Coût variable moyen / utilisateur : {(profitability.data.profitability.avgCostPerUserEurCents / 100).toFixed(3)} € · Revenu moyen / payant : {formatPrice(Math.round(profitability.data.profitability.avgRevenuePerPaidUserEurCents))}
              </Txt>
            </Card>

            {stripeStatus.data ? (
              <>
                <SectionTitle>Stripe & Activation légale</SectionTitle>
                <Card style={{ gap: 8 }}>
                  <Row style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
                    <Txt variant="title">Encaissement Stripe</Txt>
                    <Badge
                      label={
                        stripeStatus.data.mode === 'live'
                          ? stripeStatus.data.livePaymentsEnabled
                            ? 'Production active'
                            : 'Clé live verrouillée'
                          : stripeStatus.data.mode === 'test'
                            ? 'Mode Test prêt'
                            : 'Non configuré'
                      }
                      tone={stripeStatus.data.mode === 'test' ? 'accent' : stripeStatus.data.mode === 'live' && stripeStatus.data.livePaymentsEnabled ? 'success' : 'warning'}
                    />
                  </Row>
                  <Txt variant="caption" color={colors.textMuted}>{stripeStatus.data.payoutScheduleNote}</Txt>
                  <Txt variant="caption" color={colors.textMuted}>
                    Webhook sécurisé : {stripeStatus.data.webhookUrl} ({stripeStatus.data.webhookConfigured ? 'secret configuré' : 'secret manquant'})
                    {stripeStatus.data.keyFingerprint ? ` · clé ${stripeStatus.data.keyFingerprint}` : ''}
                  </Txt>
                  {stripeStatus.data.legalActivationChecklist.map((item) => (
                    <View key={item.step} style={{ gap: 2, paddingTop: 4 }}>
                      <Row style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 6 }}>
                        <Txt variant="label">{item.step}</Txt>
                        <Badge label={item.done ? 'Prêt' : 'À finaliser'} tone={item.done ? 'success' : 'neutral'} />
                      </Row>
                      <Txt variant="caption" color={colors.textMuted}>{item.detail}</Txt>
                    </View>
                  ))}
                </Card>
              </>
            ) : null}

            <SectionTitle>Rentabilité unitaire par pack (Standard 1 crédit)</SectionTitle>
            {profitability.data.packEconomics.map((p) => (
              <Card key={p.id ?? p.planId ?? p.name} variant={p.isBestValue ? 'accent' : 'default'} style={{ gap: 4 }}>
                <Row style={{ justifyContent: 'space-between' }}>
                  <Txt variant="title">{p.name}</Txt>
                  <Badge label={formatPrice(p.priceCents, p.currency)} tone={p.isBestValue ? 'accent' : 'neutral'} />
                </Row>
                <Txt variant="caption" color={colors.textMuted}>
                  Web Stripe (1,5 % + 0,25 €) : marge {formatPrice(Math.round(p.channels.webStripe.contributionMarginCents))} ({p.channels.webStripe.contributionMarginPctOfExVat} %){'\n'}
                  iOS Small Business (15 %) : marge {formatPrice(Math.round(p.channels.iosSmallBusiness15.contributionMarginCents))} ({p.channels.iosSmallBusiness15.contributionMarginPctOfExVat} %){'\n'}
                  iOS Standard UE (26 %) : marge {formatPrice(Math.round(p.channels.iosStandardEu26.contributionMarginCents))} ({p.channels.iosStandardEu26.contributionMarginPctOfExVat} %)
                </Txt>
              </Card>
            ))}

            {profitability.data.subscriptionEconomics ? (
              <>
                <SectionTitle>Évaluation Premium mensuel (7,99 € · 40 générations · non activé)</SectionTitle>
                <Banner tone="warning" title="Analyse avant activation" message={profitability.data.subscriptionEconomics.recommendation} />
                {profitability.data.subscriptionEconomics.scenarios.map((sc) => (
                  <Card key={sc.scenario} style={{ gap: 4 }}>
                    <Txt variant="title">{sc.label}</Txt>
                    <Txt variant="caption" color={colors.textMuted}>
                      Coût variable total : {formatPrice(Math.round(sc.totalVariableCostEurCents))} (FASHN {(sc.fashnCostUsdCents / 100).toFixed(2)} $ = {formatPrice(Math.round(sc.fashnCostEurCents))}){'\n'}
                      Web Stripe : {formatPrice(Math.round(sc.channels.webStripe.contributionMarginCents))} ({sc.channels.webStripe.contributionMarginPctOfExVat} %){'\n'}
                      iOS 15 % : {formatPrice(Math.round(sc.channels.iosSmallBusiness15.contributionMarginCents))} · iOS 26 % : {formatPrice(Math.round(sc.channels.iosStandardEu26.contributionMarginCents))}
                    </Txt>
                  </Card>
                ))}
              </>
            ) : null}
          </>
        )
      ) : null}

      {tab === 'utilisateurs' ? (
        <>
          <Input placeholder="Rechercher un e-mail ou un nom" value={search} onChangeText={setSearch} autoCapitalize="none" />
          {users.isLoading ? (
            <Loading />
          ) : users.data?.users.length ? (
            users.data.users.map((u) => (
              <Card key={u.id} style={{ gap: SPACING.sm }}>
                <Row style={{ justifyContent: 'space-between', alignItems: 'flex-start' }}>
                  <View style={{ flex: 1, gap: 2 }}>
                    <Txt variant="title">{u.displayName}</Txt>
                    <Txt variant="caption" color={colors.textMuted}>{u.email} · {u.role} · inscrit le {formatDate(u.createdAt)}</Txt>
                    <Txt variant="caption" color={colors.textMuted}>
                      {u.credits} crédit(s) · dernière connexion : {formatDate(u.lastLoginAt)}
                    </Txt>
                  </View>
                  <Badge label={u.status === 'suspended' ? 'Suspendu' : u.plan} tone={u.status === 'suspended' ? 'danger' : u.plan === 'premium' ? 'accent' : 'neutral'} />
                </Row>
                <Row gap={SPACING.sm} style={{ flexWrap: 'wrap' }}>
                  <Chip
                    label={u.status === 'suspended' ? 'Réactiver' : 'Suspendre'}
                    selected={u.status === 'suspended'}
                    onPress={() =>
                      void run(
                        () => apiRequest(`/admin/users/${u.id}`, { method: 'PATCH', body: { status: u.status === 'suspended' ? 'active' : 'suspended' } }),
                        ['users'],
                        'Compte mis à jour.'
                      )
                    }
                  />
                  <Chip
                    label={u.plan === 'premium' ? 'Retirer Premium' : 'Passer Premium'}
                    selected={u.plan === 'premium'}
                    onPress={() =>
                      void run(
                        () => apiRequest(`/admin/users/${u.id}`, { method: 'PATCH', body: { plan: u.plan === 'premium' ? 'free' : 'premium' } }),
                        ['users'],
                        'Offre mise à jour.'
                      )
                    }
                  />
                </Row>
                <Row gap={SPACING.sm}>
                  <Input
                    placeholder="Crédits à offrir"
                    value={grant[u.id] ?? ''}
                    onChangeText={(v) => setGrant((g) => ({ ...g, [u.id]: v }))}
                    keyboardType="number-pad"
                    style={{ flex: 1 }}
                  />
                  <Button
                    label="Offrir"
                    compact
                    onPress={() => {
                      const amount = Math.floor(Number(grant[u.id]));
                      if (!Number.isFinite(amount) || amount < 1) {
                        toast.show('Indiquez un nombre entier de crédits.', 'error');
                        return;
                      }
                      void run(
                        () => apiRequest(`/admin/users/${u.id}/credits`, { method: 'POST', body: { amount, idempotencyKey: makeUuid(), description: 'Geste commercial' } }),
                        ['users', 'credits'],
                        `${amount} crédit(s) accordé(s).`
                      );
                      setGrant((g) => ({ ...g, [u.id]: '' }));
                    }}
                  />
                </Row>
              </Card>
            ))
          ) : (
            <EmptyState title="Aucun compte" message="Aucun résultat pour cette recherche." icon={<Users size={24} color={colors.accent} />} />
          )}

          <SectionTitle>Derniers mouvements de crédits</SectionTitle>
          {credits.data?.entries.length ? (
            credits.data.entries.map((entry) => (
              <Card key={entry.id}>
                <Row style={{ justifyContent: 'space-between' }}>
                  <View style={{ flex: 1, gap: 2 }}>
                    <Txt variant="label">{entry.email ?? 'compte supprimé'}</Txt>
                    <Txt variant="caption" color={colors.textMuted}>{entry.reason} · {entry.description ?? ''} · {formatDate(entry.createdAt)}</Txt>
                  </View>
                  <Badge label={entry.delta > 0 ? `+${entry.delta}` : String(entry.delta)} tone={entry.delta >= 0 ? 'success' : 'neutral'} />
                </Row>
              </Card>
            ))
          ) : (
            <Card><Txt variant="body" color={colors.textMuted}>Aucun mouvement.</Txt></Card>
          )}
        </>
      ) : null}

      {tab === 'fournisseurs' ? (
        <>
          {(() => {
            const list = providers.data?.providers ?? [];
            const fashn = list.find((p) => p.kind === 'tryon' && p.provider === 'fashn');
            const fashnMax = list.find((p) => p.kind === 'tryon' && p.provider === 'fashn-max');
            const fashnKeyOk = Boolean(fashn?.hasSecret || fashnMax?.hasSecret);
            const fashnEnabledOk = Boolean(fashn?.ready && fashnMax?.ready);
            const lockOpened = routing.data ? !routing.data.spendLocked : false;
            const allReady = fashnKeyOk && fashnEnabledOk && lockOpened;
            const fashnCheck = providerChecks['tryon:fashn'];
            return (
              <>
                <SectionTitle>Fournisseur recommandé · N°1 (Le meilleur)</SectionTitle>
                <Card variant="accent" style={{ gap: SPACING.sm }}>
                  <Row style={{ justifyContent: 'space-between', flexWrap: 'wrap' }} gap={SPACING.xs}>
                    <Txt variant="title">FASHN Try-On Max (Le meilleur) + v1.6</Txt>
                    <Badge
                      label={allReady ? 'Max prêt à générer' : 'Configuration requise'}
                      tone={allReady ? 'success' : 'warning'}
                    />
                  </Row>
                  <Txt variant="caption" color={colors.textMuted}>
                    FASHN Try-On Max (`tryon-max`) est le modèle le plus avancé du marché : réalisme maximal sur tissus complexes, dentelle, logos, conservation fidèle du visage, et prise en charge complète (vêtements, chaussures, chapeaux, écharpes, sacs et bijoux).
                  </Txt>
                  <Txt variant="caption" color={colors.textMuted}>
                    Une seule clé FASHN active FASHN Try-On Max par défaut ET FASHN v1.6 Quality (1 crédit) pour les 3 essais gratuits.
                  </Txt>
                  <View style={{ gap: 6 }}>
                    <Txt variant="label">Profil qualité de FASHN Try-On Max</Txt>
                    <Row gap={SPACING.xs} style={{ flexWrap: 'wrap' }}>
                      {FASHN_MAX_PRESETS.map((preset) => (
                        <Chip
                          key={preset.id}
                          label={preset.label}
                          selected={maxPreset === preset.id}
                          onPress={() => setMaxPreset(preset.id)}
                        />
                      ))}
                    </Row>
                  </View>
                  <View style={{ gap: 4 }}>
                    <Txt variant="caption" color={fashnKeyOk ? colors.success : colors.warning}>
                      {fashnKeyOk ? '✓' : '○'} 1. Clé API FASHN enregistrée ({fashnMax?.secretFingerprint ?? fashn?.secretFingerprint ?? 'en attente de clé'})
                    </Txt>
                    <Txt variant="caption" color={fashnEnabledOk ? colors.success : colors.warning}>
                      {fashnEnabledOk ? '✓' : '○'} 2. FASHN Try-On Max (défaut) et FASHN v1.6 Quality activés
                    </Txt>
                    <Txt variant="caption" color={lockOpened ? colors.success : colors.warning}>
                      {lockOpened ? '✓' : '○'} 3. Verrou de dépense levé pour autoriser les appels réels
                    </Txt>
                  </View>
                  <Row gap={SPACING.sm} style={{ flexWrap: 'wrap', alignItems: 'center' }}>
                    <Input
                      placeholder="Coller la clé FASHN (ou définir FASHN_API_KEY sur Vercel)"
                      value={fashnQuickKey}
                      onChangeText={setFashnQuickKey}
                      secureTextEntry
                      autoCapitalize="none"
                      autoCorrect={false}
                      style={{ flex: 1, minWidth: 220 }}
                    />
                    <Button label="Installer FASHN Max (Le meilleur)" compact onPress={() => void activateFashnSuite()} />
                  </Row>
                  <Row gap={SPACING.sm} style={{ flexWrap: 'wrap' }}>
                    {fashnKeyOk ? (
                      <>
                        <Button
                          label="Appliquer ce profil sur Max"
                          variant="secondary"
                          compact
                          onPress={() => void applyFashnMaxPreset(maxPreset)}
                        />
                        <Button
                          label={checkingProvider === 'tryon:fashn-max' ? 'Vérification…' : 'Tester la clé FASHN (0 €)'}
                          variant="secondary"
                          compact
                          onPress={() => void checkProviderConnection('tryon', 'fashn-max')}
                        />
                      </>
                    ) : null}
                    <Button
                      label="Obtenir une clé sur app.fashn.ai"
                      variant="ghost"
                      compact
                      onPress={() => void Linking.openURL('https://app.fashn.ai/api')}
                    />
                  </Row>
                  {providerChecks['tryon:fashn-max'] ?? fashnCheck ? (
                    <Txt variant="caption" color={(providerChecks['tryon:fashn-max'] ?? fashnCheck)!.ok ? colors.success : colors.danger}>
                      {(providerChecks['tryon:fashn-max'] ?? fashnCheck)!.message}
                    </Txt>
                  ) : null}
                </Card>
              </>
            );
          })()}

          <SectionTitle>Appels aux fournisseurs d’essayage</SectionTitle>
          <Card variant="accent" style={{ gap: SPACING.sm }}>
            <Badge
              label={routing.data?.spendLocked ? 'Verrou de dépense actif' : 'Verrou de dépense levé'}
              tone={routing.data?.spendLocked ? 'success' : 'danger'}
            />
            <Txt variant="label">
              {routing.data?.spendLocked
                ? 'Aucun appel n’est envoyé aux fournisseurs'
                : 'Les fournisseurs activés peuvent être appelés'}
            </Txt>
            <Txt variant="caption" color={colors.textMuted}>
              Le verrou est actif par défaut. Le lever autorise les essayages à envoyer des photos aux fournisseurs activés et à générer des coûts. Un fournisseur sans clé ou retiré n’est jamais appelé.
            </Txt>
            <Button
              label={routing.data?.spendLocked ? 'Lever le verrou (autoriser les appels)' : 'Verrouiller les appels'}
              variant={routing.data?.spendLocked ? 'secondary' : 'danger'}
              onPress={() => void toggleSpendLock(!routing.data?.spendLocked)}
            />
          </Card>

          <SectionTitle>Plafond de dépense mensuel</SectionTitle>
          <Card style={{ gap: SPACING.sm }}>
            <Txt variant="label" color={spendCap.data && spendCap.data.remainingCents <= 0 ? colors.danger : colors.text}>
              {spendCap.data
                ? `Plafond : ${(spendCap.data.capCents / 100).toFixed(2)} ${spendCap.data.currency} · engagé : ${(spendCap.data.totalCents / 100).toFixed(3)} · restant : ${(spendCap.data.remainingCents / 100).toFixed(3)}`
                : 'Plafond non chargé.'}
            </Txt>
            <Txt variant="caption" color={colors.textMuted}>
              {spendCap.data
                ? `Vérifié : ${(spendCap.data.verifiedCents / 100).toFixed(3)} · non vérifié : ${(spendCap.data.uncertainCents / 100).toFixed(3)} · en cours : ${(spendCap.data.inProgressCents / 100).toFixed(3)} ${spendCap.data.currency}.`
                : ''}
            </Txt>
            <Txt variant="caption" color={colors.textMuted}>
              Le plafond est global, toutes offres confondues, et ne peut pas être désactivé. Tout lancement qui le dépasserait est refusé sans appel au fournisseur ; le plafond est revérifié avant chaque appel.
            </Txt>
            <Row gap={SPACING.sm}>
              <Input
                placeholder="Nouveau plafond (USD)"
                value={capInput}
                onChangeText={setCapInput}
                keyboardType="decimal-pad"
                style={{ flex: 1 }}
              />
              <Button label="Enregistrer" compact onPress={() => void saveSpendCap()} />
            </Row>
          </Card>

          <SectionTitle>Fournisseurs IA</SectionTitle>
          {providers.isLoading ? (
            <Loading />
          ) : (
            providers.data?.providers.map((p) => {
              const retired = p.status === 'retired';
              const keyId = `${p.kind}:${p.provider}`;
              const checkState = providerChecks[keyId];
              return (
                <Card key={keyId} style={{ gap: 6 }}>
                  <Row style={{ justifyContent: 'space-between', flexWrap: 'wrap' }} gap={SPACING.xs}>
                    <Txt variant="title">{p.label}</Txt>
                    <Row gap={SPACING.xs} style={{ flexWrap: 'wrap' }}>
                      {!retired && !p.localOnly && !p.isDefault ? (
                        <Chip
                          label="Définir par défaut"
                          selected={false}
                          onPress={() =>
                            void run(
                              () => apiRequest(`/admin/providers/${p.kind}/${p.provider}`, { method: 'PUT', body: { isDefault: true, isEnabled: true } }),
                              ['providers', 'metrics', 'tryon-routing'],
                              `${p.label} défini par défaut.`
                            )
                          }
                        />
                      ) : null}
                      <Chip
                        label={retired ? 'Retiré' : p.isEnabled ? 'Activé' : 'Désactivé'}
                        selected={p.isEnabled}
                        onPress={
                          retired
                            ? undefined
                            : () =>
                                void run(
                                  () => apiRequest(`/admin/providers/${p.kind}/${p.provider}`, { method: 'PUT', body: { isEnabled: !p.isEnabled } }),
                                  ['providers', 'metrics', 'tryon-routing'],
                                  'Fournisseur mis à jour.'
                                )
                        }
                      />
                    </Row>
                  </Row>
                  <Txt variant="caption" color={p.ready ? colors.success : retired ? colors.danger : colors.warning}>
                    {retired
                      ? 'Fournisseur retiré : ne peut plus être activé'
                      : p.localOnly
                        ? p.ready
                          ? 'Outil de test local : opérationnel, sans appel externe ni coût'
                          : 'Outil de test local : indisponible (autorisation du serveur requise, jamais en production)'
                        : p.ready
                          ? 'Opérationnel'
                          : !p.hasSecret
                            ? 'Aucune clé enregistrée : non opérationnel'
                            : p.isEnabled
                              ? 'Activé mais inopérationnel : modèle ou configuration à corriger'
                              : 'Clé enregistrée mais fournisseur désactivé'}
                    {p.isDefault ? ' · par défaut' : ''}
                  </Txt>
                  {p.retiredReason ? <Txt variant="caption" color={colors.danger}>{p.retiredReason}</Txt> : null}
                  <Txt variant="caption" color={colors.textMuted}>
                    {p.kind} · modèle : {p.model ?? '—'} · coût : {(p.costPerGenerationCents / 100).toFixed(4)} {p.currency} par appel
                    {p.costOverrideCents !== null ? ' (forcé par l’administrateur)' : ''} · entraînement sur les données : {p.trainsOnData ? 'oui' : 'non'}
                  </Txt>
                  {p.kind === 'tryon' ? <Txt variant="caption" color={colors.textMuted}>Calcul du coût : {p.costBasis}</Txt> : null}
                  {p.modelWarning ? <Txt variant="caption" color={colors.danger}>{p.modelWarning}</Txt> : null}
                  {p.secretFingerprint ? <Txt variant="caption" color={colors.textMuted}>Clé chargée : {p.secretFingerprint} (empreinte non réversible)</Txt> : null}
                  {p.dataRetention ? <Txt variant="caption" color={colors.textMuted}>Conservation : {p.dataRetention}</Txt> : null}
                  {p.notes ? <Txt variant="caption" color={colors.textMuted}>{p.notes}</Txt> : null}
                  {p.kind === 'tryon' && p.provider === 'fashn-max' ? (
                    <Row gap={SPACING.xs} style={{ flexWrap: 'wrap', marginTop: 4 }}>
                      {FASHN_MAX_PRESETS.map((preset) => {
                        const activePreset =
                          p.config?.generationMode === preset.generationMode && p.config?.resolution === preset.resolution;
                        return (
                          <Chip
                            key={preset.id}
                            label={preset.label}
                            selected={activePreset}
                            onPress={() => void applyFashnMaxPreset(preset.id)}
                          />
                        );
                      })}
                    </Row>
                  ) : null}
                  {!retired && !p.localOnly ? (
                    <View style={{ gap: SPACING.xs, marginTop: 4 }}>
                      <Row gap={SPACING.xs} style={{ flexWrap: 'wrap', alignItems: 'center' }}>
                        <Input
                          placeholder={p.hasSecret ? 'Remplacer la clé API…' : 'Clé API / Secret…'}
                          value={providerSecrets[keyId] ?? ''}
                          onChangeText={(v) => setProviderSecrets((prev) => ({ ...prev, [keyId]: v }))}
                          secureTextEntry
                          autoCapitalize="none"
                          autoCorrect={false}
                          style={{ flex: 1, minWidth: 180 }}
                        />
                        <Button label="Enregistrer la clé" compact onPress={() => void saveProviderSecret(p.kind, p.provider)} />
                      </Row>
                      {p.hasSecret ? (
                        <Row gap={SPACING.xs} style={{ flexWrap: 'wrap' }}>
                          <Button
                            label={checkingProvider === keyId ? 'Vérification…' : 'Tester (0 €)'}
                            variant="secondary"
                            compact
                            onPress={() => void checkProviderConnection(p.kind, p.provider)}
                          />
                          <Button
                            label="Retirer la clé"
                            variant="ghost"
                            compact
                            onPress={() => void clearProviderSecret(p.kind, p.provider, p.label)}
                          />
                        </Row>
                      ) : null}
                      {checkState ? (
                        <Txt variant="caption" color={checkState.ok ? colors.success : colors.danger}>
                          {checkState.message}
                        </Txt>
                      ) : null}
                    </View>
                  ) : null}
                </Card>
              );
            })
          )}
          <Txt variant="caption" color={colors.textMuted}>
            Les clés saisies ici sont chiffrées côté serveur (AES-256-GCM) et ne sont jamais renvoyées à l’application mobile. Vous pouvez aussi les définir via les variables d’environnement Vercel.
          </Txt>

          <SectionTitle>Routage des essayages</SectionTitle>
          <Card style={{ gap: SPACING.sm }}>
            <Txt variant="caption" color={colors.textMuted}>
              Fournisseur utilisé pour les tenues de plusieurs pièces, en un seul appel. Sans choix, le fournisseur par défaut enchaîne un appel par vêtement.
            </Txt>
            <Row gap={SPACING.sm} style={{ flexWrap: 'wrap' }}>
              <Chip label="Aucun" selected={!routing.data?.routing.multiGarment} onPress={() => saveRouting(null, routing.data?.routing.fallbacks ?? [])} />
              {routing.data?.providers
                .filter((p) => p.status === 'active' && p.multiGarment && !p.localOnly)
                .map((p) => (
                  <Chip
                    key={p.provider}
                    label={p.label}
                    selected={routing.data?.routing.multiGarment === p.provider}
                    onPress={() => saveRouting(p.provider, routing.data?.routing.fallbacks ?? [])}
                  />
                ))}
            </Row>
            <Txt variant="caption" color={colors.textMuted}>
              Ordre de repli si le fournisseur choisi est en panne. Un repli n’est utilisé que s’il fonctionne de la même façon que le fournisseur principal.
            </Txt>
            <Row gap={SPACING.sm} style={{ flexWrap: 'wrap' }}>
              {routing.data?.providers
                .filter((p) => p.status === 'active' && !p.localOnly)
                .map((p) => {
                  const order = routing.data?.routing.fallbacks.indexOf(p.provider) ?? -1;
                  return <Chip key={p.provider} label={order >= 0 ? `${order + 1}. ${p.label}` : p.label} selected={order >= 0} onPress={() => toggleFallback(p.provider)} />;
                })}
            </Row>
          </Card>

          <SectionTitle>Sources shopping</SectionTitle>
          {sources.data?.sources.map((source) => (
            <Card key={source.id} style={{ gap: 6 }}>
              <Row style={{ justifyContent: 'space-between' }}>
                <Txt variant="title">{source.name}</Txt>
                <Chip label={source.isEnabled ? 'Activée' : 'Désactivée'} selected={source.isEnabled} onPress={() => void run(() => apiRequest(`/admin/sources/${source.id}`, { method: 'PUT', body: { isEnabled: !source.isEnabled } }), ['sources'], 'Source mise à jour.')} />
              </Row>
              <Txt variant="caption" color={source.status === 'connected' ? colors.success : source.status === 'error' ? colors.danger : colors.textMuted}>
                {source.kind} · {source.status} · identifiants : {source.hasSecret ? 'enregistrés' : 'absents'} · dernière synchro : {formatDate(source.lastSyncedAt)}
              </Txt>
              {source.lastError ? <Txt variant="caption" color={colors.danger}>{source.lastError}</Txt> : null}
            </Card>
          ))}

          <SectionTitle>Fonctionnalités</SectionTitle>
          {settings.data?.flags.map((flag) => (
            <Card key={flag.key}>
              <Row style={{ justifyContent: 'space-between' }} gap={SPACING.sm}>
                <View style={{ flex: 1, gap: 2 }}>
                  <Txt variant="label">{flag.key}</Txt>
                  <Txt variant="caption" color={colors.textMuted}>{flag.description}</Txt>
                </View>
                <Chip label={flag.enabled ? 'Active' : 'Inactive'} selected={flag.enabled} onPress={() => void run(() => apiRequest(`/admin/flags/${flag.key}`, { method: 'PUT', body: { enabled: !flag.enabled } }), ['settings', 'metrics'], 'Fonctionnalité mise à jour.')} />
              </Row>
            </Card>
          ))}

          <SectionTitle>Réglages</SectionTitle>
          <Card style={{ gap: 6 }}>
            {settings.data?.settings.map((setting) => (
              <Row key={setting.key} style={{ justifyContent: 'space-between' }}>
                <Txt variant="caption" color={colors.textMuted}>{setting.key}</Txt>
                <Txt variant="label">{String(setting.value)}</Txt>
              </Row>
            ))}
          </Card>
        </>
      ) : null}

      {tab === 'offres' ? (
        plans.isLoading ? (
          <Loading />
        ) : (
          plans.data?.plans.map((plan) => (
            <Card key={plan.id} style={{ gap: 8 }}>
              <Row style={{ justifyContent: 'space-between' }}>
                <Txt variant="title">{plan.name}</Txt>
                <Txt variant="label">{formatPrice(plan.priceCents, plan.currency)}{plan.interval ? ` / ${plan.interval}` : ''}</Txt>
              </Row>
              <Txt variant="caption" color={colors.textMuted}>
                {plan.kind} · {plan.credits} crédit(s) · {plan.monthlyGenerations ?? 0} génération(s)/mois
              </Txt>
              <Row gap={SPACING.sm}>
                <Chip
                  label={plan.isActive ? 'Active' : 'Désactivée'}
                  selected={plan.isActive}
                  onPress={() => void run(() => apiRequest(`/admin/plans/${plan.id}`, { method: 'PATCH', body: { isActive: !plan.isActive } }), ['plans'], 'Offre mise à jour.')}
                />
                <Chip
                  label={plan.isHypothesis ? 'Hypothèse' : 'Tarif validé'}
                  selected={!plan.isHypothesis}
                  onPress={() => void run(() => apiRequest(`/admin/plans/${plan.id}`, { method: 'PATCH', body: { isHypothesis: !plan.isHypothesis } }), ['plans'], 'Offre mise à jour.')}
                />
              </Row>
            </Card>
          ))
        )
      ) : null}

      {tab === 'activite' ? (
        <>
          <SectionTitle>Essayages récents</SectionTitle>
          {jobs.data?.jobs.length ? (
            jobs.data.jobs.map((job) => (
              <Card key={job.id} style={{ gap: 4 }}>
                <Badge label={job.status} tone={job.status === 'failed' ? 'danger' : job.status === 'succeeded' ? 'success' : 'neutral'} />
                <Txt variant="caption" color={colors.textMuted}>
                  {job.provider ?? '—'}{job.model ? ` (${job.model})` : ''} · {job.generations} génération(s) · {job.creditsCharged} crédit(s) · {formatDate(job.createdAt)}
                </Txt>
                <Txt variant="caption" color={colors.textMuted}>
                  Coût vérifié : {((job.actualCostCents ?? 0) / 100).toFixed(4)} USD
                  {job.uncertainCostCents ? ` · non vérifié : ${(job.uncertainCostCents / 100).toFixed(4)} USD` : ''} · estimé : {(job.estimatedCostCents / 100).toFixed(4)} USD
                </Txt>
                {job.errorCode ? <Txt variant="caption" color={colors.danger}>{job.errorCode}</Txt> : null}
              </Card>
            ))
          ) : (
            <EmptyState title="Aucun essayage" message="Les générations apparaîtront ici." icon={<Activity size={24} color={colors.accent} />} />
          )}

          <SectionTitle>Appels IA</SectionTitle>
          {aiUsage.data?.usage.length ? (
            aiUsage.data.usage.map((row) => (
              <Card key={row.id} style={{ gap: 4 }}>
                <Txt variant="label">{row.kind} · {row.provider} {row.model ?? ''}</Txt>
                <Txt variant="caption" color={row.status === 'failed' ? colors.danger : colors.textMuted}>
                  {row.status} · {((row.costCents ?? 0) / 100).toFixed(3)} {row.currency} · {formatDate(row.createdAt)}
                  {row.errorCode ? ` · ${row.errorCode}` : ''}
                </Txt>
              </Card>
            ))
          ) : (
            <Card><Txt variant="body" color={colors.textMuted}>Aucun appel IA.</Txt></Card>
          )}

          <SectionTitle>Paiements</SectionTitle>
          {payments.data?.payments.length ? (
            payments.data.payments.map((payment) => (
              <Card key={payment.id} style={{ gap: 6 }}>
                <Row style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
                  <View style={{ flex: 1, minWidth: 160, gap: 2 }}>
                    <Row gap={6} style={{ flexWrap: 'wrap' }}>
                      <Txt variant="label">{payment.planId ?? '—'} · {payment.provider}</Txt>
                      {payment.livemode === false ? <Badge label="Test" tone="neutral" /> : null}
                    </Row>
                    {payment.userEmail ? <Txt variant="caption" color={colors.textMuted}>{payment.userEmail}</Txt> : null}
                  </View>
                  <Badge
                    label={`${formatPrice(payment.amountCents, payment.currency)} · ${payment.status}`}
                    tone={payment.status === 'succeeded' ? 'success' : payment.status === 'failed' ? 'danger' : payment.status === 'refunded' ? 'warning' : 'neutral'}
                  />
                </Row>
                <Txt variant="caption" color={colors.textMuted}>
                  {formatDate(payment.createdAt)}
                  {payment.stripeFeeCents != null ? ` · frais Stripe ${formatPrice(payment.stripeFeeCents, payment.currency)}` : ''}
                  {payment.vatCents != null ? ` · TVA ${formatPrice(payment.vatCents, payment.currency)}` : ''}
                  {payment.netCents != null ? ` · net ${formatPrice(payment.netCents, payment.currency)}` : ''}
                </Txt>
                {payment.failureMessage ? <Txt variant="caption" color={colors.danger}>{payment.failureMessage}</Txt> : null}
                {payment.provider === 'stripe' && payment.status === 'succeeded' && payment.paymentIntentId ? (
                  <Row style={{ justifyContent: 'flex-end' }}>
                    <Button label="Rembourser" variant="outline" compact onPress={() => void refundPayment(payment)} />
                  </Row>
                ) : null}
              </Card>
            ))
          ) : (
            <Card><Txt variant="body" color={colors.textMuted}>Aucun paiement.</Txt></Card>
          )}

          <SectionTitle>Versements bancaires (Stripe)</SectionTitle>
          {payoutsQuery.data?.payouts.length ? (
            payoutsQuery.data.payouts.map((po) => (
              <Card key={po.id} style={{ gap: 4 }}>
                <Row style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
                  <Txt variant="label">{po.externalId} · {po.method ?? 'standard'}</Txt>
                  <Badge
                    label={`${formatPrice(po.amountCents, po.currency)} · ${po.status}`}
                    tone={po.status === 'paid' ? 'success' : po.status === 'failed' ? 'danger' : 'accent'}
                  />
                </Row>
                <Txt variant="caption" color={colors.textMuted}>
                  Prévu le {formatDate(po.arrivalDate)} {po.livemode ? '· Production' : '· Mode Test'}
                </Txt>
                {po.failureMessage ? <Txt variant="caption" color={colors.danger}>{po.failureMessage}</Txt> : null}
              </Card>
            ))
          ) : (
            <Card><Txt variant="body" color={colors.textMuted}>Aucun versement bancaire Stripe enregistré.</Txt></Card>
          )}

          <SectionTitle>Journal d’audit</SectionTitle>
          {audit.data?.audit.length ? (
            audit.data.audit.map((row) => (
              <Card key={row.id} style={{ gap: 2 }}>
                <Txt variant="label">{row.action}</Txt>
                <Txt variant="caption" color={colors.textMuted}>{row.targetType ?? '—'} {row.targetId ?? ''} · {formatDate(row.createdAt)}</Txt>
              </Card>
            ))
          ) : (
            <Card><Txt variant="body" color={colors.textMuted}>Aucune entrée.</Txt></Card>
          )}
        </>
      ) : null}
    </Screen>
  );
}
