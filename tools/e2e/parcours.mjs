// Scénario 1 — inscription, ajout de trois vêtements (catégorie détectée automatiquement),
// accueil avec suggestions, dressing rempli. Crée un compte neuf à chaque exécution.
import { BASE, FIXTURES, PASSWORD, launch, makeStep, report, waitForText, clickText, fillField, shot, bodyText } from './helpers.mjs';

const email = process.env.E2E_EMAIL ?? `e2e-${Date.now()}@exemple.fr`;

const { browser, page, logs } = await launch();
const step = makeStep(page);

async function addGarment(image, name, categoryLabel) {
  const [chooser] = await Promise.all([page.waitForFileChooser({ timeout: 20000 }), clickText(page, 'Galerie')]);
  await chooser.accept([image]);
  await page.waitForFunction(
    () => document.body.innerText.includes('Détection automatique') || document.body.innerText.includes('Analyse indisponible'),
    { timeout: 60000 }
  );
  const text = await bodyText(page);
  if (name) await fillField(page, 'Nom (facultatif)', name);
  console.log('  analyse:', text.match(/Détection automatique[\s\S]{0,260}/)?.[0].replace(/\n+/g, ' | '));
  // Sans classifieur, la catégorie doit être choisie à la main.
  if (text.includes('Catégorie à choisir') || text.includes('Analyse indisponible')) await clickText(page, categoryLabel);
  await clickText(page, 'Enregistrer dans le dressing');
  await page.waitForFunction(
    () => document.body.innerText.includes('Je l’ai porté') || document.body.innerText.includes('Enregistrement impossible'),
    { timeout: 30000 }
  );
  if ((await bodyText(page)).includes('Enregistrement impossible')) {
    throw new Error('enregistrement refusé : ' + (await bodyText(page)).match(/Enregistrement impossible[\s\S]{0,200}/)?.[0].replace(/\n+/g, ' | '));
  }
}

try {
  await step('chargement', async () => {
    await page.goto(BASE + '/', { waitUntil: 'domcontentloaded', timeout: 120000 });
    await waitForText(page, 'Bon retour', 240000);
  });
  console.log('email', email);

  await step('inscription', async () => {
    await clickText(page, 'Créer un compte');
    await waitForText(page, 'Créer mon compte', 10000);
    await fillField(page, 'Prénom ou pseudonyme', 'Camille');
    await fillField(page, 'Adresse e-mail', email);
    await fillField(page, 'Mot de passe', PASSWORD);
    await clickText(page, 'Créer mon compte');
    await waitForText(page, 'Bonjour, Camille', 30000);
  });
  await shot(page, '02-accueil-vide');

  await step('dressing vide', async () => {
    await clickText(page, 'Dressing');
    await waitForText(page, 'Aucun vêtement', 20000);
    await shot(page, '03-dressing-vide');
  });

  await step('ajout t-shirt', async () => {
    await clickText(page, 'Ajouter');
    await waitForText(page, 'Photographiez le vêtement', 20000);
    await addGarment(FIXTURES.tshirt, 'T-shirt rayé', 'T-shirts');
    await shot(page, '04-detail-vetement');
  });

  await step('ajout pantalon', async () => {
    await page.goto(BASE + '/wardrobe/add', { waitUntil: 'domcontentloaded' });
    await waitForText(page, 'Photographiez le vêtement', 30000);
    await addGarment(FIXTURES.pantalon, 'Pantalon chino', 'Pantalons');
  });

  await step('ajout chaussures', async () => {
    await page.goto(BASE + '/wardrobe/add', { waitUntil: 'domcontentloaded' });
    await waitForText(page, 'Photographiez le vêtement', 30000);
    await addGarment(FIXTURES.chaussures, 'Baskets blanches', 'Chaussures');
  });

  await step('accueil avec dressing', async () => {
    await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
    await waitForText(page, 'Suggestions de tenues', 30000);
    await page.waitForFunction(() => document.body.innerText.includes('Enregistrer cette tenue'), { timeout: 20000 });
    await shot(page, '05-accueil-avec-dressing');
  });

  await step('dressing rempli', async () => {
    await clickText(page, 'Dressing');
    await waitForText(page, 'T-shirt rayé', 20000);
    await page.waitForFunction(() => [...document.querySelectorAll('img')].some((img) => img.complete && img.naturalWidth > 0), { timeout: 20000 });
    await shot(page, '06-dressing-rempli');
  });
} catch {
  // l'étape en échec a déjà été journalisée ; le code de sortie permet de le détecter.
  process.exitCode = 1;
} finally {
  report(logs);
  await browser.close();
}
