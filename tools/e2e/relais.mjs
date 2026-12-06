// Scénario 3 — vérifie le chemin « URL relatives + relais du serveur Expo » avec un hôte non local,
// comme derrière un proxy de prévisualisation : toutes les requêtes API doivent partir de l'origine
// de la page (aucun appel direct au port 4000). « preview.test » est un domaine réservé (RFC 6761) ;
// la règle de résolution de Chromium évite de modifier /etc/hosts.
import { FIXTURES, PASSWORD, launch, makeStep, report, waitForText, clickText, fillField, shot, bodyText } from './helpers.mjs';

const BASE = process.env.E2E_RELAY_BASE ?? 'http://preview.test:8081';
const email = process.env.E2E_EMAIL ?? `relais-${Date.now()}@exemple.fr`;

const { browser, page, logs } = await launch(['--host-resolver-rules=MAP preview.test 127.0.0.1']);
const step = makeStep(page);

try {
  await step('chargement', async () => {
    await page.goto(BASE + '/', { waitUntil: 'domcontentloaded', timeout: 120000 });
    await waitForText(page, 'Bon retour', 240000);
  });

  await step('inscription', async () => {
    await clickText(page, 'Créer un compte');
    await waitForText(page, 'Créer mon compte', 10000);
    await fillField(page, 'Prénom ou pseudonyme', 'Camille');
    await fillField(page, 'Adresse e-mail', email);
    await fillField(page, 'Mot de passe', PASSWORD);
    await clickText(page, 'Créer mon compte');
    await waitForText(page, 'Bonjour, Camille', 30000);
  });

  await step('ajout avec photo', async () => {
    await page.goto(BASE + '/wardrobe/add', { waitUntil: 'domcontentloaded' });
    await waitForText(page, 'Photographiez le vêtement', 30000);
    const [chooser] = await Promise.all([page.waitForFileChooser({ timeout: 20000 }), clickText(page, 'Galerie')]);
    await chooser.accept([FIXTURES.tshirt]);
    await page.waitForFunction(
      () => document.body.innerText.includes('Détection automatique') || document.body.innerText.includes('Analyse indisponible'),
      { timeout: 60000 }
    );
    console.log('  analyse:', (await bodyText(page)).match(/Détection automatique[\s\S]{0,120}/)?.[0].replace(/\n+/g, ' | '));
    await fillField(page, 'Nom (facultatif)', 'T-shirt relais');
    if ((await bodyText(page)).includes('Catégorie à choisir')) await clickText(page, 'T-shirts');
    await clickText(page, 'Enregistrer dans le dressing');
    await page.waitForFunction(
      () => document.body.innerText.includes('Je l’ai porté') || document.body.innerText.includes('Enregistrement impossible'),
      { timeout: 30000 }
    );
    if ((await bodyText(page)).includes('Enregistrement impossible')) throw new Error('enregistrement refusé');
  });

  await step('dressing et image servie par le relais', async () => {
    await page.goto(BASE + '/dressing', { waitUntil: 'domcontentloaded' });
    await waitForText(page, 'T-shirt relais', 30000);
    await page.waitForFunction(() => [...document.querySelectorAll('img')].some((img) => img.complete && img.naturalWidth > 0), { timeout: 20000 });
    await shot(page, '31-relais-dressing');
  });

  await step('toutes les requêtes API passent par l’origine de la page', async () => {
    const urls = await page.evaluate(() =>
      performance
        .getEntriesByType('resource')
        .map((r) => r.name)
        .filter((n) => n.includes('/api/v1/'))
    );
    const foreign = urls.filter((u) => !u.startsWith(BASE));
    console.log(`  ${urls.length} requêtes API, ${foreign.length} hors origine`);
    if (!urls.length) throw new Error('aucune requête API relevée');
    if (foreign.length) throw new Error('requêtes hors origine : ' + foreign.slice(0, 3).join(', '));
  });
} catch {
  // l'étape en échec a déjà été journalisée ; le code de sortie permet de le détecter.
  process.exitCode = 1;
} finally {
  report(logs);
  await browser.close();
}
