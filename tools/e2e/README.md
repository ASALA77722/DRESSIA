# Tests de bout en bout (navigateur sans affichage)

Ces scénarios pilotent l'application mobile **Web** (Expo) dans Chromium sans affichage et vérifient
le parcours réel jusqu'à l'API : inscription, envoi de photos, détection de catégorie, dressing,
styliste, tenues, shopping, essayage, profil, administration, et relais des requêtes API par le
serveur de développement.

Aucun scénario ne déclenche d'appel à un fournisseur d'essayage externe : le parcours d'essayage
utilise le faux fournisseur local (voir `essayage.mjs`).

Ils ne sont pas un espace de travail npm du dépôt : les dépendances sont installées à la demande.

## Prérequis

```bash
npm install                       # à la racine du dépôt
npm install --prefix tools/e2e    # Chromium + puppeteer-core (≈ 100 Mo, hors Git)
```

- API démarrée : `npm run dev:api` (port 4000).
- Application Web démarrée : `npm run web --workspace @dressia/mobile` (port 8081).

## Scénarios

| Script | Rôle |
| --- | --- |
| `parcours.mjs` | Crée un compte, ajoute trois vêtements, vérifie l'accueil et le dressing. |
| `fonctionnalites.mjs` | Compte déjà rempli : styliste, tenues, catégories, shopping, essayage, profil, crédits, préférences, confidentialité, administration. |
| `essayage.mjs` | Parcours complet de l'essayage sur le faux fournisseur local : photo et vêtement, confirmation refusée puis acceptée, résultat, pastille « SIMULÉ » sur l'accueil, enregistrement, relance, comparaison, suppression, plafond de dépense. |
| `relais.mjs` | Vérifie que toutes les requêtes API passent par l'origine de la page (hôte non local). |

```bash
cd tools/e2e

# 1. Crée un compte avec trois vêtements (E2E_EMAIL fixe pour le réutiliser ensuite)
E2E_EMAIL=e2e@exemple.fr node parcours.mjs

# 2. Accord du rôle administrateur : API arrêtée (PGlite n'accepte qu'un processus),
#    puis dans apps/api : npm run admin:grant -- e2e@exemple.fr, puis redémarrer l'API.
E2E_EMAIL=e2e@exemple.fr node fonctionnalites.mjs

# 3. Relais du serveur de développement
node relais.mjs

# 4. Essayage sur le faux fournisseur local (aucun appel externe, aucune dépense)
#    Prérequis : API démarrée avec TRYON_FAKE_PROVIDER=1 et « Faux fournisseur local (tests) »
#    activé dans Profil → Administration → Fournisseurs.
node essayage.mjs
#    Avec un compte administrateur, pour vérifier aussi le plafond de dépense :
E2E_ADMIN_EMAIL=admin@exemple.fr E2E_ADMIN_PASSWORD='…' node essayage.mjs
```

Le scénario `essayage.mjs` interroge `/api/v1/health` avant de créer le moindre compte et s'arrête
si `tryonSimulated` n'est pas vrai : il ne doit jamais déclencher d'appel à un fournisseur réel ni
déposer de compte de test ailleurs. Chaque scénario renvoie un code de sortie non nul dès qu'une
étape échoue.

Chaque étape affiche `OK` ou `FAIL`. En cas d'échec, le texte de la page et une capture sont écrits
dans `tools/e2e/out/` (ignoré par Git). Les erreurs de console du navigateur sont listées en fin de
scénario ; un `503` sur `/shopping/search` est attendu tant qu'aucune boutique n'est connectée.

## Variables

| Variable | Défaut | Rôle |
| --- | --- | --- |
| `E2E_BASE` | `http://localhost:8081` | Adresse de l'application Web. |
| `E2E_EMAIL` | compte horodaté | Compte utilisé. |
| `E2E_PASSWORD` | `Test1234!test` | Mot de passe du compte. |
| `E2E_ADMIN_EMAIL`, `E2E_ADMIN_PASSWORD` | — | Compte administrateur pour l'étape « administration » de `essayage.mjs` (étape ignorée si absents). |
| `E2E_OUT` | `tools/e2e/out` | Dossier des captures. |
| `E2E_RELAY_BASE` | `http://preview.test:8081` | Hôte non local du scénario `relais.mjs`. |

## Remarques

- Les images de `fixtures/` proviennent du jeu de données « Clothing dataset » (CC0-1.0), à
  l'exception de `personne.jpg`, silhouette de synthèse (aucune personne réelle).
- L'API limite les inscriptions à 10 par quart d'heure et par adresse IP : après plusieurs
  exécutions rapprochées, un `429` est renvoyé (attendre ou redémarrer l'API).
- `relais.mjs` utilise `--host-resolver-rules` de Chromium pour résoudre `preview.test` (domaine
  réservé, RFC 6761) vers `127.0.0.1` : aucune modification de `/etc/hosts` n'est nécessaire.
- Les clics sont de vrais clics souris : un événement synthétique ne déclenche pas la navigation
  des onglets React Native Web.
