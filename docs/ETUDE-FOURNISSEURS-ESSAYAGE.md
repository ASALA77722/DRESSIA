# Étude des fournisseurs d'essayage virtuel IA

**Date :** 4 décembre 2026 · **Périmètre :** FASHN AI, Google Vertex AI, fal.ai, Segmind, Perfect Corp
**Objet :** désigner le fournisseur d'essayage virtuel de DRESSIA, en privilégiant le réalisme des essayages.
**Statut :** étude documentaire. Aucun compte fournisseur n'a été créé, aucune clé n'a été demandée, aucune image n'a été générée et aucune dépense n'a été engagée. L'intégration technique est préparée dans le code (section 8) ; les essais de qualité (section 10) n'ont pas été exécutés.

---

## 1. Verdict

### Choix n°1 : FASHN AI

Avec deux réglages selon le besoin :

| Usage | Modèle | Réglage | Coût par image | Temps annoncé |
| --- | --- | --- | --- | --- |
| Essayage exigeant (pièce unique, tissu complexe, logo, dentelle, chaussure, accessoire) | `tryon-max` | `quality`, 2K | 4 crédits = 0,30 USD | ~25 s (2K balanced) à ~55 s (4K quality) |
| Essayage quotidien rapide | `tryon-v1.6` | `balanced` | 1 crédit = 0,075 USD | ~8 s |

### Complément recommandé : Google Gemini sur Vertex

Pour les **tenues à plusieurs pièces**, que FASHN ne traite qu'en enchaînant un appel par vêtement (coût et temps multipliés, dérive cumulative). Gemini 3.1 Flash Image ou Nano Banana 2.1 acceptent plusieurs vêtements en un seul appel, pour 0,034 à 0,067 USD par image en 1K et environ 12 s.

### À écarter

- **Vertex `virtual-try-on-001`** : excellent sur les vêtements, mais déprécié le 14 septembre 2026, retiré le 15 mars 2027, limité aux vêtements, sans remplaçant documenté.
- **Kling Kolors v1.5 sur fal.ai** : déprécié, « no longer supported ».
- **Segmind SegFit** : aucune preuve indépendante, 0,216 USD par génération, conditions d'utilisation restrictives.

### Réserve

Le classement repose sur les documentations officielles et sur quatre benchmarks publics ayant utilisé les mêmes images. **Aucun essai sur les photos de DRESSIA n'a pu être réalisé sans budget** : FASHN n'offre aucun crédit gratuit côté API (minimum 7,50 USD), Google exige un compte de facturation, fal.ai et Segmind vendent des crédits. Seul Perfect Corp permet un essai gratuit sans carte bancaire (20 générations). Le protocole de test et son coût minimal sont décrits en section 10.

---

## 2. Méthode et limites

**Ce qui a été fait**

- Lecture des documentations officielles, des grilles tarifaires et des conditions d'utilisation des cinq fournisseurs.
- Exploitation de quatre benchmarks publics publiés en 2026 qui comparent des modèles sur **les mêmes photos de personne et de vêtement** (section 5).
- Croisement avec le code de DRESSIA (`apps/api/src/modules/tryon/`, `providers/registry.ts`, `db/seed.ts`).
- Vérification le 4 décembre 2026 des points qui conditionnent l'intégration : tarifs et modèles FASHN, modèles et tarifs Google, schéma d'entrée de fal.ai, tarifs Segmind et Perfect Corp.

**Ce qui n'a pas été fait**

- Aucun compte créé, aucune génération, aucune dépense.
- Les planches comparatives des benchmarks n'ont pas pu être téléchargées depuis le bac à sable (accès réseau limité à quelques hôtes). Elles sont liées dans le document ; les conclusions reposent sur les descriptions textuelles de leurs auteurs.
- Segmind et Perfect Corp n'apparaissent dans aucun benchmark indépendant. Leurs notes reflètent l'**absence de preuve**, pas une médiocrité démontrée.

**Lecture des notes** : chaque critère est noté de 1 à 5 à partir des preuves citées. Un « ? » signale une note peu fiable faute de source indépendante. Les prix sont en dollars américains hors taxes, relevés le 4 décembre 2026.

---

## 3. Synthèse

| Fournisseur | Meilleur modèle | Réalisme (preuves) | Tenues complètes | Temps | Coût par image | Conditions | Compatible DRESSIA | Rang |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| **FASHN AI** | Try-On Max (Preview) et v1.6 (Stable) | Le meilleur sur tissus complexes, dentelle, logos ; aucun changement non voulu dans le test Genlook | Un vêtement par appel | 10 à 55 s (Max), 5 à 17 s (v1.6) | 0,075 à 0,375 USD | DPA, pas d'entraînement, sorties 3 jours, crédits valables 12 mois | Oui, déjà intégré | **1** |
| **Google Vertex AI** | Gemini 3.1 Flash Image / Nano Banana 2.1 (le modèle dédié VTO-001 est en fin de vie) | Gemini 3.1 : meilleure qualité d'image globale (Allure) ; VTO-001 : excellent sur vêtements, motifs fragiles | Oui, plusieurs vêtements en un appel (Gemini) | 11,6 à 12,4 s (Gemini) | 0,034 à 0,134 USD (Gemini), 0,06 USD (VTO-001) | Pas d'entraînement, régions UE, C2PA, journalisation d'abus jusqu'à 90 jours | Partiellement (VTO-001 et API Gemini Developer, pas Gemini sur Vertex) | **2** |
| **fal.ai** | FASHN v1.6, FLUX VTO, Bria FIBO-Edit | Identique à FASHN v1.6 ; FLUX VTO plus rapide mais moins fin | Bria : 1 à 3 vêtements ; FLUX VTO : jusqu'à 4 fusionnés | 4 à 19 s | 0,04 à 0,075 USD | Charges utiles conservées 90 jours par défaut, URL publiques par défaut, licence par modèle | Mal configuré (voir 8.3) | **3** |
| **Perfect Corp** | AI Clothes V4 | Aucune preuve indépendante ; produit mature, 800 marques | Une catégorie par requête | Non publié | 0,096 à 0,11 USD | ISO 27001, RGPD, essai gratuit sans carte ; pas d'idempotence | Non implémenté | **4** |
| **Segmind** | SegFit v1.3 | Aucune preuve indépendante | Une image de tenue complète | ~32 s | 0,216 USD | Conditions restrictives, politique de confidentialité inadaptée aux photos | Non implémenté | **5** |

---

## 4. Grille des dix critères

### 4.1 Réalisme des vêtements

| Fournisseur | Constats | Note |
| --- | --- | --- |
| FASHN AI | Ionio (640 générations) : FASHN est le meilleur sur les pièces uniques et les tissus complexes (sequins, soie), « nothing else came close ». Genlook (10 API, mêmes photos) : Try-On Max « very good », meilleure dentelle et meilleur détail fin après Genlook. Allure : le mode quality/2K préserve le détail. Bémol : v1.6 « mixed » chez Genlook et Allure. | 4,5 |
| Google | Allure : Gemini 3.1 gagne l'attrait visuel (9,0/10) et le réalisme de la coupe (8,6/10), mais « occasional invented detail ». VTO-001 : « excellent (clothing) » chez Genlook, mais « weaker presentation » et moins riche en détail chez Allure. | 4 |
| fal.ai | FASHN v1.6 identique à l'API directe. FLUX VTO : « faster and cheaper; less polished on fine detail » (Allure), « simplified some detail ». Bria non testé indépendamment. | 3,5 |
| Perfect Corp | Aucune mesure indépendante. Perfect Corp revendique un rendu photoréaliste et une adaptation à la morphologie. | 3 ? |
| Segmind | Segmind revendique « 99,9 % de cohérence » et un drapé naturel. Aucune mesure indépendante. | 2,5 ? |

### 4.2 Conservation du visage et de l'identité

| Fournisseur | Constats | Note |
| --- | --- | --- |
| FASHN AI | Documentation : Try-On Max « preserves the model's identity, pose, and styling ». Genlook : aucun changement non voulu pour Try-On Max (sur 10 essayages). v1.6 : le mode quality améliore la texture de peau et les interactions haut/bas. Ionio : coupe « serrée », qui ressemble à une photo de podium plutôt qu'à la personne portant le vêtement. | 4 |
| Google | Allure : identité 8,5/10 pour Gemini 3.1, comparable à FLUX VTO (8,4). Genlook : aucun changement non voulu pour Gemini 3.1 Flash Image ; un pour VTO-001 (jean retiré sous un manteau). | 4 |
| fal.ai | Kling Kolors était le meilleur pour l'identité chez Ionio, mais il est déprécié. FLUX VTO « keeps the person's face and pose » (Black Forest Labs) ; Genlook relève 2 changements non voulus (ancien pantalon conservé). Leffa modifie le visage. | 3,5 |
| Perfect Corp | Perfect Corp fait de la fidélité du visage son argument principal, sans mesure indépendante. Son propre blog relève que l'outil de Zara « change un peu le visage ». | 3 ? |
| Segmind | Aucune donnée. | 2,5 ? |

### 4.3 Fidélité des couleurs et des motifs

| Fournisseur | Constats | Note |
| --- | --- | --- |
| FASHN AI | fal.ai (même personne, même robe, 10 modèles) : FASHN v1.6 n°1 pour le texte, les logos et les motifs ; le motif floral reste continu du buste à l'ourlet. Genlook : Try-On Max « very good ». Ionio : FASHN perd le motif patchwork sur une pose assise et déforme un manteau. | 4,5 |
| Google | VTO-001 : les motifs chargés et les logos sont le point faible signalé par plusieurs intégrateurs (déformation, bavure). Genlook le juge pourtant « excellent (clothing) ». Gemini : « peut modifier des détails produit » (Allure). | 3,5 |
| fal.ai | FASHN v1.6 comme ci-dessus. FLUX VTO : « the floral colors and the dress's cut transferred faithfully » (fal.ai) mais « simplified some detail » (Allure). FLUX.2 Pro : texte en miroir, manches inventées (Genlook). | 3,5 |
| Perfect Corp | Aucune donnée indépendante. | 3 ? |
| Segmind | Segmind revendique la conservation des motifs et des textures ; aucune preuve indépendante. | 2,5 ? |

### 4.4 Essayage de tenues complètes

| Fournisseur | Constats | Note |
| --- | --- | --- |
| Google | Les modèles Gemini acceptent plusieurs images de vêtements dans un même appel ; le fournisseur `gemini` de DRESSIA en gère jusqu'à 4. VTO-001 : un seul produit par requête. | 4 |
| fal.ai | Bria FIBO-Edit-1.5 : 1 à 3 images de référence. FLUX VTO : jusqu'à 4 vêtements fusionnés en une seule image. FASHN v1.6 : un seul. | 3,5 |
| Segmind | `outfit_image` : une image de tenue, qui peut être une tenue complète, appliquée en un appel. | 3,5 ? |
| FASHN AI | Un vêtement par appel pour v1.6 et Max. v1.6 : une photo de tenue portée en plein pied déclenche un remplacement complet de la tenue. DRESSIA enchaîne déjà les appels, mais chaque passage re-génère toute l'image : coût et temps multipliés, dérive cumulative. | 2,5 |
| Perfect Corp | Une catégorie de vêtement par requête ; superposition par une seconde requête `outer`. API « Mix & Match » séparée (3 unités + 1 par pièce supplémentaire). | 3 |

### 4.5 Gestion des différentes morphologies

| Fournisseur | Constats | Note |
| --- | --- | --- |
| FASHN AI | Mode sans segmentation : « improved preservation of body shape and skin texture » ; exemples sur mannequin grande taille dans le blog v1.6. FASHN documente un biais du vêtement de départ (un manteau volumineux fausse l'essayage d'un t-shirt). Ionio : un manteau étiré, une pose assise mal traitée. | 4 |
| Google | L'essayage Google Shopping s'appuie sur de vrais mannequins du XXS au XXXL ; l'API « respects pose and body shape ». Google avertit que les images générées « may include mistakes, such as body shapes ». | 4 |
| fal.ai | Kling « holds the original pose, skin tone, and body shape » (déprécié). FLUX VTO : visage et pose conservés. Pas de test sur un panel de morphologies. | 3 |
| Perfect Corp | « adjusting for body shape, proportions and lighting » (Perfect Corp). Pas de mesure indépendante. | 3 ? |
| Segmind | Aucune donnée. | 2,5 ? |

### 4.6 Qualité des résultats

| Fournisseur | Constats | Note |
| --- | --- | --- |
| Google | Allure : Gemini 3.1 « OVERALL QUALITY WINNER » (attrait 9,0 ; cohérence entre catégories 8,5), parce que « shoppers judge the complete image ». Genlook : Gemini 3.1 Flash Image « very good », aucun changement non voulu. | 4,5 |
| FASHN AI | Allure : Try-On Max « strong specialist », « strong contender », mais « not consistently better » que Gemini. Genlook : « very good », aucun changement non voulu. Ionio : « best on one-pieces and the best on sequin/silk fabrics ». | 4 |
| fal.ai | Dépend du modèle. FLUX VTO « mixed » chez Genlook (2 changements non voulus). | 3,5 |
| Perfect Corp | Produit mature, utilisé par plus de 800 marques, mais aucune comparaison indépendante. | 3 ? |
| Segmind | Aucune comparaison indépendante. | 2,5 ? |

### 4.7 Temps de génération

| Fournisseur | Mesures | Note |
| --- | --- | --- |
| Google | Gemini 3.1 : 11,6 s (Genlook) et 12,36 s (Allure). VTO-001 : 11,9 s en médiane (Genlook), mais ~80 s selon deux agrégateurs : à trancher par un test. | 4 |
| fal.ai | FLUX VTO v2 : « under four seconds » (Black Forest Labs) ; v1 : 19,4 s mesurés (Genlook). FASHN v1.6 sur fal : 13,1 s. | 4 |
| FASHN AI | v1.6 : ~5 s (performance), ~8 s (balanced), 12 à 17 s (quality). Max : ~10 s (fast 1K), ~25 s (balanced 2K), ~55 s (quality 4K). Genlook mesure 25,0 s pour Max 1K balanced et 13,1 s pour v1.6. | 3,5 |
| Perfect Corp | Aucun temps publié pour AI Clothes. API à tâches asynchrones avec interrogation. | 3 ? |
| Segmind | SegFit v1.3 : ~32 s (page du modèle), 37 s (page v1.1). v1.1 : ~69 s. | 2,5 |

### 4.8 Coût par image

| Fournisseur | Tarif | Note |
| --- | --- | --- |
| Google | VTO-001 : 0,06 USD par image de sortie. Nano Banana 2.1 : 0,0336 USD (1K), 0,0504 (2K), 0,113 (4K). Gemini 3.1 Flash Image : 0,067 (1K), 0,101 (2K), 0,15 (4K). Gemini 3 Pro Image : 0,134 (1K et 2K), 0,24 (4K). | 4,5 |
| fal.ai | Bria FIBO-Edit-1.5 : 0,04 USD. image-apps-v2 : 0,04. FLUX VTO : 0,0375 USD pour le premier mégapixel d'entrée + 0,005 par mégapixel supplémentaire (≈ 0,0475 pour deux entrées 1024² et une sortie 1024²). FASHN v1.6 : 0,075. Google VTO via fal : 0,075. | 4 |
| FASHN AI | Crédit à 0,075 USD. v1.6 : 1 crédit. Max : 1 crédit (fast 1K) à 5 crédits (quality 4K) ; par défaut 2 crédits (balanced 1K). Anciens forfaits (fermés aux nouveaux clients) : 0,0675 (19 USD/mois), 0,0600 (249 USD/mois), 0,0488 (1 249 USD/mois). | 3 |
| Perfect Corp | 2 unités par image. Abonnement : 0,048 USD l'unité (0,096 par image), 0,046 à 10 000 unités (0,092). À l'usage : 0,055 l'unité (0,11 par image). | 3 |
| Segmind | 0,0072 USD par seconde GPU ; ≈ 0,216 USD par génération pour v1.3 (0,452 pour v1.1). Coût variable selon la charge. | 2 |

### 4.9 Conditions commerciales

| Fournisseur | Points clés | Note |
| --- | --- | --- |
| FASHN AI | DPA pour les entreprises, pas d'entraînement sans accord exprès, sorties supprimées après 3 jours (60 min en base64), journal des requêtes sans images, sorties appartenant au client, échecs non facturés, crédits valables 12 mois. Mais : aucun crédit gratuit, achats non remboursables, Try-On Max en Preview, client tenu d'indemniser FASHN, service « as is », région d'hébergement non précisée. | 4 |
| Google | Pas d'entraînement, DPA Google Cloud, régions européennes, C2PA et SynthID, facturation uniquement des réponses 200. Mais : VTO-001 retiré le 15 mars 2027 sans remplaçant documenté, journalisation d'abus jusqu'à 90 jours pour les requêtes signalées, cache jusqu'à 24 h, filtres de sécurité bloquant maillots de bain et lingerie, carte bancaire requise pour l'essai. | 3,5 |
| fal.ai | Pas d'entraînement sur le contenu client (sauf modèles « Excluded »), rétention zéro sur demande, webhooks signés, erreurs serveur non facturées. Mais : charges utiles conservées 90 jours par défaut, URL de sortie publiques par défaut, licence propre à chaque modèle, crédits expirant à 365 jours. | 3 |
| Perfect Corp | ISO/IEC 27001:2022, RGPD, 40 unités d'essai sans carte, fichiers téléversés supprimés après 1 jour, résultats après 30 jours, endpoint de suppression de tâche. Mais : aucune clé d'idempotence (une relance facture de nouveau), erreurs renvoyées dans un corps HTTP 200, pas de SDK officiel, unités d'abonnement valables 60 jours, achats à l'usage non remboursables. | 3,5 |
| Segmind | Résultats conservés 1 heure, échec remboursé (source tierce). Mais : contrat réservant l'usage aux « internal business purposes » et interdisant un service qui se substituerait à un produit Segmind, politique de confidentialité déclarant ne pas traiter d'images, aucun DPA trouvé. | 2 |

### 4.10 Compatibilité avec l'architecture DRESSIA

| Fournisseur | État | Note |
| --- | --- | --- |
| FASHN AI | Fournisseurs `fashn` et `fashn-max` implémentés (base64 en entrée et en sortie, interrogation du statut). Écarts mineurs : `generation_mode` et `prompt` ne sont pas transmis pour Max, chaussures et accessoires non déclarés, coût de référence fixé à 0,30 USD. | 4,5 |
| Google | Fournisseur `vertex` implémenté pour `virtual-try-on-001` (compte de service, JWT, OAuth2). Fournisseur `gemini` implémenté sur l'API Developer, pas sur Vertex. Utiliser Gemini sur Vertex demanderait un nouveau contrat de requête. | 3,5 |
| fal.ai | Fournisseur `fal` implémenté mais configuré sur un modèle déprécié, avec un identifiant et des noms de champs inexacts (section 8.3). | 2,5 |
| Perfect Corp | Aucun fournisseur. Trois endpoints, téléversement par URL signée, interrogation ; l'absence d'idempotence demande une adaptation du journal de crédits. | 2 |
| Segmind | Aucun fournisseur. Requête `multipart/form-data`, synchrone ou asynchrone. | 2 |

### 4.11 Total pondéré

Pondération : réalisme 20, identité 15, couleurs et motifs 15, tenues complètes 10, morphologies 10, qualité 10, temps 5, coût 5, conditions 5, compatibilité 5.

| Fournisseur | Total sur 500 | Sur 100 |
| --- | --- | --- |
| FASHN AI | 397,5 | **79,5** |
| Google Vertex AI | 395 | **79,0** |
| fal.ai | 342,5 | 68,5 |
| Perfect Corp | 297,5 | 59,5 |
| Segmind | 252,5 | 50,5 |

L'écart entre FASHN et Google est faible. Il vient de trois critères : réalisme, couleurs et motifs, compatibilité. Google prend l'avantage sur les tenues complètes, la qualité d'image globale, le temps et le coût. Le choix n°1 suit la priorité donnée au réalisme ; il doit être confirmé par un essai sur les photos de DRESSIA (section 10).

---

## 5. Benchmarks publics à images identiques

Aucun de ces benchmarks n'a testé Segmind ni Perfect Corp. Chacun a un intérêt commercial : Genlook vend une API d'essayage, fal.ai est une plateforme, Ionio et Allure Commerce sont des cabinets de conseil.

### 5.1 Genlook — 10 API, 10 mêmes photos de client et de produit (29 septembre 2026)

Réglages par défaut, un passage par API, sans retouche. Genlook est l'un des dix fournisseurs testés.

| API | Prix par essayage | Temps médian | Fidélité du vêtement | Produits couverts | Changements non voulus |
| --- | --- | --- | --- | --- | --- |
| Genlook | 0,02 USD | 9,8 s | Excellent | Tous | aucun |
| **Google Vertex AI** | 0,06 USD | 11,9 s | Excellent (vêtements) | Vêtements seuls | 1 : jean retiré sous un manteau |
| **Gemini 3.1 Flash Image** | 0,068 USD | 11,6 s | Très bien | Tous, par consigne | aucun |
| GPT Image 2 | 0,038 USD | 20,5 s | Très bien | Tous, par consigne | 1 : chaussures modifiées |
| **FASHN Try-On Max** | 0,15 USD (1K, balanced) | 25,0 s | Très bien | Vêtements, chaussures, chapeaux, bijoux | aucun |
| Seedream 5.0 Pro | 0,093 USD | 35,3 s | Bien, couleurs plus pâles | Tous, par consigne | aucun |
| Pixelcut | 0,10 USD (+ 0,05) | 51,9 s | Bien | Vêtements | 1 : manteau allongé |
| FLUX.2 Pro | 0,045 USD+ | 19,1 s | Moyen | Tous, par consigne | 2 : texte en miroir, manches inventées |
| **FASHN v1.6** | 0,075 USD | 13,1 s | Moyen | Vêtements seuls | 2 : pantalon remplacé, panneau de tissu flottant |
| FLUX VTO | ≈ 0,04 USD | 19,4 s | Moyen | Vêtements seuls | 2 : ancien pantalon conservé |

Planches : [trench](https://genlook.app/blog-images/tryon-api-benchmark-claire-trench-coat.webp) · [maillot de foot avec texte](https://genlook.app/blog-images/tryon-api-benchmark-marco-football-home-kit.webp) · [sari en soie](https://genlook.app/blog-images/tryon-api-benchmark-priya-indian-silk-saree.webp) · [robe midi imprimée](https://genlook.app/blog-images/tryon-api-benchmark-freya-floral-print-midi.webp)

### 5.2 Ionio — 640 générations, 10 personnes, 16 vêtements, 5 modèles (12-13 mai 2026)

- **Kling** : meilleure conservation de l'identité ; mais modifie le fond et les proportions.
- **FASHN** : meilleur sur les pièces uniques et les tissus complexes (sequins, soie) ; perd le motif sur une pose assise ; déforme un manteau.
- **CatVTON** : seul à conserver une pose assise ; licence non commerciale ; aplatit les tissus.
- **Qwen** : meilleur rapport coût/qualité sur les vêtements simples ; style parfois éditorial.
- **Nano Banana Pro** : plus souple, mais 5 blocages du filtre de sécurité sur 160 paires (robe nuisette, short de bain), levés en reformulant la consigne.

Bandeau comparatif : [strip](https://cdn.prod.website-files.com/62528d398a42420e66390ef9/6a00cacacdeaa83aecc1bb9a_065ec0f7-a585-4bab-a0ea-707ceecabdcd.png) · grilles complètes 10 × 16 sur la [page de l'article](https://www.ionio.ai/blog/vton)

### 5.3 Allure Commerce — Gemini 3.1 contre FLUX VTO sur 11 paires (9 juillet 2026)

| Critère | Gemini 3.1 | FLUX VTO |
| --- | --- | --- |
| Attrait visuel | 9,0 | 7,6 |
| Exactitude des détails du vêtement | 8,4 | 7,9 |
| Conservation de l'identité | 8,5 | 8,4 |
| Réalisme de la coupe | 8,6 | 7,9 |
| Cohérence entre catégories | 8,5 | 7,8 |
| Temps moyen | 12,36 s | 9,39 s |
| Coût moyen | ≈ 0,050 USD | ≈ 0,042 USD |

FASHN Try-On Max (quality/2K et fast/1K) et Vertex VTO-001 ont aussi été testés : « Quality/2K preserved detail ; fast/1K reduced time. Neither was a consistent Gemini replacement. » VTO-001 : « Stable VTO workflow; weaker presentation in tested pairs ».

Planches : [même paire, plusieurs modèles](https://cdn.shopify.com/s/files/1/0683/9114/1542/files/ai-vto-same-pair-model-evidence.jpg) · [FASHN Max quality/latence](https://cdn.shopify.com/s/files/1/0683/9114/1542/files/ai-vto-fashn-tryon-max-quality-latency.jpg) · [Gemini et FLUX, sari botanique](https://cdn.shopify.com/s/files/1/0683/9114/1542/files/ai-vto-gemini-flux-botanical-saree.jpg)

### 5.4 fal.ai — même personne et même robe fleurie, 10 modèles (2 juillet 2026)

Classement de fal.ai : FASHN v1.6 n°1 (« garment text, logos, and patterns survive »), FLUX Virtual Try-On Pro n°2, Kling Kolors v1.5 n°3, image-apps-v2 n°4, Leffa n°5 (« changed her face »), FLUX 2 LoRA n°6, FASHN v1.5 n°7, OmniGen V2 n°8.

Images : [FASHN v1.6](https://v3b.fal.media/files/b/0a9eb1c1/gvBtIeHUV6WAc64MzQ4DJ_FASHN%20v1.6%20performance.png) · [FLUX VTO Pro](https://v3b.fal.media/files/b/0a9eb1c1/DTH7YcqCt-e72ndVjM1uE_FLUX%20Virtual%20Try-On%20Pro%20performance.jpg) · [Kling Kolors](https://v3b.fal.media/files/b/0a9eb1c2/dSJX9yGPc_7DOkF6w6nte_Kling%20Kolors%20v1.5%20performance.png)

---

## 6. Coûts détaillés

Taux utilisé : 1 USD = 0,92 EUR (réglage `usd_to_eur` de DRESSIA).

### 6.1 Tarif par image

| Fournisseur | Modèle | USD | EUR |
| --- | --- | --- | --- |
| FASHN | Try-On Max fast 1K | 0,075 | 0,069 |
| FASHN | Try-On Max balanced 1K (par défaut) | 0,150 | 0,138 |
| FASHN | Try-On Max quality 2K | 0,300 | 0,276 |
| FASHN | Try-On Max quality 4K | 0,375 | 0,345 |
| FASHN | Try-On v1.6 | 0,075 | 0,069 |
| FASHN | Try-On v1.6, ancien forfait 1 249 USD/mois (fermé aux nouveaux clients) | 0,0488 | 0,045 |
| Google | virtual-try-on-001 | 0,060 | 0,055 |
| Google | Nano Banana 2.1, 1K | 0,0336 | 0,031 |
| Google | Gemini 3.1 Flash Image, 1K | 0,067 | 0,062 |
| Google | Gemini 3 Pro Image, 1K ou 2K | 0,134 | 0,123 |
| fal.ai | Bria FIBO-Edit-1.5 / image-apps-v2 | 0,040 | 0,037 |
| fal.ai | FLUX VTO (deux entrées 1024², sortie 1024²) | 0,0475 | 0,044 |
| fal.ai | FASHN v1.6 | 0,075 | 0,069 |
| Perfect Corp | Abonnement 500 unités | 0,096 | 0,088 |
| Perfect Corp | À l'usage 500 unités | 0,110 | 0,101 |
| Segmind | SegFit v1.3 | 0,216 | 0,199 |

### 6.2 Coût d'une tenue de trois pièces (haut, bas, chaussures)

| Route | Appels | USD | EUR | Temps |
| --- | --- | --- | --- | --- |
| FASHN Max balanced 1K, enchaîné | 3 | 0,450 | 0,414 | ~75 s |
| FASHN Max fast 1K, enchaîné | 3 | 0,225 | 0,207 | ~30 s |
| FASHN v1.6 balanced, enchaîné | 3 | 0,225 | 0,207 | ~24 s |
| Gemini 3.1 Flash Image 1K, un appel | 1 | 0,067 | 0,062 | ~12 s |
| Nano Banana 2.1 1K, un appel | 1 | 0,034 | 0,031 | ~12 s |
| Perfect Corp, trois requêtes | 3 | 0,288 à 0,330 | 0,265 à 0,304 | inconnu |
| Segmind, une image de tenue | 1 | 0,216 | 0,199 | ~32 s |

### 6.3 Effet sur le modèle économique de DRESSIA

| Offre | FASHN v1.6 | FASHN Max balanced 1K | Gemini 3.1 Flash 1K | Vertex VTO-001 |
| --- | --- | --- | --- | --- |
| Gratuit : 3 générations par mois et par utilisateur | 0,207 € | 0,414 € | 0,186 € | 0,165 € |
| Premium : 40 générations par mois à 7,99 € | 2,76 € | 5,52 € | 2,48 € | 2,20 € |
| Marge brute Premium (avant frais de paiement) | 5,23 € | 2,47 € | 5,51 € | 5,79 € |

Avec FASHN Max balanced 1K, la marge brute d'un abonné qui consomme tout son quota tombe à 2,47 € sur le Web et devient quasi nulle sur mobile (30 % de commission). Deux options : passer les abonnés Premium en `fast` 1K (2,76 € de coût), ou porter le prix de l'abonnement à 10,99 €.

---

## 7. Conditions commerciales détaillées

### 7.1 FASHN AI

- **Facturation** : 0,075 USD le crédit à l'unité, minimum d'achat 7,50 USD (100 crédits), crédits valables 12 mois, achats non remboursables (tarifs vérifiés le 4 décembre 2026 sur [fashn.ai/pricing](https://fashn.ai/pricing) et [help.fashn.ai](https://help.fashn.ai/plans-and-pricing/api-pricing)). **Aucun crédit API gratuit** : les 10 crédits offerts concernent l'application grand public, pas l'API. Les anciens forfaits API — 19 USD (282 crédits), 249 USD (4 150 crédits), 1 249 USD (25 594 crédits) par mois, soit 0,0675 / 0,0600 / 0,0488 USD le crédit — sont fermés aux nouveaux clients : leurs tarifs ne concernent que les comptes déjà abonnés. Un réapprovisionnement automatique est proposé.
- **Échecs** : les prédictions échouées ne consomment pas de crédits ; l'en-tête `x-fashn-credits-used` indique le coût.
- **Limites** : `/v1/run` 100 requêtes par 60 s selon la documentation, 50 par minute pour l'essayage selon la page produit (à confirmer) ; `/v1/status` 50 requêtes par 10 s ; 6 requêtes en parallèle, relevable sur demande.
- **Rétention** : le journal des requêtes (horodatage, modèle, paramètres, URL soumises, statut) n'est pas supprimé automatiquement mais ne contient pas d'images ; les entrées base64 sont supprimées à la fin de la requête (filet de sécurité à 1 jour) ; les sorties en URL CDN sont supprimées après 3 jours, les sorties base64 après 60 minutes ; aucun endpoint de suppression (demande par e-mail à legal@fashn.ai).
- **Entraînement** : aucun usage du contenu client pour entraîner ou améliorer des modèles sans accord exprès.
- **Droits** : le client conserve ses droits sur son contenu ; FASHN lui cède ses droits sur les sorties ; usage commercial autorisé.
- **Responsabilité** : pour un usage professionnel, le client indemnise FASHN ; service fourni « as is » ; pas de dommages indirects.
- **Cycle de vie** : `tryon-v1.6` Stable (25 juin 2025) ; `tryon-max` Preview (26 janvier 2026) — « output behavior may continue to improve before the stable release ».
- **Hébergement** : FASHN LTD, Londres. La région de traitement n'est pas précisée dans les pages consultées : à vérifier avec le DPA et la liste des sous-traitants.

### 7.2 Google Vertex AI

- **Facturation** : 0,06 USD par image de sortie pour VTO-001 ; seules les réponses 200 sont facturées. Modèles Gemini facturés au jeton (voir 6.1), plus les jetons d'entrée et de réflexion.
- **Essai** : 300 USD de crédits pour les nouveaux clients Google Cloud ; un compte de facturation (carte bancaire) est requis.
- **Limites VTO-001** : une personne et un produit par requête, 7 Mo par image, PNG ou JPEG, 1 à 4 sorties, pas de consigne texte, pas de traitement par lot ; 50 requêtes par minute selon des sources tierces.
- **Rétention** : aucun entraînement sur les données client ; cache des entrées et sorties jusqu'à 24 h, désactivable par projet ; journalisation des requêtes signalées par les classifieurs d'abus, jusqu'à 90 jours, dans la région du projet, avec revue humaine possible (les clients sous contrat-cadre en sont exemptés) ; rétention zéro sur demande.
- **Traçabilité** : C2PA et SynthID sur les sorties.
- **Cycle de vie** : `virtual-try-on-001` GA le 20 janvier 2026, déprécié le 14 septembre 2026, retiré le 15 mars 2027 ; la page du modèle ne documente aucun remplaçant et la compatibilité des modèles Gemini avec la requête d'essayage n'est pas vérifiée (issue #1891). Les modèles Gemini 3.1 Flash Image et 3 Pro Image sont annoncés « 28 mai 2027 ou plus tard ».
- **Filtres** : le filtre `IMAGE_SAFETY` n'est pas configurable sur Vertex et bloque maillots de bain et lingerie, que VTO-001 traitait.

### 7.3 fal.ai

- **Facturation** : par modèle (voir 6.1) ; crédits expirant à 365 jours ; erreurs serveur (5xx) non facturées, erreurs 422 potentiellement facturées si du temps GPU a été consommé.
- **Limites** : 2 requêtes concurrentes au départ, jusqu'à 40 en libre-service ; file d'attente et webhooks signés ED25519.
- **Rétention** : charges utiles des requêtes conservées 90 jours par défaut (en-tête `X-Fal-Store-IO: 0` pour désactiver) ; fichiers du CDN au moins 7 jours (en-tête `X-Fal-Object-Lifecycle-Preference` pour fixer une expiration et un contrôle d'accès) ; URL publiques par défaut ; rétention zéro sur demande auprès de l'équipe commerciale.
- **Entraînement** : pas d'usage du contenu client pour entraîner les produits fal, sauf modèles « Pending Enterprise Ready ».
- **Licences** : propres à chaque modèle (badge « Commercial use »). FASHN v1.6 est commercial ; Kling Kolors v1.5 est déprécié.
- **Schéma de `fal-ai/fashn/tryon/v1.6`** (OpenAPI, vérifié le 4 décembre 2026) : entrées `model_image` et `garment_image` (URL ou base64), `category` (`tops`, `bottoms`, `one-pieces`, `auto`), `mode`, `garment_photo_type`, `moderation_level`, `seed`, `num_samples`, `segmentation_free`, `sync_mode`, `output_format`, `enable_safety_checker` ; sortie `images[0].url` ; 0,075 USD par génération.
- **Contrat** : le client doit imposer à ses utilisateurs finaux des conditions aussi protectrices que celles de fal et répond de leurs actes.

### 7.4 Perfect Corp

- **Facturation** : 2 unités par image. Abonnement 24 USD par mois pour 500 unités (0,048 USD l'unité), 0,047 à 5 000 unités, 0,046 à 10 000 ; à l'usage 27,50 USD pour 500 unités (0,055 l'unité). Unités d'abonnement valables 60 jours, unités à l'usage 1 an. Achats à l'usage non remboursables ; remboursement d'un abonnement possible sous 7 jours.
- **Essai** : 40 unités gratuites (20 générations) sans carte bancaire.
- **Limites** : 100 requêtes par minute par jeton selon la documentation historique, 250 par 300 s selon une analyse tierce ; 10 Mo par image, 512 × 384 minimum, 4096 px maximum ; une seule personne par photo ; une catégorie de vêtement par requête.
- **Rétention** : fichiers téléversés supprimés après 1 jour, résultats après 30 jours ; endpoint de suppression de tâche.
- **Sécurité** : ISO/IEC 27001:2022, RGPD appliqué à l'ensemble de l'entreprise.
- **Points faibles d'intégration** : aucune clé d'idempotence (une relance de création de tâche facture de nouveau), erreurs du moteur renvoyées dans un corps HTTP 200, pas de SDK officiel, pas de page de statut ni de politique de dépréciation publiée.
- **Contraintes d'image** : personne debout, de face, visage dégagé ; pour le bas, la documentation indique que seules les tenues portées sont acceptées, pas les photos de produit seules.

### 7.5 Segmind

- **Facturation** : 0,0072 USD par seconde GPU ; ≈ 0,216 USD par génération pour SegFit v1.3 ; 10 USD pour démarrer ; Pro 39 USD par mois (50 USD de crédits, 120 requêtes par minute), Business 99 USD (500), Scale 599 USD (1 000).
- **Rétention** : résultats conservés 1 heure ; une source tierce indique des sorties conservées 7 jours et des entrées non conservées après la requête ; contenu client supprimé sous 30 jours après résiliation.
- **Contrat** (4 août 2026) : usage « solely for Customer's internal business purposes » ; interdiction d'utiliser la plateforme pour offrir un service qui pourrait se substituer à un produit Segmind ; le client garantit la conformité de son usage au RGPD.
- **Confidentialité** (10 novembre 2026) : la politique déclare « We do not process sensitive personal information » et répond « NO » à la catégorie « images » du CCPA, ce qui ne correspond pas au traitement de photos de personnes par un service d'essayage. Aucun DPA n'a été trouvé.
- **Entraînement** : aucune clause explicite trouvée dans les sections lues ; à vérifier.

### 7.6 Google Gemini pour le texte du styliste (hors périmètre de l'essayage)

Le styliste peut utiliser un modèle de langage pour rédiger ses réponses ; sans clé, il fonctionne à règles. Le modèle de texte retenu par défaut est `gemini-4-hydrogen` (Gemini 4 Hydrogen, disponible depuis le 12 novembre 2026).

- **Tarif standard** : 1,50 USD par million de jetons en entrée, 0,075 USD par million de jetons en cache, 7,50 USD par million de jetons en sortie, réflexion comprise. Un palier gratuit existe, avec des limites de débit et un contenu utilisé par Google pour améliorer ses produits.
- **Paramètres** : le niveau de réflexion (`thinking_level`) est accepté et recommandé ; `temperature`, `top_p` et `top_k` sont ignorés par Gemini 4 ; `max_output_tokens` plafonne ensemble la réflexion et la réponse.
- **Données envoyées** : métadonnées du dressing uniquement (nom, catégorie, couleur, saison, occasions), jamais de photo.
- **Coût** : calculé à partir des jetons consommés et signalé comme non vérifié, l'API ne permettant pas de savoir si la clé est en palier gratuit (0 USD).

---

## 8. Compatibilité avec l'architecture DRESSIA

### 8.0 État au 4 décembre 2026 — intégration préparée, aucun fournisseur connecté

À la suite de cette étude, l'application a été adaptée pour pouvoir changer de fournisseur sans la reconstruire. Aucun compte n'a été créé, aucune clé n'a été saisie et aucun appel n'a été envoyé.

- **Catalogue déclaratif** (`apps/api/src/modules/tryon/providers/catalog.ts`) : une fiche par fournisseur (modèles acceptés, modèles interdits, pièces prises en charge, graine, grille tarifaire, adaptateur). Le registre, le routage, l'administration et le calcul des coûts lisent uniquement ces fiches.
- **Routage** (`apps/api/src/modules/tryon/routing.ts`) : fournisseur des tenues à plusieurs pièces et fournisseurs de repli, modifiables dans l'administration.
- **Verrou de dépense** : actif par défaut ; aucun appel n'est envoyé tant qu'un administrateur ne l'a pas levé.
- **Plafond de dépense mensuel** (réglage `tryon_monthly_spend_cap_cents`, 50 USD par défaut) : global, toutes offres confondues, jamais désactivable. Il est vérifié à la création d'un essayage puis avant chaque appel ; l'administration affiche le détail (coûts vérifiés, coûts non vérifiés, travaux en cours, reste disponible).
- **Confirmation explicite** : `POST /tryon` et `/tryon/:id/retry` exigent `confirm: true` ; l'application rappelle le fournisseur, le nombre d'appels, le coût et la conservation des images avant tout envoi, et n'envoie rien si l'utilisateur refuse.
- **Coûts** : coût estimé avant l'appel, coût réel après (crédits FASHN, jetons Gemini), coût « non vérifié » lorsqu'une panne a pu être facturée ; chaque travail conserve ses étapes.
- **Limites de débit et pannes** : lectures de statut espacées (250 ms par défaut), réessais sur 429 avec `Retry-After`, abandon après quatre tentatives de soumission. Une sortie base64 expirée est signalée comme un échec : aucun crédit n'est débité à l'utilisateur, mais le coût annoncé par le fournisseur reste compté dans le plafond.
- **Suppression** : `DELETE /tryon/:id` efface l'image générée du serveur ; la ligne du travail est conservée pour que la dépense et le quota consommés restent comptés.
- **Secrets** : chiffrés en base ou lus dans l'environnement, jamais renvoyés au client ; les journaux et les messages d'erreur sont expurgés.
- **Faux fournisseur local** (`fake`, variable `TRYON_FAKE_PROVIDER=1`, sans effet en production) : compose la photo de la personne et le vêtement sur le serveur, sans réseau ni coût, avec un bandeau « ESSAI SIMULÉ ». Il n'est jamais choisi tant qu'un fournisseur externe est opérationnel et ne peut jamais servir de repli. C'est l'outil qui a permis de vérifier le parcours complet dans le navigateur sans aucune dépense.
- **Tests de qualité** : `tools/quality` (section 10).

### 8.1 FASHN AI

- `fashn` (`tryon-v1.6`) : `model_image`, `garment_image`, `category`, `mode`, `segmentation_free`, `moderation_level`, `garment_photo_type`, `seed`, `num_samples`, `output_format`, `return_base64`. Les images sont envoyées et récupérées en base64, ce qui limite la conservation côté fournisseur à 60 minutes.
- `fashn-max` : `model_image`, `product_image`, `resolution`, `generation_mode` et `prompt` (transmis seulement s'ils sont configurés), `seed`, `num_images`, `output_format`, `return_base64`. `moderation_level` n'est plus envoyé. Les chaussures et les accessoires sont déclarés.
- Coût : 1 crédit par image en v1.6 ; 1 à 5 crédits en Max selon le mode et la résolution (0,075 à 0,375 USD), 2 crédits par défaut (balanced, 1K). Le coût réel vient de l'en-tête `x-fashn-credits-used`.
- Les quatre écarts relevés lors de l'étude (paramètres non transmis, `moderation_level` envoyé à Max, emplacements non déclarés, coût de référence fixé à 30 centimes) sont corrigés.

### 8.2 Google

- `gemini` (API Developer, `generativelanguage.googleapis.com`) : `gemini-nano-banana-2.1`, plusieurs vêtements en un seul appel, les 6 emplacements. Palier gratuit : Google utilise le contenu pour améliorer ses produits ; palier payant : non.
- `gemini-vertex` : `gemini-3.1-flash-image`, région `eu`, taille 1K, authentification par compte de service (JWT puis OAuth2).
- `vertex` (`virtual-try-on-001`) est retiré du catalogue : il ne peut plus être activé.
- Modèles interdits : `virtual-try-on-001`, `gemini-2.5-flash-image`, `gemini-3.1-flash-lite-image`.
- Coût : jetons d'entrée (dont images) et de sortie, calculés à partir de la consommation renvoyée par l'API ; seules les réponses 200 sont facturées.

### 8.3 fal.ai

- `fal` vise `fal-ai/fashn/tryon/v1.6` ; Kling Kolors v1.5 est interdit (déprécié).
- Les champs envoyés suivent le schéma OpenAPI du modèle, vérifié le 4 décembre 2026 : `model_image`, `garment_image`, `category`, `mode`, `output_format`, `seed`. Le résultat est lu dans `images[0].url`.
- L'en-tête `X-Fal-Store-IO: 0` désactive la conservation des charges utiles.
- fal.ai ne renvoyant aucune consommation, le prix publié (0,075 USD) est enregistré comme coût non vérifié.
- L'étude était erronée sur un point : le schéma de FASHN v1.6 sur fal.ai attend `model_image` et `garment_image`, et non `model_image_url` et `garment_image_url`. Le code a été corrigé et un test vérifie les champs envoyés. Sans gain de qualité par rapport à l'API directe, ce fournisseur sert de repli.

### 8.4 Perfect Corp et Segmind — non implémentés

Perfect Corp demande trois endpoints (création de fichier, tâche, statut), un téléversement par URL signée et une interrogation ; l'absence d'idempotence impose de ne jamais relancer une création de tâche sans vérifier son statut. Segmind demande une requête `multipart/form-data` et une réponse synchrone ou asynchrone.

---

## 9. Classement final

### 1. FASHN AI

Le seul des cinq qui combine, preuves à l'appui, la meilleure fidélité sur les tissus difficiles et les détails fins, aucun changement non voulu sur la photo de la personne dans le benchmark le plus contrôlé, la couverture de tous les types de pièces du dressing (vêtements, chaussures, chapeaux, sacs, bijoux), une tarification publique et des conditions de confidentialité solides (DPA, pas d'entraînement, sorties supprimées après 3 jours, sorties appartenant au client), et une intégration déjà réalisée dans DRESSIA.

Limites : un vêtement par appel, Try-On Max encore en Preview, aucun crédit d'essai, hébergement à préciser.

### 2. Google Vertex AI

Le meilleur pour les tenues complètes et la qualité d'image globale, au meilleur coût. Le modèle dédié `virtual-try-on-001` ne doit pas être retenu (retiré le 15 mars 2027, vêtements seuls). La voie réaliste est Gemini sur Vertex, qui demande une adaptation et dont les filtres de sécurité et la dérive des versions sont à surveiller.

### 3. fal.ai

Une plateforme utile pour disposer de plusieurs modèles sous une seule clé (Bria pour le multi-vêtements, FLUX VTO pour la vitesse), mais qui n'apporte pas de qualité supérieure à FASHN en direct, ne donne pas accès à Try-On Max, et conserve les charges utiles 90 jours par défaut.

### 4. Perfect Corp

Un fournisseur mature, certifié et le seul à proposer un essai gratuit sans carte. Il est freiné par l'absence de preuve indépendante, une catégorie par requête, l'absence d'idempotence et des contraintes d'image (bas en photo de produit non accepté).

### 5. Segmind

Aucune preuve indépendante, un coût triple, un temps de génération plus long et des conditions qui semblent mal adaptées à une application grand public.

### Combinaison recommandée

- **Pièce seule** : FASHN Try-On Max (`quality`, 2K) pour les pièces difficiles ; FASHN v1.6 (`balanced`) pour les pièces simples.
- **Tenue à plusieurs pièces** : Gemini (Nano Banana 2.1 ou Gemini 3.1 Flash Image), en un appel.
- **Repli** : fal.ai (Bria FIBO-Edit-1.5) si un fournisseur est indisponible.

---

## 10. Essais à mener

### 10.1 Protocole

Le protocole est prêt dans `tools/quality` (mode d'emploi : `tools/quality/README.md`). Aucune campagne n'a été exécutée.

- **Personnes** : 5 photos de synthèse en pied (`tools/quality/fixtures/persons/`), morphologies et âges variés, même tenue de départ (t-shirt blanc, pantalon gris, baskets blanches) pour que seule la pièce essayée change.
- **Vêtements** : 12 pièces CC0 du jeu « Clothing Dataset » (`tools/quality/fixtures/garments/`) : hauts simples, t-shirt avec texte, chemises à motifs, robe fleurie, veste, bas, chaussures.
- **Cas** : 10 cas fixes décrits dans `tools/quality/fixtures/manifest.json` (pièce seule, textile difficile, tenue à deux pièces, tenue complète).
- **Réglages** : même graine (42) pour les fournisseurs qui la prennent en charge, un passage par configuration, aucune retouche.
- **Mesures** : durée, nombre d'appels, coût réel et coût non vérifié ; ressemblance de la tête et du décor (SSIM), netteté, présence de la couleur du vêtement ; puis notation humaine de 1 à 5 (identité, fidélité du vêtement, réalisme, artefacts, complétude).
- **Critère de décision** : le fournisseur retenu doit gagner sur la fidélité et l'identité, pas sur le prix.
- **Garde-fous** : l'outil refuse de démarrer sans le drapeau `--i-authorize-spend`, sans plafond de coût, sans compte administrateur ou tant que le verrou de dépense est actif. Pour FASHN v1.6, la campagne complète représente 9 appels, soit 0,675 USD (les deux cas avec chaussures sont ignorés).

### 10.2 Budget minimal

| Fournisseur | Essai possible sans carte | Coût minimal d'un essai |
| --- | --- | --- |
| Perfect Corp | Oui, 20 générations | 0 USD (compte gratuit) |
| FASHN AI | Non | 7,50 USD (100 crédits), soit 30 images v1.6 et 15 images Max quality 2K |
| fal.ai | Non | Crédits payants, montant minimal à confirmer |
| Segmind | Non | 10 USD |
| Google | Non | Compte de facturation ; 300 USD de crédits pour un nouveau client |

Avec 7,50 USD chez FASHN et les 20 générations gratuites de Perfect Corp, un premier comparatif sur les mêmes photos est possible pour moins de 7 euros. Il faut pour cela créer un compte FASHN (payant) et un compte Perfect Corp (gratuit) : **aucun compte n'a été créé sans votre accord**.

---

## 11. Sources

### FASHN AI
- [Page produit API](https://fashn.ai/products/api) (1er novembre 2026)
- [Tarifs API](https://help.fashn.ai/plans-and-pricing/api-pricing) · [Tarifs](https://fashn.ai/pricing) (4 décembre 2026)
- [Try-On Max](https://docs.fashn.ai/api-reference/tryon-max) · [Try-On v1.6](https://docs.fashn.ai/api-reference/tryon-v1-6) · [Gestion des erreurs](https://docs.fashn.ai/api-overview/error-handling)
- [Rétention des données et confidentialité](https://docs.fashn.ai/api-overview/data-retention-privacy) · [Fondamentaux API](https://docs.fashn.ai/api-overview/api-fundamentals) · [Cycle de vie des modèles](https://docs.fashn.ai/api-overview/model-lifecycle)
- [Conditions d'utilisation](https://fashn.ai/legal/terms-of-service) (7 août 2026)
- [Blog v1.6](https://fashn.ai/blog/fashn-v1-6-our-best-virtual-try-on-model-yet-now-at-864-x-1296-resolution) (3 juillet 2026)

### Google
- [virtual-try-on-001](https://docs.cloud.google.com/gemini-enterprise-agent-platform/models/vto/virtual-try-on-001) (4 décembre 2026)
- [Générer des images d'essayage](https://docs.cloud.google.com/gemini-enterprise-agent-platform/models/capabilities/generate-virtual-try-on-images)
- [Tarifs de la plateforme](https://cloud.google.com/vertex-ai/generative-ai/pricing) · [Surveillance des abus](https://docs.cloud.google.com/vertex-ai/generative-ai/docs/learn/abuse-monitoring)
- [Filtre IMAGE_SAFETY sur Vertex](https://discuss.ai.google.dev/t/urgent-escalation-request-project-allowlist-for-vertex-ai-imagen-gemini-image-safety-filters-virtual-try-on-continuity/183510) (18 septembre 2026)
- [Issue #1891 : évaluation et retrait de virtual-try-on-001](https://github.com/GoogleCloudPlatform/genmedia-creative-studio/issues/1891)
- [Guide d'intégration et tarifs](https://www.modellix.ai/blog/google-virtual-try-on-api) (24 septembre 2026) · [Tarifs Vertex via LiteLLM](https://models.litellm.ai/providers/vertex_ai) (2 décembre 2026)
- [Recommandations d'images produit](https://support.google.com/merchants/answer/14096369)
- Texte du styliste : [Tarifs de l'API Gemini](https://ai.google.dev/gemini-api/docs/pricing) · [Niveaux de réflexion](https://ai.google.dev/gemini-api/docs/generate-content/thinking) · [Gemini 4 Hydrogen](https://docs.cloud.google.com/gemini-enterprise-agent-platform/models/gemini/4-hydrogen) (4 décembre 2026)

### fal.ai
- [10 Best Virtual Try-On APIs in 2026](https://fal.ai/learn/tools/best-virtual-try-on-apis-2026) (2 juillet 2026) · [Collection Virtual Try-On](https://fal.ai/explore/virtual-try-on-apis)
- [Kling Kolors v1.5](https://fal.ai/models/fal-ai/kling/v1-5/kolors-virtual-try-on) · [FASHN v1.6](https://fal.ai/models/fal-ai/fashn/tryon/v1.6) et son [schéma OpenAPI](https://fal.ai/api/openapi/queue/openapi.json?endpoint_id=fal-ai/fashn/tryon/v1.6) (4 décembre 2026) · [Google Virtual Try-On](https://fal.ai/models/google/virtual-try-on)
- [Rétention et stockage](https://fal.ai/docs/documentation/model-apis/media-expiration) (13 juillet 2026) · [FAQ](https://docs.fal.ai/model-apis/faq) · [Conditions des services API](https://fal.ai/legal/api-services)
- [FLUX VTO (Black Forest Labs)](https://bfl.ai/models/flux-tools/virtual-try-on) · [Tarifs fal via LiteLLM](https://models.litellm.ai/providers/fal_ai) (25 novembre 2026)

### Segmind
- [SegFit v1.3](https://www.segmind.com/models/segfit-v1.3) · [Tarifs SegFit v1.3](https://www.segmind.com/models/segfit-v1.3/pricing) (4 décembre 2026) · [API SegFIT](https://www.segmind.com/models/segfit/api)
- [Tarifs](https://www.segmind.com/pricing) · [Conditions](https://www.segmind.com/terms) (4 août 2026) · [Confidentialité](https://www.segmind.com/privacy) (10 novembre 2026)

### Perfect Corp
- [Tarifs et plans](https://yce.perfectcorp.com/ai-api/api-pricing) (4 décembre 2026) · [AI Clothes](https://docs.perfectcorp.com/reference/ai_clothes)
- [V4 et la catégorie outer](https://www.perfectcorp.com/business/blog/ai-clothes/ai-clothes-try-on-api-v4-outerwear) (16 septembre 2026) · [Tarifs de l'essayage](https://www.perfectcorp.com/business/blog/ai-clothes/virtual-try-on-api-pricing) (8 août 2026)
- [Photographie sur mannequin](https://www.perfectcorp.com/business/blog/ai-clothes/ai-on-model-product-photography) (7 novembre 2026) · [Conditions YCO API](https://www.perfectcorp.com/perfectbeauty/youcam/terms-of-service-api)
- [Documentation historique : limites et rétention](https://app-cdn-01.perfectcorp.com/console/common/doc/ai-api/index.html) · [Analyse de l'API](https://github.com/api-evangelist/perfect-corp)

### Benchmarks
- [Genlook, 10 API sur les mêmes photos](https://genlook.app/blog/best-virtual-try-on-apis-2026) (29 septembre 2026)
- [Ionio, partie 1](https://www.ionio.ai/blog/vton) (12 mai 2026) · [partie 2](https://www.ionio.ai/blog/vton-part2) (13 mai 2026)
- [Allure Commerce](https://www.allurecommerce.com/blogs/tech-talk/testing-ai-virtual-try-on-for-fashion-commerce) (9 juillet 2026)
- [Innvesti, fournisseurs multi-marques](https://innvesti.com/reports/best-virtual-try-on-apis-multi-brand-retailers-2026/) (3 septembre 2026) · [Nightjar, 10 outils](https://nightjar.so/blog/best-tools-ai-virtual-try-on) (2 octobre 2026)
