/**
 * Campagne de qualité des essayages : exécute les cas du jeu d'essai fixe (tools/quality/fixtures) sur un
 * fournisseur choisi, enregistre les images générées, les durées et les coûts réels.
 *
 * Aucun appel n'est envoyé sans autorisation explicite :
 *  - le verrou de dépense de l'API doit avoir été levé par un administrateur ;
 *  - le drapeau `--i-authorize-spend` est obligatoire ;
 *  - le coût prévu doit être inférieur au plafond `--max-cost-usd` ;
 *  - le coût prévu doit rester sous le plafond de dépense mensuel de l'API (l'outil s'arrête dès qu'il est atteint).
 *
 * Exemple :
 *   npx tsx tools/quality/run-quality.ts --provider fashn --email qualite@exemple.fr --password '…' \
 *     --i-authorize-spend --max-cost-usd 2.50 --set-seed
 */
import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { slotForCategory } from '../../apps/api/src/modules/wardrobe/catalog';

const here = dirname(fileURLToPath(import.meta.url));
const fixturesDir = join(here, 'fixtures');

interface GarmentFixture {
  id: string;
  file: string;
  name: string;
  category: string;
  color?: string;
}
interface PersonFixture {
  id: string;
  file: string;
  description: string;
}
interface CaseFixture {
  id: string;
  person: string;
  garments: string[];
  verifie: string;
}
interface Manifest {
  version: number;
  seed: number;
  persons: PersonFixture[];
  garments: GarmentFixture[];
  cases: CaseFixture[];
}

interface Step {
  provider: string;
  model: string;
  status: 'succeeded' | 'failed';
  durationMs: number;
  costCents: number;
  costCertain?: boolean;
  attempt?: number;
  error?: string;
}
interface Job {
  id: string;
  status: 'queued' | 'processing' | 'succeeded' | 'failed';
  provider: string | null;
  model: string | null;
  generations: number;
  resultUrl: string | null;
  errorCode: string | null;
  errorMessage: string | null;
  steps: Step[];
}
interface RoutingProvider {
  provider: string;
  label: string;
  status: 'active' | 'retired';
  retiredReason?: string | null;
  ready: boolean;
  localOnly: boolean;
  multiGarment: boolean;
  supportedSlots: string[];
  supportsSeed: boolean;
  model: string | null;
  costPerGenerationCents: number;
  costBasis: string;
  currency: string;
}
interface ProviderSummary extends RoutingProvider {
  kind: string;
  config: Record<string, unknown>;
  storedConfig: Record<string, unknown>;
}

class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string
  ) {
    super(message);
  }
}

class Api {
  token = '';
  constructor(readonly base: string) {}

  async request<T>(path: string, init: RequestInit = {}): Promise<T> {
    const headers: Record<string, string> = { ...(init.headers as Record<string, string> | undefined) };
    if (this.token) headers.authorization = `Bearer ${this.token}`;
    if (typeof init.body === 'string') headers['content-type'] = 'application/json';
    const res = await fetch(`${this.base}${path}`, { ...init, headers });
    const text = await res.text();
    let body: unknown = null;
    try {
      body = text ? JSON.parse(text) : null;
    } catch {
      body = null;
    }
    if (!res.ok) {
      const err = (body as { error?: { code?: string; message?: string } } | null)?.error;
      throw new ApiError(res.status, err?.code ?? `HTTP_${res.status}`, err?.message ?? text.slice(0, 300));
    }
    return body as T;
  }

  async upload(kind: 'person' | 'garment', file: string): Promise<string> {
    const form = new FormData();
    form.append('kind', kind);
    form.append('file', new Blob([new Uint8Array(readFileSync(file))], { type: 'image/jpeg' }), file.split('/').pop()!);
    const res = await this.request<{ file: { id: string } }>('/files', { method: 'POST', body: form });
    return res.file.id;
  }
}

interface Args {
  provider: string;
  email: string;
  password: string;
  api: string;
  maxCostUsd: number;
  cases: string[] | null;
  keep: boolean;
  setSeed: boolean;
  out: string;
}

function parseArgs(argv: string[]): Args {
  const values = new Map<string, string>();
  const flags = new Set<string>();
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (!arg.startsWith('--')) throw new Error(`Argument inattendu : ${arg}`);
    const next = argv[i + 1];
    if (next === undefined || next.startsWith('--')) flags.add(arg);
    else {
      values.set(arg, next);
      i += 1;
    }
  }
  const required = (name: string): string => {
    const v = values.get(name);
    if (!v) throw new Error(`Argument obligatoire : ${name}`);
    return v;
  };
  const maxCostUsd = Number(values.get('--max-cost-usd') ?? '0');
  if (!Number.isFinite(maxCostUsd) || maxCostUsd <= 0) throw new Error('Indiquez un plafond de coût valide : --max-cost-usd 2.50');
  return {
    provider: required('--provider'),
    email: required('--email'),
    password: required('--password'),
    api: (values.get('--api') ?? 'http://localhost:4000/api/v1').replace(/\/$/, ''),
    maxCostUsd,
    cases: values.get('--cases') ? values.get('--cases')!.split(',').map((c) => c.trim()) : null,
    keep: flags.has('--keep'),
    setSeed: flags.has('--set-seed'),
    out: values.get('--out') ?? join(here, 'out'),
  };
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
const usd = (cents: number): string => `${(cents / 100).toFixed(4)} USD`;

function fail(message: string): never {
  console.error(`Arrêt : ${message}`);
  process.exit(1);
}

async function main(): Promise<void> {
  // Vérifié avant toute lecture des autres arguments : sans autorisation explicite, rien n'est lu ni envoyé.
  if (!process.argv.includes('--i-authorize-spend')) {
    fail('aucun appel n’est envoyé sans le drapeau --i-authorize-spend (la campagne consomme des crédits chez le fournisseur).');
  }
  const args = parseArgs(process.argv.slice(2));
  const manifest = JSON.parse(readFileSync(join(fixturesDir, 'manifest.json'), 'utf8')) as Manifest;
  const api = new Api(args.api);

  const login = await api.request<{ token: string }>('/auth/login', {
    method: 'POST',
    body: JSON.stringify({ email: args.email, password: args.password }),
  });
  api.token = login.token;
  const me = await api.request<{ user: { id: string; role: string; email: string } }>('/auth/me');
  if (me.user.role !== 'admin') fail('le compte utilisé doit être administrateur (rôle admin) pour imposer un fournisseur et lire les coûts.');

  const routing = await api.request<{ spendLocked: boolean; providers: RoutingProvider[] }>('/admin/tryon/routing');
  if (routing.spendLocked) {
    fail('le verrou de dépense est actif. Levez-le depuis l’administration (Appels aux fournisseurs d’essayage), puis relancez.');
  }
  const provider = routing.providers.find((p) => p.provider === args.provider);
  if (!provider) fail(`fournisseur inconnu : ${args.provider}. Disponibles : ${routing.providers.map((p) => p.provider).join(', ')}.`);
  if (provider.localOnly) fail(`le fournisseur ${args.provider} est un outil de test local : il ne fait l'objet d'aucune campagne de qualité.`);
  if (provider.status !== 'active') fail(provider.retiredReason ?? `le fournisseur ${args.provider} est retiré.`);
  if (!provider.ready) fail(`le fournisseur ${args.provider} n’est pas opérationnel (désactivé, clé absente ou modèle non autorisé).`);

  const summaries = await api.request<{ providers: ProviderSummary[] }>('/admin/providers');
  const summary = summaries.providers.find((p) => p.kind === 'tryon' && p.provider === args.provider)!;
  let seedChanged = false;
  if (provider.supportsSeed && summary.config.seed !== manifest.seed) {
    if (!args.setSeed) {
      fail(`la graine du fournisseur vaut ${String(summary.config.seed ?? 'aucune')} au lieu de ${manifest.seed}. Relancez avec --set-seed pour la fixer pendant la campagne.`);
    }
    await api.request(`/admin/providers/tryon/${args.provider}`, {
      method: 'PUT',
      body: JSON.stringify({ config: { ...summary.storedConfig, seed: manifest.seed } }),
    });
    seedChanged = true;
  }
  if (!provider.supportsSeed) {
    console.warn(`Attention : ${args.provider} n’accepte pas de graine. Les générations ne seront pas reproductibles à l’identique.`);
  }

  // ---- plan et coût prévu
  const unknown = (args.cases ?? []).filter((id) => !manifest.cases.some((c) => c.id === id));
  if (unknown.length) fail(`cas inconnus : ${unknown.join(', ')}. Cas disponibles : ${manifest.cases.map((c) => c.id).join(', ')}.`);
  const selected = manifest.cases.filter((c) => !args.cases || args.cases.includes(c.id));
  // Le coût prévu est celui calculé par l'API pour le nombre exact de pièces (le prix d'un appel dépend
  // du nombre d'images envoyées chez un fournisseur multi-vêtements).
  const estimates = new Map<number, { calls: number; costCents: number }>();
  for (const count of new Set(selected.map((c) => c.garments.length))) {
    const estimate = await api.request<{ calls: number; costCents: number }>(`/admin/tryon/estimate?provider=${encodeURIComponent(args.provider)}&garments=${count}`);
    estimates.set(count, estimate);
  }
  const plan = selected.map((c) => {
    const garments = c.garments.map((id) => {
      const g = manifest.garments.find((x) => x.id === id);
      if (!g) throw new Error(`Vêtement inconnu dans le manifeste : ${id}`);
      return g;
    });
    const unsupported = garments.map((g) => slotForCategory(g.category)).filter((slot) => !provider.supportedSlots.includes(slot));
    const estimate = estimates.get(c.garments.length)!;
    return { case: c, garments, unsupported, calls: estimate.calls, costCents: estimate.costCents };
  });
  const runnable = plan.filter((p) => p.unsupported.length === 0);
  const plannedCents = runnable.reduce((acc, p) => acc + p.costCents, 0);

  console.log(`Fournisseur : ${provider.label} (${provider.model ?? 'modèle non précisé'}) — ${provider.costBasis}`);
  console.log(`Graine : ${provider.supportsSeed ? manifest.seed : 'non prise en charge'}`);
  for (const p of plan) {
    const label = `${p.case.id} (${p.case.person} + ${p.case.garments.join(' + ')})`;
    console.log(
      p.unsupported.length
        ? `  ignoré  ${label} : pièce(s) non prise(s) en charge (${p.unsupported.join(', ')})`
        : `  ${String(p.calls).padStart(2)} appel(s)  ${label}  ${usd(p.costCents)}`
    );
  }
  console.log(`Coût maximal prévu : ${usd(plannedCents)} (${runnable.length} cas, ${runnable.reduce((a, p) => a + p.calls, 0)} appels) — plafond : ${args.maxCostUsd.toFixed(2)} USD`);
  if (plannedCents / 100 > args.maxCostUsd) fail(`le coût prévu dépasse le plafond autorisé (${args.maxCostUsd.toFixed(2)} USD).`);
  if (!runnable.length) fail('aucun cas à exécuter.');
  // Plafond de dépense mensuel de l'API : la campagne ne démarre pas si elle risquerait de le dépasser.
  const spendCap = await api.request<{ capCents: number; totalCents: number; remainingCents: number }>('/admin/tryon/spend-cap');
  if (plannedCents > spendCap.remainingCents) {
    fail(
      `le coût prévu (${usd(plannedCents)}) dépasse le plafond de dépense mensuel restant (${usd(spendCap.remainingCents)} sur ${usd(spendCap.capCents)}, déjà engagé : ${usd(spendCap.totalCents)}). Réduisez les cas ou ajustez le plafond dans l'administration.`
    );
  }

  // ---- crédits : la campagne ne doit pas s'arrêter faute de crédits une fois le quota gratuit épuisé.
  const quota = await api.request<{ remaining: number; credits: { available: number } }>('/tryon/quota');
  const needed = runnable.reduce((a, p) => a + p.calls, 0);
  if (quota.remaining < needed && quota.credits.available < needed) {
    await api.request(`/admin/users/${me.user.id}/credits`, {
      method: 'POST',
      body: JSON.stringify({ amount: Math.max(50, needed * 2), description: 'Campagne de qualité des essayages', idempotencyKey: randomUUID() }),
    });
    console.log('Crédits accordés au compte de test pour couvrir la campagne.');
  }

  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const outDir = join(args.out, `${stamp}-${args.provider}`);
  mkdirSync(outDir, { recursive: true });
  const startedAt = new Date().toISOString();

  const personPhotos = new Map<string, string>();
  const garmentIds = new Map<string, string>();
  const createdGarments: string[] = [];
  const createdPhotos: string[] = [];
  const results: Array<Record<string, unknown>> = [];

  const ensurePerson = async (id: string): Promise<string> => {
    const cached = personPhotos.get(id);
    if (cached) return cached;
    const fixture = manifest.persons.find((p) => p.id === id);
    if (!fixture) throw new Error(`Personne inconnue dans le manifeste : ${id}`);
    const fileId = await api.upload('person', join(fixturesDir, fixture.file));
    const res = await api.request<{ photo: { id: string; fileId: string } }>('/tryon/photos', {
      method: 'POST',
      body: JSON.stringify({ fileId, label: `Qualité ${id}` }),
    });
    createdPhotos.push(res.photo.id);
    personPhotos.set(id, res.photo.fileId);
    return res.photo.fileId;
  };

  const ensureGarment = async (g: GarmentFixture): Promise<string> => {
    const cached = garmentIds.get(g.id);
    if (cached) return cached;
    const fileId = await api.upload('garment', join(fixturesDir, g.file));
    const res = await api.request<{ garment: { id: string } }>('/wardrobe/garments', {
      method: 'POST',
      body: JSON.stringify({ fileId, category: g.category, color: g.color, name: g.name }),
    });
    createdGarments.push(res.garment.id);
    garmentIds.set(g.id, res.garment.id);
    return res.garment.id;
  };

  const waitForJob = async (id: string): Promise<Job> => {
    const deadline = Date.now() + 8 * 60_000;
    while (Date.now() < deadline) {
      const res = await api.request<{ job: Job }>(`/tryon/${id}`);
      if (res.job.status === 'succeeded' || res.job.status === 'failed') return res.job;
      await sleep(3000);
    }
    throw new Error('Le travail ne se termine pas (8 minutes).');
  };

  try {
    for (const item of runnable) {
      const started = Date.now();
      const entry: Record<string, unknown> = {
        id: item.case.id,
        person: item.case.person,
        garments: item.garments.map((g) => g.id),
        verifie: item.case.verifie,
      };
      try {
        const personFileId = await ensurePerson(item.case.person);
        const ids: string[] = [];
        for (const g of item.garments) ids.push(await ensureGarment(g));
        const created = await api.request<{ job: { id: string } }>('/tryon', {
          method: 'POST',
          // `confirm: true` : l'autorisation explicite exigée par l'API pour tout appel à un fournisseur.
          body: JSON.stringify({ personFileId, garmentIds: ids, provider: args.provider, confirm: true }),
        });
        const job = await waitForJob(created.job.id);
        const actualCents = job.steps.filter((s) => s.costCertain !== false).reduce((a, s) => a + s.costCents, 0);
        const uncertainCents = job.steps.filter((s) => s.costCertain === false).reduce((a, s) => a + s.costCents, 0);
        entry.jobId = job.id;
        entry.status = job.status;
        entry.provider = job.provider;
        entry.model = job.model;
        entry.durationMs = Date.now() - started;
        entry.generations = job.generations;
        entry.calls = job.steps.length;
        entry.steps = job.steps;
        entry.cost = { actualCents, uncertainCents, estimatedCents: item.costCents };
        if (job.status === 'failed') {
          entry.errorCode = job.errorCode;
          entry.errorMessage = job.errorMessage;
        }
        if (job.status === 'succeeded' && job.resultUrl) {
          const res = await fetch(new URL(job.resultUrl, args.api).toString());
          if (!res.ok) throw new Error(`Téléchargement du résultat impossible (${res.status}).`);
          const file = `${item.case.id}.jpg`;
          writeFileSync(join(outDir, file), Buffer.from(await res.arrayBuffer()));
          entry.resultFile = file;
        }
        console.log(`  ${job.status === 'succeeded' ? 'réussi' : 'ÉCHEC '}  ${item.case.id}  ${((Date.now() - started) / 1000).toFixed(1)} s  ${usd(actualCents)}${uncertainCents ? ` (+ ${usd(uncertainCents)} non vérifié)` : ''}`);
      } catch (err) {
        entry.status = 'failed';
        entry.errorCode = err instanceof ApiError ? err.code : 'RUNNER_ERROR';
        entry.errorMessage = err instanceof Error ? err.message : String(err);
        entry.durationMs = Date.now() - started;
        console.log(`  ÉCHEC   ${item.case.id}  ${entry.errorCode} — ${entry.errorMessage}`);
        if (err instanceof ApiError && err.status === 429) {
          console.warn('Limite de requêtes atteinte : attendez la fenêtre suivante avant de relancer.');
          results.push(entry);
          break;
        }
        if (err instanceof ApiError && err.code === 'SPEND_CAP_REACHED') {
          console.warn('Plafond de dépense mensuel atteint : la campagne s’arrête, aucun appel supplémentaire n’est envoyé.');
          results.push(entry);
          break;
        }
      }
      results.push(entry);
      await sleep(1500);
    }
  } finally {
    if (seedChanged) {
      await api.request(`/admin/providers/tryon/${args.provider}`, { method: 'PUT', body: JSON.stringify({ config: summary.storedConfig }) }).catch(() => undefined);
    }
    if (!args.keep) {
      // Les vêtements sont retirés du dressing de test ; les photos de personne sont conservées pour que
      // l'historique des essayages (et donc des coûts) reste lisible dans l'administration.
      for (const id of createdGarments) await api.request(`/wardrobe/garments/${id}`, { method: 'DELETE' }).catch(() => undefined);
    }
  }

  for (const p of plan.filter((x) => x.unsupported.length)) {
    results.push({ id: p.case.id, person: p.case.person, garments: p.garments.map((g) => g.id), status: 'skipped', reason: `pièce(s) non prise(s) en charge : ${p.unsupported.join(', ')}` });
  }

  const sum = (key: 'actualCents' | 'uncertainCents' | 'estimatedCents'): number =>
    results.reduce((acc, r) => acc + ((r.cost as Record<string, number> | undefined)?.[key] ?? 0), 0);
  const run = {
    startedAt,
    finishedAt: new Date().toISOString(),
    api: args.api,
    account: me.user.email,
    provider: args.provider,
    label: provider.label,
    model: provider.model,
    seed: provider.supportsSeed ? manifest.seed : null,
    manifestVersion: manifest.version,
    cases: results,
    totals: {
      cases: results.length,
      succeeded: results.filter((r) => r.status === 'succeeded').length,
      failed: results.filter((r) => r.status === 'failed').length,
      skipped: results.filter((r) => r.status === 'skipped').length,
      calls: results.reduce((acc, r) => acc + ((r.calls as number | undefined) ?? 0), 0),
      actualCostCents: sum('actualCents'),
      uncertainCostCents: sum('uncertainCents'),
      estimatedCostCents: sum('estimatedCents'),
      plannedCostCents: plannedCents,
      currency: provider.currency,
    },
  };
  writeFileSync(join(outDir, 'run.json'), JSON.stringify(run, null, 2));
  console.log(`Résultats : ${join(outDir, 'run.json')}`);
  console.log(`Coût réel : ${usd(run.totals.actualCostCents)}${run.totals.uncertainCostCents ? ` (+ ${usd(run.totals.uncertainCostCents)} non vérifié)` : ''}`);
  console.log('Notation : npx tsx tools/quality/score.ts ' + outDir);
  if (run.totals.failed) process.exitCode = 1;
}

main().catch((err) => {
  console.error('Campagne impossible :', err instanceof Error ? err.message : err);
  process.exit(1);
});
