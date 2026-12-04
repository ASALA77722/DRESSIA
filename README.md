# Ourlet — application mobile de mode assistée par IA

Prototype fonctionnel d'une application de dressing numérique : ajout de vêtements par photo avec
détection automatique de la catégorie et de la couleur, composition de tenues, styliste, essayage
virtuel, shopping, crédits et administration.

Le nom commercial n'est pas arrêté : « Ourlet » est le nom de code utilisé dans le code (voir
[docs/ANALYSE-ET-CALENDRIER.md](docs/ANALYSE-ET-CALENDRIER.md)).

## État actuel

| Domaine | État |
| --- | --- |
| Comptes, dressing, catégories, tenues, styliste à règles, profil, administration | Fonctionnel, testé |
| Détection de catégorie (modèle local) et de couleur | Fonctionnel, testé |
| Essayage IA, styliste par modèle de langage, shopping eBay, paiements, e-mails | **Non connectés** : l'interface affiche un message explicite, rien n'est simulé |
| Application mobile | Vérifiée sur le Web (Chromium sans affichage) ; non essayée sur téléphone |

## Architecture

```
apps/api      Fastify 5, Drizzle ORM, PostgreSQL (pg) ou PGlite embarqué, Sharp, onnxruntime-web
apps/mobile   Expo 58, React Native 0.88, expo-router, React Query
tools/ml      Entraînement du classifieur de vêtements (PyTorch → ONNX)
tools/e2e     Scénarios de bout en bout dans un navigateur sans affichage
tools/quality Campagnes de qualité des essayages : jeu d'essai, coûts réels, notation
```

L'API expose 83 routes sous `/api/v1` (comptes, fichiers, dressing, tenues, styliste, essayage,
shopping, facturation, profil, administration) et s'appuie sur 29 tables.

## Démarrage

Prérequis : Node 22 ou plus récent.

```bash
npm install
cp apps/api/.env.example apps/api/.env     # facultatif : toutes les variables ont un défaut
npm run dev:api                           # API sur http://localhost:4000
npm run web --workspace @dressia/mobile   # application Web sur http://localhost:8081
```

Sans `DATABASE_URL`, l'API crée une base PGlite dans `apps/api/data/pglite` et applique les
migrations au démarrage. PGlite n'accepte qu'un processus à la fois : arrêtez l'API avant d'exécuter
un script de base (`npm run admin:grant -- <e-mail>` dans `apps/api`).

Sur le Web, l'application appelle l'API en URL relatives ; le serveur de développement Expo relaie
`/api/*` vers `http://127.0.0.1:4000` (`apps/mobile/metro.config.js`). Sur téléphone, l'adresse de
l'API vient de `EXPO_PUBLIC_API_URL` ou de `extra.apiUrl` dans `apps/mobile/app.json`.

## Vérifications

```bash
npm test          # 93 tests API (Vitest, base en mémoire) + 14 tests mobiles (Jest)
npm run typecheck # TypeScript, API et mobile
```

Les scénarios de bout en bout sont décrits dans [tools/e2e/README.md](tools/e2e/README.md).
Les essais de qualité des essayages (jeu d'essai, campagne, notation) sont décrits dans
[tools/quality/README.md](tools/quality/README.md) ; aucun appel n'y est envoyé sans autorisation
explicite, et le verrou de dépense de l'API est actif par défaut.

## Classifieur de vêtements

Le modèle `apps/api/models/garment_classifier.onnx` (13,6 Mo) n'est pas versionné. Sans lui, l'API
démarre et l'application demande de choisir la catégorie à la main.

- Architecture : GarmentNet, 3,41 M paramètres, 14 types de vêtements regroupés en 10 catégories.
- Données : 5 403 images étiquetées du jeu « Clothing dataset » (CC0-1.0).
- Résultats : 80,8 % de précision sur la validation, 78,6 % sur le test ; inférence en 34 ms sur
  processeur. Le détail par classe est dans `apps/api/models/garment_classifier.json`.
- Réentraînement : `python tools/ml/train_garment_classifier.py --data <dossier> --out apps/api/models --size 96`
  (PyTorch, torchvision, onnx, Pillow ; l'adresse du jeu de données est en tête du script).

La catégorie détectée est toujours modifiable par l'utilisateur.

## Connecter les services externes

Tout est désactivé par défaut. Les clés peuvent être saisies dans **Profil → Administration →
Fournisseurs** (stockées chiffrées en base) ou définies dans `apps/api/.env` (voir `.env.example`).

| Service | Variables | Remarque |
| --- | --- | --- |
| Essayage IA | `FASHN_API_KEY`, `FAL_KEY`, `GOOGLE_*`, `GEMINI_API_KEY` | Prestations payantes, de 0,034 à 0,375 USD par image selon le fournisseur et le modèle ; verrou de dépense actif par défaut |
| Styliste (texte) | `GEMINI_API_KEY`, `GROQ_API_KEY`, `OPENAI_API_KEY`, `OPENAI_BASE_URL` | Sans clé, le styliste fonctionne à règles |
| Shopping | `EBAY_CLIENT_ID`, `EBAY_CLIENT_SECRET`, `EBAY_MARKETPLACE` | Compte développeur eBay requis |
| Paiements | `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `REVENUECAT_*` | Les offres payantes sont désactivées tant que les tarifs ne sont pas validés |
| E-mails | `SMTP_URL` | Sans SMTP, les e-mails sont seulement journalisés |

## Documentation

- [Analyse complète et calendrier](docs/ANALYSE-ET-CALENDRIER.md) : faisabilité, coûts, risques,
  conformité, feuille de route.
- [Étude des fournisseurs d'essayage](docs/ETUDE-FOURNISSEURS-ESSAYAGE.md) : comparaison de FASHN AI,
  Google Vertex AI, fal.ai, Segmind et Perfect Corp, et choix retenu.
