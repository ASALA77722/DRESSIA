/**
 * Notation d'une campagne de qualité (tools/quality/run-quality.ts) :
 *  - mesures objectives calculées hors ligne, sans aucun appel à un fournisseur ;
 *  - grille de notation humaine (CSV) à remplir par les évaluateurs.
 *
 * Usage :
 *   npx tsx tools/quality/score.ts tools/quality/out/<campagne> [autre campagne…]
 *   npx tsx tools/quality/score.ts --self-check   (vérifie l'installation sur le jeu d'essai)
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { evaluateTryOn, type QualityMetrics } from '../../apps/api/src/modules/tryon/quality/metrics';

const here = dirname(fileURLToPath(import.meta.url));
const fixturesDir = join(here, 'fixtures');

interface RunCase {
  id: string;
  person: string;
  garments: string[];
  verifie?: string;
  status: 'succeeded' | 'failed' | 'skipped';
  reason?: string;
  errorCode?: string;
  durationMs?: number;
  calls?: number;
  model?: string | null;
  resultFile?: string;
  cost?: { actualCents: number; uncertainCents: number; estimatedCents: number };
}
interface Run {
  provider: string;
  label: string;
  model: string | null;
  seed: number | null;
  startedAt: string;
  cases: RunCase[];
  totals: { actualCostCents: number; uncertainCostCents: number; plannedCostCents: number; currency: string };
}

/** Repères indicatifs, à ajuster après la première campagne : ils ne remplacent pas la notation humaine. */
const THRESHOLDS = {
  headSsim: 0.8,
  backgroundSsim: 0.8,
  sharpnessRatio: 0.5,
  garmentColorGain: 0.02,
};

const HUMAN_COLUMNS = ['identite_1_5', 'fidelite_vetement_1_5', 'realisme_1_5', 'artefacts_1_5', 'completude_1_5', 'commentaire'];

interface ScoredCase {
  id: string;
  person: string;
  garments: string[];
  status: RunCase['status'];
  reason?: string;
  errorCode?: string;
  durationS: number | null;
  calls: number | null;
  costUsd: number;
  uncertainUsd: number;
  metrics: QualityMetrics | null;
  alerts: string[];
}

function loadManifest(): { persons: Array<{ id: string; file: string }>; garments: Array<{ id: string; file: string }> } {
  return JSON.parse(readFileSync(join(fixturesDir, 'manifest.json'), 'utf8'));
}

function alertsFor(m: QualityMetrics): string[] {
  const alerts: string[] = [];
  if (m.headSsim < THRESHOLDS.headSsim) alerts.push('tête différente de la photo');
  if (m.backgroundSsim < THRESHOLDS.backgroundSsim) alerts.push('décor modifié');
  if (m.sharpnessRatio < THRESHOLDS.sharpnessRatio) alerts.push('image plus floue que la photo');
  if (m.garmentColorGainMax < THRESHOLDS.garmentColorGain) alerts.push('couleur du vêtement absente (ou déjà portée)');
  return alerts;
}

async function scoreRun(dir: string, manifest: ReturnType<typeof loadManifest>): Promise<{ run: Run; cases: ScoredCase[] }> {
  const run = JSON.parse(readFileSync(join(dir, 'run.json'), 'utf8')) as Run;
  const cases: ScoredCase[] = [];
  for (const c of run.cases) {
    const scored: ScoredCase = {
      id: c.id,
      person: c.person,
      garments: c.garments,
      status: c.status,
      reason: c.reason,
      errorCode: c.errorCode,
      durationS: c.durationMs === undefined ? null : Math.round(c.durationMs / 100) / 10,
      calls: c.calls ?? null,
      costUsd: (c.cost?.actualCents ?? 0) / 100,
      uncertainUsd: (c.cost?.uncertainCents ?? 0) / 100,
      metrics: null,
      alerts: [],
    };
    if (c.status === 'succeeded' && c.resultFile) {
      const person = manifest.persons.find((p) => p.id === c.person);
      if (!person) throw new Error(`Personne inconnue : ${c.person}`);
      const garments = c.garments.map((id) => {
        const g = manifest.garments.find((x) => x.id === id);
        if (!g) throw new Error(`Vêtement inconnu : ${id}`);
        return readFileSync(join(fixturesDir, g.file));
      });
      scored.metrics = await evaluateTryOn({
        person: readFileSync(join(fixturesDir, person.file)),
        result: readFileSync(join(dir, c.resultFile)),
        garments,
      });
      scored.alerts = alertsFor(scored.metrics);
    }
    cases.push(scored);
  }
  return { run, cases };
}

const csvCell = (value: unknown): string => {
  const text = value === null || value === undefined ? '' : String(value);
  return /[";\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};

function writeScorecard(dir: string, run: Run, cases: ScoredCase[]): void {
  const header = [
    'cas',
    'personne',
    'vetements',
    'fournisseur',
    'modele',
    'statut',
    'duree_s',
    'appels',
    'cout_usd',
    'cout_non_verifie_usd',
    'nettete_ratio',
    'tete_ssim',
    'fond_ssim',
    'gain_couleur_max',
    'alertes',
    ...HUMAN_COLUMNS,
  ];
  const rows = cases.map((c) =>
    [
      c.id,
      c.person,
      c.garments.join(' + '),
      run.provider,
      run.model ?? '',
      c.status,
      c.durationS ?? '',
      c.calls ?? '',
      c.costUsd.toFixed(4),
      c.uncertainUsd.toFixed(4),
      c.metrics?.sharpnessRatio ?? '',
      c.metrics?.headSsim ?? '',
      c.metrics?.backgroundSsim ?? '',
      c.metrics?.garmentColorGainMax ?? '',
      c.alerts.join(' | '),
      ...HUMAN_COLUMNS.map(() => ''),
    ]
      .map(csvCell)
      .join(';')
  );
  // BOM UTF-8 : la grille s'ouvre directement dans un tableur avec les accents.
  writeFileSync(join(dir, 'scorecard.csv'), `\uFEFF${[header.join(';'), ...rows].join('\n')}\n`);
}

function mean(values: number[]): number | null {
  return values.length ? Math.round((values.reduce((a, b) => a + b, 0) / values.length) * 1000) / 1000 : null;
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const manifest = loadManifest();

  if (args.includes('--self-check')) {
    for (const person of manifest.persons) {
      const buffer = readFileSync(join(fixturesDir, person.file));
      const metrics = await evaluateTryOn({ person: buffer, result: buffer, garments: [] });
      const ok = metrics.headSsim === 1 && metrics.backgroundSsim === 1 && metrics.sharpnessRatio === 1;
      console.log(`${ok ? 'OK   ' : 'ERREUR'} ${person.id} : tête ${metrics.headSsim}, décor ${metrics.backgroundSsim}, netteté ${metrics.sharpnessRatio}`);
      if (!ok) process.exitCode = 1;
    }
    return;
  }

  const dirs = args.filter((a) => !a.startsWith('--'));
  if (!dirs.length) {
    console.error('Usage : npx tsx tools/quality/score.ts <dossier de campagne> [autre campagne…] | --self-check');
    process.exit(1);
  }

  const summaries: Array<Record<string, string | number | null>> = [];
  for (const dir of dirs) {
    const { run, cases } = await scoreRun(dir, manifest);
    writeScorecard(dir, run, cases);
    writeFileSync(join(dir, 'scores.json'), JSON.stringify({ provider: run.provider, model: run.model, seed: run.seed, startedAt: run.startedAt, thresholds: THRESHOLDS, cases }, null, 2));

    console.log(`\n${run.label} (${run.model ?? '—'}) — ${dir}`);
    for (const c of cases) {
      if (!c.metrics) {
        console.log(`  ${c.id.padEnd(22)} ${c.status}${c.reason ? ` (${c.reason})` : ''}${c.errorCode ? ` (${c.errorCode})` : ''}`);
        continue;
      }
      console.log(
        `  ${c.id.padEnd(22)} tête ${c.metrics.headSsim.toFixed(3)}  décor ${c.metrics.backgroundSsim.toFixed(3)}  netteté ${c.metrics.sharpnessRatio.toFixed(2)}  couleur ${c.metrics.garmentColorGainMax.toFixed(3)}  ${c.durationS ?? '—'} s  ${c.costUsd.toFixed(4)} USD${c.alerts.length ? `  ⚠ ${c.alerts.join(', ')}` : ''}`
      );
    }
    const done = cases.filter((c) => c.metrics);
    summaries.push({
      fournisseur: run.provider,
      modèle: run.model ?? '—',
      réussis: `${done.length}/${cases.length}`,
      'tête (SSIM)': mean(done.map((c) => c.metrics!.headSsim)),
      'décor (SSIM)': mean(done.map((c) => c.metrics!.backgroundSsim)),
      'netteté (ratio)': mean(done.map((c) => c.metrics!.sharpnessRatio)),
      'couleur (gain)': mean(done.map((c) => c.metrics!.garmentColorGainMax)),
      'durée (s)': mean(done.map((c) => c.durationS ?? 0)),
      'coût (USD)': Math.round(((run.totals.actualCostCents + run.totals.uncertainCostCents) / 100) * 10000) / 10000,
    });
    console.log(`  Grille de notation : ${join(dir, 'scorecard.csv')}`);
  }

  if (summaries.length > 1) {
    console.log('\nComparaison (moyennes) :');
    console.table(summaries);
  }
}

main().catch((err) => {
  console.error('Notation impossible :', err instanceof Error ? err.message : err);
  process.exit(1);
});
