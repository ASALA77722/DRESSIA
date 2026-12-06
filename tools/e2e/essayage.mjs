// Parcours complet de l'essayage sur le faux fournisseur local : photo + vêtement → confirmation →
// résultat → enregistrement → relance → suppression. Aucun appel externe, aucune dépense.
//
// Le scénario s'arrête avant de créer le moindre compte si le serveur n'est pas en « Mode essai simulé » :
// il ne doit jamais déclencher d'appel à un fournisseur réel ni déposer de compte de test ailleurs.
//
// Prérequis : API démarrée avec TRYON_FAKE_PROVIDER=1 et le fournisseur « fake » activé dans
// l'administration (voir README).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { BASE, FIXTURES, PASSWORD, bodyText, clickText, fillField, launch, makeStep, report, shot, waitForText } from './helpers.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const OUT = process.env.E2E_OUT ?? path.join(HERE, 'out');
const DOWNLOADS = path.join(OUT, 'telechargements');
fs.rmSync(DOWNLOADS, { recursive: true, force: true });
fs.mkdirSync(DOWNLOADS, { recursive: true });

const email = process.env.E2E_EMAIL ?? `essayage-${Date.now()}@exemple.fr`;
const adminEmail = process.env.E2E_ADMIN_EMAIL;
const adminPassword = process.env.E2E_ADMIN_PASSWORD;

// Hôte non local (simulation du proxy de prévisualisation) : Chromium résout l'hôte vers 127.0.0.1.
const host = new URL(BASE).hostname;
const extraArgs = host === 'localhost' || host === '127.0.0.1' ? [] : [`--host-resolver-rules=MAP ${host} 127.0.0.1`];
const { browser, page, logs } = await launch(extraArgs);
const client = await page.createCDPSession();
await client.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: DOWNLOADS });

// Confirmations du navigateur (window.confirm) : le texte est relevé, la réponse est pilotée par `dialogAction`.
const dialogs = [];
let dialogAction = 'accept';
page.on('dialog', async (dialog) => {
  dialogs.push(dialog.message());
  if (dialogAction === 'accept') await dialog.accept();
  else await dialog.dismiss();
});

const apiCalls = [];
page.on('request', (req) => {
  const url = req.url();
  if (url.includes('/api/v1/tryon')) apiCalls.push({ method: req.method(), url: url.replace(BASE, ''), body: req.postData() });
});

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// Node ne connaît pas l'hôte simulé par Chromium (`preview.test`) : les vérifications côté serveur passent
// alors par 127.0.0.1, qui emprunte le même relais Expo. Pour tout autre hôte, l'adresse est conservée.
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', 'preview.test']);
const nodeUrl = (url) => {
  const u = new URL(url, BASE);
  if (LOCAL_HOSTS.has(u.hostname)) u.hostname = '127.0.0.1';
  return u.toString();
};
const tryOnPosts = () => apiCalls.filter((c) => c.method === 'POST' && /\/api\/v1\/tryon(\?|$)/.test(c.url));
const retryPosts = () => apiCalls.filter((c) => c.method === 'POST' && c.url.includes('/retry'));
const deleteCalls = () => apiCalls.filter((c) => c.method === 'DELETE' && /\/api\/v1\/tryon\/[0-9a-f-]+$/.test(c.url));
/** Dernière image servie par l'API dans le DOM : l'écran de liste reste monté sous l'écran de résultat. */
const lastResultImage = () =>
  page.evaluate((base) => {
    const src = [...document.querySelectorAll('img')].map((img) => img.src).filter((u) => u.includes('/api/v1/files/')).pop();
    return src ? new URL(src, base).toString() : '';
  }, BASE);
/** Nombre d'essayages côté serveur, lu avec le jeton de la session du navigateur. */
const countJobs = () =>
  page.evaluate(async () => {
    const token = Object.keys(localStorage).map((k) => localStorage.getItem(k)).find((v) => v && v.startsWith('eyJ'));
    const res = await fetch('/api/v1/tryon', { headers: { authorization: `Bearer ${token}` } });
    return (await res.json()).jobs.length;
  });

const step = makeStep(page);
let failure = false;

try {
  await step('chargement', async () => {
    await page.goto(BASE + '/', { waitUntil: 'domcontentloaded', timeout: 120000 });
    await waitForText(page, 'Bon retour', 240000);
  });

  await step('prérequis : serveur en mode essai simulé', async () => {
    // Aucun compte n'est créé sur un serveur qui n'est pas explicitement en mode essai simulé :
    // ce scénario ne doit jamais déposer de compte de test (ni de photo) sur une instance réelle.
    const res = await fetch(nodeUrl('/api/v1/health'));
    if (!res.ok) throw new Error(`santé de l’API indisponible (${res.status})`);
    const health = await res.json();
    if (health.tryonSimulated !== true) {
      throw new Error(
        "ce serveur n'est pas en mode essai simulé. Démarrez l'API avec TRYON_FAKE_PROVIDER=1 et activez « Faux fournisseur local (tests) » dans l'administration. Aucun compte n'a été créé."
      );
    }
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

  await step('ajout d’un vêtement', async () => {
    await page.goto(BASE + '/wardrobe/add', { waitUntil: 'domcontentloaded' });
    await waitForText(page, 'Photographiez le vêtement', 30000);
    const [chooser] = await Promise.all([page.waitForFileChooser({ timeout: 20000 }), clickText(page, 'Galerie')]);
    await chooser.accept([FIXTURES.tshirt]);
    await page.waitForFunction(
      () => document.body.innerText.includes('Détection automatique') || document.body.innerText.includes('Analyse indisponible'),
      { timeout: 60000 }
    );
    const text = await bodyText(page);
    await fillField(page, 'Nom (facultatif)', 'T-shirt rayé');
    if (text.includes('Catégorie à choisir') || text.includes('Analyse indisponible')) await clickText(page, 'T-shirts');
    await clickText(page, 'Enregistrer dans le dressing');
    await page.waitForFunction(
      () => document.body.innerText.includes('Je l’ai porté') || document.body.innerText.includes('Enregistrement impossible'),
      { timeout: 30000 }
    );
    if ((await bodyText(page)).includes('Enregistrement impossible')) throw new Error('enregistrement du vêtement refusé');
  });

  await step('écran d’essayage : mode simulé exigé', async () => {
    await page.goto(BASE + '/tryon', { waitUntil: 'domcontentloaded' });
    await waitForText(page, 'Essayage virtuel', 30000);
    // L'écran affiche d'abord « Chargement… » : attendre l'état réel avant de le lire.
    await page.waitForFunction(
      () => document.body.innerText.includes('Mode essai simulé') || document.body.innerText.includes('Essayage IA non disponible'),
      { timeout: 30000 }
    );
    const text = await bodyText(page);
    if (!text.includes('Mode essai simulé')) {
      throw new Error(
        "l'essayage n'est pas en mode simulé. Démarrez l'API avec TRYON_FAKE_PROVIDER=1 et activez « Faux fournisseur local (tests) » dans l'administration. Aucun appel à un fournisseur réel n'est déclenché par ce scénario."
      );
    }
    await shot(page, '40-essayage-accueil');
  });

  await step('ajout de la photo personnelle', async () => {
    const [chooser] = await Promise.all([page.waitForFileChooser({ timeout: 20000 }), clickText(page, 'Galerie')]);
    await chooser.accept([FIXTURES.personne]);
    await waitForText(page, 'Sélectionnée', 30000);
    await page.waitForFunction(() => [...document.querySelectorAll('img')].some((img) => img.complete && img.naturalWidth > 0), { timeout: 20000 });
  });

  await step('sélection du vêtement', async () => {
    await clickText(page, 'T-shirt rayé');
    await waitForText(page, 'Coût estimé pour cette sélection', 10000);
    await shot(page, '41-essayage-selection');
  });

  await step('confirmation refusée : aucune requête envoyée', async () => {
    dialogAction = 'dismiss';
    const before = tryOnPosts().length;
    await clickText(page, 'Lancer l’essayage');
    await sleep(1500);
    dialogAction = 'accept';
    if (tryOnPosts().length !== before) throw new Error('une requête a été envoyée malgré le refus');
    const last = dialogs[dialogs.length - 1];
    if (!last || !last.includes('Aucun envoi externe') || !last.includes('ESSAI SIMULÉ')) throw new Error(`dialogue de confirmation inattendu : ${last}`);
  });

  await step('confirmation acceptée : lancement et résultat', async () => {
    await clickText(page, 'Lancer l’essayage');
    await page.waitForFunction(() => /\/tryon\/[0-9a-f-]{36}/.test(location.pathname), { timeout: 30000 });
    await waitForText(page, 'Terminé', 60000);
    await waitForText(page, 'Essai simulé', 30000);
    await page.waitForFunction(() => [...document.querySelectorAll('img')].some((img) => img.complete && img.naturalWidth > 0), { timeout: 30000 });
    const post = tryOnPosts()[0];
    if (!post?.body?.includes('"confirm":true')) throw new Error(`requête sans confirmation : ${JSON.stringify(post)}`);
    const image = await lastResultImage();
    if (!image) throw new Error('image résultat introuvable');
    const res = await fetch(nodeUrl(image));
    if (!res.ok) throw new Error(`image résultat inaccessible (${res.status})`);
    await shot(page, '42-essayage-resultat');
    console.log('  requête :', post.body);
    console.log('  image :', res.status, res.headers.get('content-type'), (await res.arrayBuffer()).byteLength, 'octets');
  });

  await step('accueil : pastille « SIMULÉ » sur le résultat', async () => {
    const jobUrl = page.url();
    await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
    await waitForText(page, 'Derniers essayages', 30000);
    await waitForText(page, 'SIMULÉ', 30000);
    // La pastille doit être réellement visible : on la fait défiler dans la fenêtre et on vérifie sa position.
    const visible = await page.evaluate(() => {
      const badge = [...document.querySelectorAll('*')].find((el) => el.children.length === 0 && el.textContent?.trim() === 'SIMULÉ');
      if (!badge) return false;
      badge.scrollIntoView({ block: 'center' });
      const rect = badge.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0 && rect.top >= 0 && rect.bottom <= window.innerHeight;
    });
    if (!visible) throw new Error('la pastille « SIMULÉ » n’est pas visible sur l’accueil');
    await shot(page, '45-accueil-essai-simule');
    await page.goto(jobUrl, { waitUntil: 'domcontentloaded' });
    await waitForText(page, 'Terminé', 60000);
  });

  await step('enregistrement de l’image', async () => {
    await clickText(page, 'Enregistrer');
    for (let i = 0; i < 40 && fs.readdirSync(DOWNLOADS).filter((f) => f.endsWith('.jpg')).length === 0; i++) await sleep(250);
    const files = fs.readdirSync(DOWNLOADS).filter((f) => f.endsWith('.jpg'));
    if (!files.length) throw new Error('aucun fichier téléchargé');
    console.log('  fichier :', files[0], fs.statSync(path.join(DOWNLOADS, files[0])).size, 'octets');
  });

  await step('relance avec confirmation', async () => {
    await clickText(page, 'Relancer');
    for (let i = 0; i < 80 && retryPosts().length === 0; i++) await sleep(250);
    const post = retryPosts()[0];
    if (!post?.body?.includes('"confirm":true')) throw new Error(`relance sans confirmation : ${JSON.stringify(post)}`);
    await sleep(1500);
    await waitForText(page, 'Terminé', 60000);
  });

  await step('comparaison : les deux résultats simulés sont signalés', async () => {
    const jobUrl = page.url();
    await page.goto(BASE + '/tryon/compare', { waitUntil: 'domcontentloaded' });
    await waitForText(page, 'Premier essayage', 30000);
    await waitForText(page, 'SIMULÉ', 30000);
    const mentions = ((await bodyText(page)).match(/essai simulé, sans appel externe/g) ?? []).length;
    if (mentions !== 2) throw new Error(`mention attendue sur les deux résultats, obtenue : ${mentions}`);
    // Les deux colonnes doivent montrer deux résultats différents.
    await page.waitForFunction(
      () => [...document.querySelectorAll('img')].filter((img) => img.complete && img.naturalWidth > 0).length === 2,
      { timeout: 30000 }
    );
    const sources = await page.$$eval('img', (imgs) => imgs.map((img) => (img.currentSrc || img.src).replace(/([?&](?:sig|exp)=)[^&]+/g, '$1***')));
    if (new Set(sources).size !== 2) throw new Error(`les deux colonnes montrent la même image : ${sources.join(' | ')}`);
    await shot(page, '46-comparaison-simulee');
    await page.goto(jobUrl, { waitUntil: 'domcontentloaded' });
    await waitForText(page, 'Terminé', 60000);
  });

  await step('suppression avec confirmation', async () => {
    const current = await lastResultImage();
    const before = await fetch(nodeUrl(current));
    if (!before.ok) throw new Error('image résultat absente avant suppression');
    const listed = await countJobs();
    await clickText(page, 'Supprimer');
    for (let i = 0; i < 80 && deleteCalls().length === 0; i++) await sleep(250);
    if (!deleteCalls().length) throw new Error('aucune requête de suppression');
    await page.waitForFunction(() => location.pathname === '/tryon', { timeout: 30000 });
    await waitForText(page, 'Mes essayages', 30000);
    await sleep(1500);
    const remaining = await countJobs();
    if (remaining !== listed - 1) throw new Error(`le serveur liste encore ${remaining} essayage(s) au lieu de ${listed - 1}`);
    const after = await fetch(nodeUrl(current));
    if (after.status !== 404) throw new Error(`l'image est encore servie après suppression (${after.status})`);
    await shot(page, '43-essayage-apres-suppression');
    console.log('  suppressions :', deleteCalls().map((c) => c.url).join(', '), '| image après :', after.status);
  });

  if (adminEmail && adminPassword) {
    await step('administration : plafond de dépense et outil local', async () => {
      const context = await browser.createBrowserContext();
      const admin = await context.newPage();
      await admin.goto(BASE + '/', { waitUntil: 'domcontentloaded', timeout: 120000 });
      await waitForText(admin, 'Bon retour', 240000);
      await fillField(admin, 'Adresse e-mail', adminEmail);
      await fillField(admin, 'Mot de passe', adminPassword);
      await clickText(admin, 'Se connecter');
      await waitForText(admin, 'Bonjour,', 30000);
      await admin.goto(BASE + '/admin', { waitUntil: 'domcontentloaded' });
      await waitForText(admin, 'Synthèse', 30000);
      await clickText(admin, 'Fournisseurs');
      await waitForText(admin, 'Plafond de dépense mensuel', 30000);
      await waitForText(admin, 'Outil de test local', 30000);
      await admin.screenshot({ path: path.join(OUT, '44-admin-fournisseurs.png') });
      const text = await admin.evaluate(() => document.body.innerText);
      console.log('  plafond :', text.match(/Plafond : [^\n]*/)?.[0]);
      console.log('  outil :', text.match(/Outil de test local[^\n]*/)?.[0]);
      await context.close();
    });
  } else {
    console.log('INFO administration ignorée : renseignez E2E_ADMIN_EMAIL et E2E_ADMIN_PASSWORD pour vérifier le plafond de dépense.');
  }
} catch {
  failure = true;
} finally {
  console.log('COMPTE :', email);
  console.log('CONFIRMATIONS :', dialogs.length);
  console.log('APPELS TRYON :', apiCalls.map((c) => `${c.method} ${c.url}`).join(' | '));
  report(logs);
  await browser.close();
}

process.exit(failure ? 1 : 0);
