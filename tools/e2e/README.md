# Tests de bout en bout (navigateur sans affichage)

Ces scénarios pilotent l'application mobile **Web** (Expo) dans Chromium sans affichage et vérifient
le parcours réel jusqu'à l'API : inscription, envoi de photos, détection de catégorie, dressing,
styliste, tenues, shopping, essayage, profil, administration, et relais des requêtes API par le
serveur de développement.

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
```

Chaque étape affiche `OK` ou `FAIL`. En cas d'échec, le texte de la page et une capture sont écrits
dans `tools/e2e/out/` (ignoré par Git). Les erreurs de console du navigateur sont listées en fin de
scénario ; un `503` sur `/shopping/search` est attendu tant qu'aucune boutique n'est connectée.

## Variables

| Variable | Défaut | Rôle |
| --- | --- | --- |
| `E2E_BASE` | `http://localhost:8081` | Adresse de l'application Web. |
| `E2E_EMAIL` | compte horodaté | Compte utilisé. |
| `E2E_PASSWORD` | `Test1234!test` | Mot de passe du compte. |
| `E2E_OUT` | `tools/e2e/out` | Dossier des captures. |
| `E2E_RELAY_BASE` | `http://preview.test:8081` | Hôte non local du scénario `relais.mjs`. |

## Remarques

- Les images de `fixtures/` proviennent du jeu de données « Clothing dataset » (CC0-1.0).
- `relais.mjs` utilise `--host-resolver-rules` de Chromium pour résoudre `preview.test` (domaine
  réservé, RFC 6761) vers `127.0.0.1` : aucune modification de `/etc/hosts` n'est nécessaire.
- Les clics sont de vrais clics souris : un événement synthétique ne déclenche pas la navigation
  des onglets React Native Web.
