import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { ScrollView, View } from 'react-native';
import { apiRequest, errorMessage } from '@/api/client';
import { formatDate, formatPrice, useApiQuery } from '@/api/hooks';
import type { Plan } from '@/api/types';
import { useToast } from '@/components/toast';
import { Banner, Button, Card, Chip, EmptyState, Input, Loading, Row, Screen, SectionTitle, Txt } from '@/components/ui';
import { useAuth } from '@/store/auth';
import { useTheme } from '@/theme/ThemeProvider';
import { SPACING } from '@/theme/tokens';
import { confirmDialog } from '@/utils/dialog';
import { makeUuid } from '@/utils/uuid';

type Tab = 'synthese' | 'utilisateurs' | 'fournisseurs' | 'offres' | 'activite';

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
  /** Fournisseur purement local (outil de test) : aucun appel réseau, aucun coût, aucune clé. */
  localOnly: boolean;
  hasSecret: boolean;
  /** Empreinte non réversible de la clé chargée : aucun caractère de la clé n'est renvoyé. */
  secretFingerprint: string | null;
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

/** Plafond de dépense mensuel des essayages : global, toutes offres confondues, jamais désactivable. */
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
  provider: string;
  planId: string | null;
  amountCents: number;
  currency: string;
  status: string;
  createdAt: string;
}

interface CreditEntry {
  id: string;
  email: string | null;
  delta: number;
  reason: string;
  description: string | null;
  createdAt: string;
}

function Stat({ label, value }: { label: string; value: string | number }) {
  const { colors } = useTheme();
  return (
    <View style={{ flex: 1, minWidth: 130, gap: 2 }}>
      <Txt variant="caption" color={colors.textMuted}>{label}</Txt>
      <Txt variant="h2">{value}</Txt>
    </View>
  );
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

  const isAdmin = user?.role === 'admin';
  const metrics = useApiQuery<Metrics>(['admin', 'metrics'], '/admin/metrics', { enabled: isAdmin });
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

  if (!isAdmin) {
    return (
      <Screen>
        <EmptyState title="Accès réservé" message="Ce compte n’a pas les droits d’administration." />
      </Screen>
    );
  }

  return (
    <Screen>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: SPACING.sm }}>
        {(['synthese', 'utilisateurs', 'fournisseurs', 'offres', 'activite'] as const).map((t) => (
          <Chip key={t} label={{ synthese: 'Synthèse', utilisateurs: 'Utilisateurs', fournisseurs: 'Fournisseurs', offres: 'Offres', activite: 'Activité' }[t]} selected={tab === t} onPress={() => setTab(t)} />
        ))}
      </ScrollView>

      {tab === 'synthese' ? (
        metrics.isLoading ? (
          <Loading />
        ) : metrics.error || !metrics.data ? (
          <Banner tone="error" title="Indicateurs indisponibles" message={metrics.error ? errorMessage(metrics.error) : ''} />
        ) : (
          <>
            <Card style={{ flexDirection: 'row', flexWrap: 'wrap', gap: SPACING.md }}>
              <Stat label="Comptes" value={metrics.data.users.total} />
              <Stat label="Nouveaux (30 j)" value={metrics.data.users.new30d} />
              <Stat label="Premium" value={metrics.data.users.premium} />
              <Stat label="Suspendus" value={metrics.data.users.suspended} />
              <Stat label="Vêtements" value={metrics.data.content.garments} />
              <Stat label="Tenues" value={metrics.data.content.outfits} />
              <Stat label="Générations" value={metrics.data.tryon.generations} />
              <Stat label="Coût vérifié" value={`${(metrics.data.tryon.cost.actualCents / 100).toFixed(3)} ${metrics.data.tryon.cost.currency}`} />
              <Stat label="Coût non vérifié" value={`${(metrics.data.tryon.cost.uncertainCents / 100).toFixed(3)} ${metrics.data.tryon.cost.currency}`} />
              <Stat label="Erreurs (24 h)" value={metrics.data.errors.last24h} />
            </Card>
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
            <Card style={{ flexDirection: 'row', flexWrap: 'wrap', gap: SPACING.md }}>
              <Stat label="Accordés" value={metrics.data.credits.granted} />
              <Stat label="Consommés" value={metrics.data.credits.consumed} />
              <Stat label="En circulation" value={metrics.data.credits.outstanding} />
            </Card>

            <SectionTitle>Dernières erreurs</SectionTitle>
            {errors.data?.errors.length ? (
              errors.data.errors.map((row) => (
                <Card key={row.id} style={{ gap: 2 }}>
                  <Txt variant="label" color={row.level === 'error' ? colors.danger : colors.warning}>{row.code ?? row.level}</Txt>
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

      {tab === 'utilisateurs' ? (
        <>
          <Input placeholder="Rechercher un e-mail ou un nom" value={search} onChangeText={setSearch} autoCapitalize="none" />
          {users.isLoading ? (
            <Loading />
          ) : users.data?.users.length ? (
            users.data.users.map((u) => (
              <Card key={u.id} style={{ gap: SPACING.sm }}>
                <View>
                  <Txt variant="title">{u.displayName}</Txt>
                  <Txt variant="caption" color={colors.textMuted}>{u.email} · {u.role} · inscrit le {formatDate(u.createdAt)}</Txt>
                  <Txt variant="caption" color={colors.textMuted}>
                    {u.plan} · {u.status} · {u.credits} crédit(s) · dernière connexion : {formatDate(u.lastLoginAt)}
                  </Txt>
                </View>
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
            <EmptyState title="Aucun compte" message="Aucun résultat pour cette recherche." />
          )}

          <SectionTitle>Derniers mouvements de crédits</SectionTitle>
          {credits.data?.entries.length ? (
            credits.data.entries.map((entry) => (
              <Card key={entry.id}>
                <Row style={{ justifyContent: 'space-between' }}>
                  <View style={{ flex: 1 }}>
                    <Txt variant="label">{entry.email ?? 'compte supprimé'}</Txt>
                    <Txt variant="caption" color={colors.textMuted}>{entry.reason} · {entry.description ?? ''} · {formatDate(entry.createdAt)}</Txt>
                  </View>
                  <Txt variant="title" color={entry.delta >= 0 ? colors.success : colors.text}>{entry.delta > 0 ? `+${entry.delta}` : entry.delta}</Txt>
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
          <SectionTitle>Appels aux fournisseurs d’essayage</SectionTitle>
          <Card style={{ gap: SPACING.sm }}>
            <Txt variant="label" color={routing.data?.spendLocked ? colors.success : colors.danger}>
              {routing.data?.spendLocked
                ? 'Verrou de dépense actif : aucun appel n’est envoyé aux fournisseurs'
                : 'Verrou de dépense levé : les fournisseurs activés peuvent être appelés'}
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
              return (
                <Card key={`${p.kind}:${p.provider}`} style={{ gap: 6 }}>
                  <Row style={{ justifyContent: 'space-between' }}>
                    <Txt variant="title">{p.label}</Txt>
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
                </Card>
              );
            })
          )}
          <Txt variant="caption" color={colors.textMuted}>
            Les clés API se configurent côté serveur (variables d’environnement ou base). Elles ne sont jamais exposées à l’application mobile.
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
                <View style={{ flex: 1 }}>
                  <Txt variant="label">{flag.key}</Txt>
                  <Txt variant="caption" color={colors.textMuted}>{flag.description}</Txt>
                </View>
                <Chip label={flag.enabled ? 'Active' : 'Inactive'} selected={flag.enabled} onPress={() => void run(() => apiRequest(`/admin/flags/${flag.key}`, { method: 'PUT', body: { enabled: !flag.enabled } }), ['settings', 'metrics'], 'Fonctionnalité mise à jour.')} />
              </Row>
            </Card>
          ))}

          <SectionTitle>Réglages</SectionTitle>
          <Card style={{ gap: 4 }}>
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
            <Card key={plan.id} style={{ gap: 6 }}>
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
              <Card key={job.id}>
                <Row style={{ justifyContent: 'space-between' }}>
                  <View style={{ flex: 1 }}>
                    <Txt variant="label" color={job.status === 'failed' ? colors.danger : job.status === 'succeeded' ? colors.success : colors.text}>{job.status}</Txt>
                    <Txt variant="caption" color={colors.textMuted}>
                      {job.provider ?? '—'}{job.model ? ` (${job.model})` : ''} · {job.generations} génération(s) · {job.creditsCharged} crédit(s) · {formatDate(job.createdAt)}
                    </Txt>
                    <Txt variant="caption" color={colors.textMuted}>
                      Coût vérifié : {((job.actualCostCents ?? 0) / 100).toFixed(4)} USD
                      {job.uncertainCostCents ? ` · non vérifié : ${(job.uncertainCostCents / 100).toFixed(4)} USD` : ''} · estimé : {(job.estimatedCostCents / 100).toFixed(4)} USD
                    </Txt>
                    {job.errorCode ? <Txt variant="caption" color={colors.danger}>{job.errorCode}</Txt> : null}
                  </View>
                </Row>
              </Card>
            ))
          ) : (
            <Card><Txt variant="body" color={colors.textMuted}>Aucun essayage.</Txt></Card>
          )}

          <SectionTitle>Appels IA</SectionTitle>
          {aiUsage.data?.usage.length ? (
            aiUsage.data.usage.map((row) => (
              <Card key={row.id}>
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
              <Card key={payment.id}>
                <Row style={{ justifyContent: 'space-between' }}>
                  <Txt variant="label">{payment.planId ?? '—'} · {payment.provider}</Txt>
                  <Txt variant="label" color={payment.status === 'succeeded' ? colors.success : payment.status === 'failed' ? colors.danger : colors.textMuted}>
                    {formatPrice(payment.amountCents, payment.currency)} · {payment.status}
                  </Txt>
                </Row>
                <Txt variant="caption" color={colors.textMuted}>{formatDate(payment.createdAt)}</Txt>
              </Card>
            ))
          ) : (
            <Card><Txt variant="body" color={colors.textMuted}>Aucun paiement.</Txt></Card>
          )}

          <SectionTitle>Journal d’audit</SectionTitle>
          {audit.data?.audit.length ? (
            audit.data.audit.map((row) => (
              <Card key={row.id}>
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
