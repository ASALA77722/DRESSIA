// Scénario 2 — fonctionnalités d'un compte déjà rempli (3 vêtements, nom « Camille ») :
// styliste, tenues, composition, catégories, shopping, essayage, profil, crédits, préférences,
// confidentialité, administration. Lancer d'abord parcours.mjs avec le même E2E_EMAIL, puis
// accorder le rôle administrateur (voir README.md).
import { BASE, PASSWORD, launch, makeStep, report, waitForText, clickText, fillField, shot, bodyText } from './helpers.mjs';

const email = process.env.E2E_EMAIL ?? 'e2e@exemple.fr';
const categoryName = `Bonnets ${String(Date.now()).slice(-5)}`;

const { browser, page, logs } = await launch();
const step = makeStep(page);

try {
  await step('connexion', async () => {
    await page.goto(BASE + '/auth', { waitUntil: 'domcontentloaded', timeout: 120000 });
    await waitForText(page, 'Bon retour', 240000);
    await fillField(page, 'Adresse e-mail', email);
    await fillField(page, 'Mot de passe', PASSWORD);
    await clickText(page, 'Se connecter');
    await waitForText(page, 'Bonjour, Camille', 30000);
  });

  await step('styliste', async () => {
    await clickText(page, 'Styliste IA');
    await waitForText(page, 'Envoyer', 20000);
    // L'historique persiste : on attend une réponse de plus que celles déjà présentes (un compte neuf n'en a aucune).
    const replies = () => page.evaluate(() => (document.body.innerText.match(/Règles locales/g) ?? []).length);
    const before = await replies();
    await fillField(page, 'Votre demande…', 'Que porter pour un mariage ?');
    await clickText(page, 'Envoyer');
    await page.waitForFunction((n) => (document.body.innerText.match(/Règles locales/g) ?? []).length >= n, { timeout: 30000 }, before + 1);
    await shot(page, '07-styliste');
    await clickText(page, 'Enregistrer cette tenue', { nth: -1 });
    await waitForText(page, 'Tenue enregistrée dans votre dressing.', 15000);
  });

  await step('tenues', async () => {
    await page.goto(BASE + '/dressing?segment=outfits', { waitUntil: 'domcontentloaded' });
    await waitForText(page, 'styliste', 20000);
    await shot(page, '08-tenues');
  });

  await step('composer une tenue', async () => {
    await page.goto(BASE + '/wardrobe/outfit-new', { waitUntil: 'domcontentloaded' });
    await waitForText(page, 'Nom de la tenue', 30000);
    await clickText(page, 'Proposer des tenues');
    await waitForText(page, 'Utiliser cette tenue', 30000);
    await shot(page, '09-composition');
    await clickText(page, 'Utiliser cette tenue');
    await clickText(page, 'Enregistrer la tenue (3 pièces)');
    await waitForText(page, 'Composition libre', 30000);
  });

  await step('catégories personnalisées', async () => {
    await page.goto(BASE + '/wardrobe/categories', { waitUntil: 'domcontentloaded' });
    await waitForText(page, 'Nouvelle catégorie', 30000);
    await fillField(page, 'Nouvelle catégorie', categoryName);
    await clickText(page, 'Créer');
    await waitForText(page, 'Catégorie créée.', 15000);
    await shot(page, '10-categories');
  });

  await step('shopping sans source', async () => {
    await page.goto(BASE + '/shopping', { waitUntil: 'domcontentloaded' });
    await waitForText(page, 'Trouvez votre prochaine pièce', 20000);
    await fillField(page, 'Rechercher un article', 'robe');
    await clickText(page, 'Chercher');
    await waitForText(page, 'Recherche impossible', 20000);
    await shot(page, '11-shopping');
    console.log('  message:', (await bodyText(page)).match(/Recherche impossible[\s\S]{0,240}/)?.[0].replace(/\n+/g, ' | '));
  });

  await step('essayage : état affiché', async () => {
    await page.goto(BASE + '/tryon', { waitUntil: 'domcontentloaded' });
    // Soit aucun fournisseur n'est configuré, soit le faux fournisseur local est activé (mode essai simulé).
    await page.waitForFunction(
      () => document.body.innerText.includes('Essayage IA non disponible') || document.body.innerText.includes('Mode essai simulé'),
      { timeout: 30000 }
    );
    await shot(page, '12-essayage');
  });

  await step('profil', async () => {
    await page.goto(BASE + '/profil', { waitUntil: 'domcontentloaded' });
    await waitForText(page, 'Crédits et offres', 20000);
    await shot(page, '13-profil');
  });

  await step('crédits', async () => {
    await clickText(page, 'Crédits et offres');
    await waitForText(page, 'SOLDE', 20000);
    await shot(page, '14-credits');
  });

  await step('préférences', async () => {
    await page.goto(BASE + '/profile/preferences', { waitUntil: 'domcontentloaded' });
    await waitForText(page, 'Couleurs préférées', 30000);
    await clickText(page, 'Noir');
    await clickText(page, 'Minimaliste');
    await clickText(page, 'Enregistrer les préférences');
    await waitForText(page, 'Préférences enregistrées.', 15000);
    await shot(page, '15-preferences');
  });

  await step('confidentialité', async () => {
    await page.goto(BASE + '/profile/privacy', { waitUntil: 'domcontentloaded' });
    await waitForText(page, 'Consentements', 30000);
    await clickText(page, 'Désactivé', { timeout: 5000 }).catch(() => undefined);
    await waitForText(page, 'Consentement enregistré.', 15000);
    await shot(page, '16-confidentialite');
  });

  await step('administration', async () => {
    await page.goto(BASE + '/admin', { waitUntil: 'domcontentloaded' });
    await waitForText(page, 'Coûts IA', 30000);
    await shot(page, '17-admin-synthese');
    await clickText(page, 'Utilisateurs');
    await waitForText(page, email, 20000);
    await shot(page, '18-admin-utilisateurs');
    await clickText(page, 'Fournisseurs');
    await waitForText(page, 'Fournisseurs IA', 20000);
    await shot(page, '19-admin-fournisseurs');
    await clickText(page, 'Offres');
    await waitForText(page, 'Hypothèse', 20000);
    await shot(page, '20-admin-offres');
    await clickText(page, 'Activité');
    await waitForText(page, 'Journal d’audit', 20000);
    await shot(page, '21-admin-activite');
  });
} catch {
  // l'étape en échec a déjà été journalisée ; le code de sortie permet de le détecter.
  process.exitCode = 1;
} finally {
  report(logs);
  await browser.close();
}
