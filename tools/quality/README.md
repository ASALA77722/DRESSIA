# Campagnes de qualité des essayages

Outils pour comparer la **qualité et la fidélité** des fournisseurs d'essayage sur un jeu d'essai fixe,
et pour mesurer le **coût réel** de chaque essayage. Aucun appel n'est envoyé à un fournisseur sans
autorisation explicite (voir « Lancer une campagne »).

```
fixtures/        jeu d'essai : manifest.json, 5 photos de personne, 12 vêtements
run-quality.ts   exécute les cas du jeu d'essai sur un fournisseur, enregistre images, durées et coûts
score.ts         mesure les résultats hors ligne et prépare la grille de notation humaine
out/             résultats des campagnes (ignoré par Git)
```

## Jeu d'essai

`fixtures/manifest.json` (version 1, graine 42) décrit :

- **5 photos de personne** (`persons/`) : images de synthèse, aucune personne réelle. Chaque personne
  porte un t-shirt blanc, un pantalon gris et des baskets blanches, sur fond gris.
- **12 vêtements** (`garments/`) : 6 hauts, 3 bas, 2 robes, 1 veste, 1 paire de chaussures. Ils viennent
  du jeu « Clothing Dataset » ([alexeygrigorev/clothing-dataset](https://github.com/alexeygrigorev/clothing-dataset),
  licence CC0-1.0 vérifiée le 4 décembre 2026), redimensionnés à 600 px au plus. L'identifiant de
  l'image d'origine est indiqué pour chaque pièce.
- **10 cas** : pièce seule (haut, bas, robe), textile difficile (texte, motifs), tenue à deux pièces,
  tenue complète avec chaussures, veste.

Les catégories et les couleurs du manifeste sont celles du catalogue de l'application
(`apps/api/src/modules/wardrobe/catalog.ts`) ; le test `apps/api/test/quality-fixtures.test.ts` le vérifie.

## Vérifier l'installation, sans aucun appel

```bash
npx tsx tools/quality/score.ts --self-check      # 5 personnes : tête, décor et netteté identiques
cd apps/api && npx vitest run test/quality.test.ts test/quality-fixtures.test.ts test/quality-runner.test.ts
```

Le dernier test exécute une campagne complète sur un **faux fournisseur** (aucun appel réseau, aucune
dépense) : il vérifie le refus sans autorisation, la graine 42, les cas ignorés, les coûts et la notation.

## Lancer une campagne

Conditions :

1. l'API est démarrée et le fournisseur est configuré (clé saisie dans l'administration ou variable
   d'environnement) ;
2. le compte utilisé a le rôle `admin` ;
3. le **verrou de dépense** a été levé dans l'administration (Profil → Administration → « Appels aux
   fournisseurs d'essayage »), puis verrouillé de nouveau à la fin.

```bash
npx tsx tools/quality/run-quality.ts \
  --provider fashn \
  --email qualite@exemple.fr --password '…' \
  --i-authorize-spend --max-cost-usd 2.50 --set-seed
```

| Option | Rôle |
| --- | --- |
| `--provider` | Fournisseur à tester (`fashn`, `fashn-max`, `gemini`, `gemini-vertex`, `fal`) |
| `--email`, `--password` | Compte administrateur |
| `--api` | URL de l'API (par défaut `http://localhost:4000/api/v1`) |
| `--i-authorize-spend` | **Obligatoire.** Sans ce drapeau, l'outil s'arrête avant tout appel |
| `--max-cost-usd` | **Obligatoire.** Plafond : la campagne s'arrête si le coût prévu le dépasse |
| `--cases` | Liste de cas à exécuter, séparés par des virgules (par défaut tous) |
| `--set-seed` | Fixe la graine du fournisseur à 42 pendant la campagne, puis rétablit le réglage |
| `--keep` | Conserve les vêtements créés dans le dressing de test |
| `--out` | Dossier de sortie (par défaut `tools/quality/out`) |

Ce que fait l'outil :

- il calcule le **coût prévu** avec l'API (`/admin/tryon/estimate`), par nombre de pièces, et refuse de
  démarrer au-dessus du plafond. Pour FASHN v1.6, la campagne complète représente 9 appels, soit
  0,675 USD ; les deux cas avec chaussures sont ignorés, cette version ne les prenant pas en charge ;
- il accorde des crédits au compte si le quota gratuit ne suffit pas ;
- il enregistre pour chaque cas l'image générée, la durée, le nombre d'appels, le modèle, le coût réel
  et le coût non vérifié ;
- il s'arrête sur une limite de requêtes (429) au lieu de réessayer ;
- il supprime les vêtements créés, sauf `--keep` ; les photos de personne sont conservées pour que
  l'historique des essayages reste lisible dans l'administration.

Les résultats sont écrits dans `tools/quality/out/<horodatage>-<fournisseur>/` : `run.json` et une image
par cas réussi.

## Noter les résultats

```bash
npx tsx tools/quality/score.ts tools/quality/out/<campagne> [autre campagne…]
```

Cette commande ne fait aucun appel réseau. Pour chaque cas réussi, elle compare la photo de personne,
l'image générée et les photos des vêtements, puis écrit :

- `scores.json` : toutes les mesures ;
- `scorecard.csv` : une grille à remplir dans un tableur (séparateur `;`, accents corrects).

### Mesures objectives

| Mesure | Ce qu'elle indique | Repère |
| --- | --- | --- |
| `headSsim` | La tête est-elle restée la même ? (SSIM, 1 = identique) | ≥ 0,8 |
| `backgroundSsim` | Le décor est-il resté le même ? (bandes latérales) | ≥ 0,8 |
| `sharpnessRatio` | L'image est-elle aussi nette que la photo ? | ≥ 0,5 |
| `garmentColorGainMax` | La couleur du vêtement est-elle apparue sur la personne ? | ≥ 0,02 |

Ces repères sont indicatifs et doivent être ajustés après la première campagne. Leurs limites :

- un gain de couleur nul ne prouve pas un échec lorsque le vêtement est de la couleur déjà portée
  (chemise blanche sur t-shirt blanc) ;
- la couleur est extraite du centre de la photo du vêtement, sans les pixels du fond ; un vêtement mal
  centré ou de la couleur du fond donne une mesure moins fiable ;
- le SSIM ne juge pas le réalisme du drapé ni la fidélité d'un motif.

### Notation humaine

La grille contient une ligne par cas et six colonnes à remplir, de 1 à 5 :

| Colonne | Question |
| --- | --- |
| `identite_1_5` | La personne est-elle reconnaissable (visage, peau, cheveux) ? |
| `fidelite_vetement_1_5` | Le vêtement est-il fidèle (couleur, motif, texte, coupe) ? |
| `realisme_1_5` | Le rendu est-il naturel (drapé, éclairage, proportions) ? |
| `artefacts_1_5` | L'image est-elle sans défaut visible ? (5 = aucun artefact) |
| `completude_1_5` | Tous les vêtements demandés sont-ils portés ? |
| `commentaire` | Changements non voulus, pièces oubliées |

Avec plusieurs dossiers, `score.ts` affiche un tableau comparatif des moyennes. **Le critère de décision
est la fidélité du vêtement et l'identité de la personne, pas le prix.**

## Provenance et confidentialité

- Les photos de personne sont des images de synthèse créées pour ces essais.
- Les vêtements sont sous licence CC0-1.0 ; la licence a été vérifiée via l'API GitHub le 4 décembre 2026.
- Les images générées restent dans `tools/quality/out/`, ignoré par Git. Ne versionnez pas ce dossier.
- Aucun secret n'est écrit dans les résultats : le coût, le modèle et la durée seulement.
