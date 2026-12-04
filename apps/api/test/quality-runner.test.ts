import { execFile } from 'node:child_process';
import { mkdtempSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { users } from '../src/db/schema';
import { createTestServer, registerUser, type TestServer } from './helpers';

const execFileAsync = promisify(execFile);
const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const tsx = join(repoRoot, 'node_modules/.bin/tsx');

/**
 * Vérifie de bout en bout l'outil de campagne de qualité (tools/quality) sur un fournisseur simulé :
 * aucun appel réel, aucune dépense. Le faux FASHN renvoie la photo de personne, ce qui doit donner
 * une tête et un décor identiques, et aucun gain de couleur.
 */
describe('campagne de qualité (outil)', () => {
  let server: TestServer;
  let baseUrl: string;
  const email = 'campagne@exemple.fr';
  const password = 'MotDePasse!Solide1';
  const requests: Array<{ url: string; body: unknown }> = [];

  beforeAll(async () => {
    server = await createTestServer();
    const { userId } = await registerUser(server, email, password);
    await server.handle.db.update(users).set({ role: 'admin' }).where(eq(users.id, userId));
    await server.ctx.providers.save('tryon', 'fashn', { isEnabled: true, secret: 'fashn-test-key-0123456789abcdef', config: { pollIntervalMs: 1 } }, null);
    await server.ctx.settings.set('tryon_spend_lock', false);

    // Le faux FASHN renvoie la photo de personne qu'il reçoit : le résultat est donc la photo elle-même.
    let personBase64 = '';
    server.ctx.fetchImpl = async (url, init) => {
      const body = init?.body ? (JSON.parse(String(init.body)) as { inputs?: { model_image?: string } }) : null;
      requests.push({ url, body });
      const json = (payload: unknown, headers: Record<string, string> = {}) =>
        new Response(JSON.stringify(payload), { status: 200, headers: { 'content-type': 'application/json', ...headers } });
      if (url.endsWith('/v1/run')) {
        const modelImage = body?.inputs?.model_image ?? '';
        personBase64 = modelImage.slice(modelImage.indexOf(',') + 1);
        return json({ id: `job-${requests.length}` });
      }
      if (url.includes('/v1/status/')) {
        return json({ status: 'completed', output: [`data:image/jpeg;base64,${personBase64}`] }, { 'x-fashn-credits-used': '1' });
      }
      throw new Error(`URL inattendue : ${url}`);
    };
    baseUrl = await server.app.listen({ port: 0, host: '127.0.0.1' });
  });
  afterAll(async () => server.close());

  it('refuse de démarrer sans autorisation explicite', async () => {
    const result = await execFileAsync(tsx, ['tools/quality/run-quality.ts', '--provider', 'fashn', '--email', email, '--password', password, '--api', `${baseUrl}/api/v1`, '--max-cost-usd', '5'], {
      cwd: repoRoot,
      timeout: 60_000,
    }).catch((err: { stdout: string; stderr: string }) => err);
    expect(result.stderr).toContain('--i-authorize-spend');
    expect(requests).toHaveLength(0);
  });

  it('exécute les cas compatibles, ignore les autres et produit une grille de notation', async () => {
    const out = mkdtempSync(join(tmpdir(), 'dressia-qualite-'));
    const { stdout } = await execFileAsync(
      tsx,
      [
        'tools/quality/run-quality.ts',
        '--provider',
        'fashn',
        '--email',
        email,
        '--password',
        password,
        '--api',
        `${baseUrl}/api/v1`,
        '--i-authorize-spend',
        '--max-cost-usd',
        '5',
        '--set-seed',
        '--out',
        out,
      ],
      { cwd: repoRoot, timeout: 110_000 }
    );
    expect(stdout).toContain('Coût maximal prévu');

    const dirs = (await import('node:fs')).readdirSync(out);
    expect(dirs).toHaveLength(1);
    const runDir = join(out, dirs[0]!);
    const run = JSON.parse(readFileSync(join(runDir, 'run.json'), 'utf8')) as {
      seed: number;
      totals: { succeeded: number; skipped: number; failed: number; calls: number; actualCostCents: number };
      cases: Array<{ id: string; status: string; resultFile?: string; cost?: { actualCents: number } }>;
    };
    expect(run.seed).toBe(42);
    // FASHN v1.6 ne prend pas en charge les chaussures : les deux cas concernés sont ignorés, sans appel.
    expect(run.totals.succeeded).toBe(8);
    expect(run.totals.skipped).toBe(2);
    expect(run.totals.failed).toBe(0);
    expect(run.totals.calls).toBe(9);
    // 9 appels × 1 crédit × 0,075 USD.
    expect(run.totals.actualCostCents).toBe(67.5);
    expect(run.cases.filter((c) => c.status === 'succeeded').every((c) => existsSync(join(runDir, c.resultFile!)))).toBe(true);

    // La graine 42 a bien été envoyée à chaque appel, puis la configuration d'origine a été rétablie.
    const runs = requests.filter((r) => r.url.endsWith('/v1/run'));
    expect(runs).toHaveLength(9);
    expect(runs.every((r) => (r.body as { inputs: { seed?: number } }).inputs.seed === 42)).toBe(true);
    const providers = await server.app.inject({ method: 'GET', url: '/api/v1/admin/providers', headers: { authorization: `Bearer ${(await server.app.inject({ method: 'POST', url: '/api/v1/auth/login', payload: { email, password } })).json().token}` } });
    expect((providers.json().providers as Array<{ provider: string; storedConfig: Record<string, unknown> }>).find((p) => p.provider === 'fashn')!.storedConfig.seed).toBeUndefined();

    // Notation hors ligne : la fausse sortie est la photo de personne (tête et décor identiques, aucun gain
    // de couleur, puisque le vêtement n'a pas été ajouté).
    await execFileAsync(tsx, ['tools/quality/score.ts', runDir], { cwd: repoRoot, timeout: 110_000 });
    const scores = JSON.parse(readFileSync(join(runDir, 'scores.json'), 'utf8')) as {
      cases: Array<{ id: string; status: string; metrics: { headSsim: number; backgroundSsim: number; garmentColorGainMax: number } | null; alerts: string[] }>;
    };
    const scored = scores.cases.filter((c) => c.metrics);
    expect(scored).toHaveLength(8);
    // Le résultat a été réencodé par l'API : presque identique, sans être strictement identique.
    expect(scored.every((c) => c.metrics!.headSsim > 0.99 && c.metrics!.backgroundSsim > 0.99)).toBe(true);
    expect(scored.every((c) => c.metrics!.garmentColorGainMax < 0.02)).toBe(true);
    expect(scored.every((c) => c.alerts.some((a) => a.includes('couleur')))).toBe(true);
    const csv = readFileSync(join(runDir, 'scorecard.csv'), 'utf8');
    expect(csv).toContain('identite_1_5');
    expect(csv.split('\n').filter(Boolean)).toHaveLength(11);
  }, 120_000);
});
