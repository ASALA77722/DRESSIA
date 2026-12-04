# Analyse complète et calendrier

Date : 4 décembre 2026. Cette note fait le point sur ce qui est construit, ce qui ne l'est pas, ce
que cela coûte et ce qu'il reste à faire pour lancer l'application. Les chiffres de coût sont des
ordres de grandeur relevés dans les documentations des fournisseurs ; ils doivent être confirmés par
des factures réelles avant toute commercialisation.

Le choix du fournisseur d'essayage fait l'objet d'une étude séparée :
[`docs/ETUDE-FOURNISSEURS-ESSAYAGE.md`](ETUDE-FOURNISSEURS-ESSAYAGE.md), qui compare FASHN AI,
Google Vertex AI, fal.ai, Segmind et Perfect Corp sur dix critères.

## 1. En bref

- **Le socle est construit et vérifié** : comptes, dressing avec détection automatique de la
  catégorie et de la couleur, tenues, styliste à règles, crédits, administration, application mobile.
- **Les fonctions qui dépendent de services externes ne sont pas connectées** : essayage IA,
  styliste par modèle de langage, shopping eBay, paiements, e-mails. L'application affiche un
  message explicite à chaque fois ; rien n'est simulé.
- **Le coût de l'essayage (0,034 à 0,375 USD par image) commande le modèle économique** : c'est lui
  qui détermine le prix du crédit, la taille du quota gratuit et la rentabilité de l'abonnement.
- **Un lancement public est envisageable fin février 2027** si les décisions sont prises en
  semaine 1 et qu'un développeur travaille à temps plein.
- **Ce qui dépend de vous** : le nom, le statut juridique, le fournisseur d'essayage, les tarifs,
  l'hébergement et l'ouverture des comptes chez les fournisseurs.

## 2. Ce qui est construit

### 2.1 API (`apps/api`)

Fastify 5, TypeScript, Drizzle ORM, 29 tables, 83 routes sous `/api/v1`. Base PostgreSQL en
production (`DATABASE_URL`) ou PGlite embarqué en développement.

| Domaine | Contenu |
| --- | --- |
| Comptes | Inscription, connexion, sessions côté serveur (30 jours), réinitialisation du mot de passe, export des données, consentements, suppression du compte avec effacement des fichiers |
| Fichiers | Envoi d'une image (15 Mo au maximum), re-encodage JPEG et redimensionnement, stockage privé, URL signées de courte durée |
| Dressing | Analyse (catégorie et couleur), création, filtres, favoris, « porté », catégories personnalisées |
| Tenues | Composition manuelle, suggestions par règles (couleurs, occasion, saison, préférences), enregistrement |
| Styliste | Conversation, moteur à règles, branchement d'un modèle de langage sous quota, enregistrement d'une proposition |
| Essayage | Photos personnelles, travaux de génération, catalogue de fournisseurs (FASHN v1.6 et Max, Gemini, fal.ai ; Vertex VTO retiré), routage et repli, verrou de dépense, coûts estimés, réels et non vérifiés, quota, crédits, reprise, récupération après redémarrage |
| Shopping | eBay Browse (OAuth, recherche, favoris, comparaison), recherche par photo |
| Facturation | Offres, registre des crédits immuable, réservations, Stripe Checkout et webhook, RevenueCat |
| Administration | Indicateurs, utilisateurs, offres, fournisseurs, réglages, drapeaux, erreurs, usage IA, journal d'audit, travaux, paiements |

Sécurité : mots de passe hachés (scrypt), jetons signés, secrets des fournisseurs chiffrés
(AES-256-GCM), limitation de débit (300 requêtes par minute, 10 tentatives d'authentification par
quart d'heure), en-têtes de sécurité, validation des entrées, contrôle du propriétaire sur chaque
fichier.

### 2.2 Application mobile (`apps/mobile`)

Expo 58, React Native 0.88, expo-router. Quatre onglets (accueil, dressing, shopping, profil) et
des écrans dédiés : ajout et fiche d'un vêtement, catégories, composition de tenue, styliste,
essayage et comparaison, fiche produit, crédits, préférences, confidentialité, administration.
Thème clair ou sombre, accents de couleur, appareil photo et galerie, sauvegarde et partage.

Sur le Web, l'application appelle l'API en URL relatives ; le serveur de développement Expo relaie
`/api/*` vers l'API locale. Sur téléphone, l'adresse vient de `EXPO_PUBLIC_API_URL` ou de
`app.json`.

### 2.3 Classifieur de vêtements

Modèle local (GarmentNet, 3,41 M paramètres), entraîné sur 5 403 images étiquetées du jeu
« Clothing dataset » (CC0), exporté en ONNX et exécuté par l'API en 34 ms sur processeur. Il
reconnaît 14 types de vêtements regroupés en 10 catégories. La catégorie proposée est toujours
modifiable.

| Type | Précision (test) | Type | Précision (test) |
| --- | --- | --- | --- |
| Chaussures | 98 % | Jupes | 81 % |
| Shorts | 94 % | Vestes d'extérieur | 71 % |
| Manches longues | 90 % | Chemises | 60 % |
| Pantalons | 88 % | Hauts | 57 % |
| T-shirts | 87 % | Robes | 56 % |
| Chapeaux | 82 % | Polos | 50 % |
| | | Sweat-shirts | 40 % |
| | | Blazers | 18 % |

Précision globale : 80,8 % sur la validation, 78,6 % sur le test. Le modèle ne distingue ni les
jeans des pantalons, ni les manteaux des vestes ; les accessoires se limitent aux chapeaux. Les
classes faibles (blazers, sweat-shirts, polos) doivent être améliorées avant de s'y fier.

### 2.4 Vérifications effectuées

- 140 tests API (15 fichiers ; base en mémoire, images réelles, envois multipart, courriels
  simulés) et 47 tests mobiles (9 suites) ; la vérification des types passe sur les deux
  applications.
- Essayage : erreurs de l'API FASHN (401, 429, 400, 500, erreurs d'exécution, sortie expirée, délai
  dépassé), limites de débit, plafond de dépense mensuel, confirmation explicite, contrôle des
  dimensions d'image, protection des images résultat, suppression, faux fournisseur local.
- Limite de débit de l'API : réponse `429` au format JSON lisible (une réponse `500` a été corrigée).
- Parcours d'essayage vérifié dans Chromium sur le faux fournisseur local, sans appel réseau ni
  dépense : photo et vêtement, confirmation refusée (aucune requête) puis acceptée, résultat simulé,
  pastille « SIMULÉ » sur l'accueil, enregistrement de l'image, relance, comparaison des deux
  résultats, suppression (image effacée du serveur), administration du plafond de dépense.
- Audit de l'essayage (décembre 2026), corrigé et couvert par des tests : le faux fournisseur reste
  impossible en production (`NODE_ENV=production` avec `TRYON_FAKE_PROVIDER=1` : activation refusée,
  fournisseur jamais opérationnel, aucun travail créé) ; le plafond et le verrou sont revérifiés
  juste avant chaque appel, y compris un appel de repli, et la création est atomique (créations
  simultanées) ; le plafond et le verrou ne peuvent pas être modifiés par l'écriture générique d'un
  réglage (`PROTECTED_SETTING`) ; les signatures d'URL de photos privées ne sont plus journalisées ;
  la mise en cache des images ne dépasse pas la durée de validité de leur URL signée ; l'écran de
  comparaison montre toujours deux essayages différents.
- Outils de qualité des essayages (`tools/quality`) vérifiés de bout en bout sur un faux fournisseur,
  sans appel réseau ni dépense : campagne complète, graine 42, coûts, notation.
- Quatre scénarios de bout en bout dans Chromium sans affichage (`tools/e2e`, 40 étapes) :
  inscription et ajout de trois vêtements avec détection automatique, fonctionnalités d'un compte
  rempli (styliste, tenues, catégories, shopping, essayage, profil, crédits, préférences,
  confidentialité, administration), relais des requêtes API par le serveur de développement, et
  parcours d'essayage simulé. Tous passent ; chacun renvoie un code de sortie non nul dès qu'une
  étape échoue.
- Persistance vérifiée après redémarrage de l'API.

**Non vérifié** : l'application sur téléphone réel, la charge, PostgreSQL en conditions réelles
(seul PGlite a été utilisé), et l'ensemble des intégrations externes, faute de clés.

## 3. Ce qui n'est pas connecté

| Service | État | Ce qu'il faut | Coût |
| --- | --- | --- | --- |
| Essayage IA | Aucun fournisseur externe actif, verrou de dépense actif ; outil de test local disponible (`TRYON_FAKE_PROVIDER=1`) | Un compte chez un fournisseur et une clé, puis lever le verrou | 0,034 à 0,375 USD par image ; FASHN : 0,075 USD le crédit, achat minimum 7,50 USD, aucun crédit API gratuit |
| Styliste (texte) | Moteur à règles actif | Une clé (Gemini, Groq, Mistral, OpenAI…) | Nul à quelques euros par mois |
| Shopping | Aucune boutique | Un compte développeur eBay | Gratuit, commission d'affiliation |
| Paiements | Offres payantes désactivées | Comptes Stripe et RevenueCat | Commission par transaction |
| E-mails | Journalisés seulement | Un serveur SMTP | Quelques euros par mois |
| Stockage objet | Non implémenté (disque local) | Un service compatible S3 | Quelques euros par mois |

## 4. Faisabilité

### 4.1 Essayage virtuel

Il n'existe pas d'API spécialisée gratuite. Les tarifs relevés :

| Fournisseur | Coût par image | Particularités |
| --- | --- | --- |
| Google Vertex AI Virtual Try-On | 0,060 USD | Région européenne possible, filigrane SynthID, données non utilisées pour l'entraînement, modèle déprécié le 14 septembre 2026 et retiré le 15 mars 2027, vêtements seuls |
| FASHN Try-On v1.6 | 0,075 USD | 5 à 17 s, un vêtement par appel, sorties conservées 3 jours, pas d'entraînement sans accord, pas de suppression |
| fal.ai (Kling Kolors) | ≈ 0,070 USD | Modèle déprécié ; conditions de conservation à vérifier |
| FASHN Try-On Max | 0,075 à 0,375 USD | 1 à 5 crédits selon le mode et la résolution (0,150 USD par défaut en 1K) ; prend en charge chaussures, chapeaux, sacs, bijoux |
| Google Gemini (Nano Banana) | ≈ 0,034 USD | Modèle généraliste, plusieurs vêtements en un appel, qualité d'essayage non garantie |

Points d'attention :

- **Un vêtement par appel** chez la plupart des fournisseurs : une tenue de trois pièces demande
  trois générations. Le code facture déjà un crédit par image générée.
- **Modération** : les fournisseurs refusent certaines images (personne non détectée, contenu
  inapproprié). Le message d'erreur doit rester explicite et aucun crédit ne doit être débité.
- **Conservation des photos** : ce sont des photos de personnes. Il faut vérifier les conditions de
  chaque fournisseur et privilégier une région européenne.
- **Latence** : de 5 à 17 secondes par appel, donc jusqu'à une minute pour une tenue complète.

### 4.2 Styliste

Le moteur à règles fonctionne sans service externe et suffit à un premier lancement. Un modèle de
langage améliore les réponses mais n'est pas indispensable. Le palier gratuit de Gemini peut
utiliser les contenus pour améliorer ses produits : il faut alors ne lui envoyer que des
métadonnées du dressing, jamais des photos.

### 4.3 Shopping

L'API eBay Browse est gratuite ; le revenu vient de l'affiliation (lien `itemAffiliateWebUrl`), dont
le taux dépend du programme eBay. L'adresse d'obtention du jeton OAuth reste à confirmer sur un
compte réel : la page de documentation était inaccessible pendant le développement.

### 4.4 Paiements

Sur le Web, Stripe Checkout convient. Sur mobile, la vente de crédits numériques passe en principe
par les achats intégrés des magasins d'applications (à confirmer avec les règles d'Apple et de
Google), d'où RevenueCat. Les offres payantes sont désactivées tant que les tarifs ne sont pas
validés.

### 4.5 E-mails

Sans SMTP, les courriels sont seulement journalisés. Il n'y a pas encore de vérification de
l'adresse e-mail à l'inscription, ce qui permet de créer plusieurs comptes pour profiter du quota
gratuit.

## 5. Modèle économique

Taux de change utilisé : 1 USD = 0,92 EUR.

| Fournisseur | Coût par crédit (EUR) |
| --- | --- |
| Gemini | 0,031 € |
| Vertex AI | 0,055 € |
| fal.ai | 0,064 € |
| FASHN v1.6 | 0,069 € |
| FASHN Max | 0,276 € |

**Offre gratuite (3 générations par mois).** Coût maximal par utilisateur actif : de 0,17 € à
0,83 € par mois. Mille utilisateurs gratuits qui consomment tout leur quota coûteraient de 170 € à
830 € par mois. Un plafond de dépense mensuel global (`tryon_monthly_spend_cap_cents`, 50 USD par
défaut, non désactivable) bloque tout appel payant au-delà, gratuit ou non ; il protège mais devra
être relevé au lancement.

**Premium (hypothèse : 7,99 € par mois, 40 générations).** Coût de revient de 2,21 € (Vertex) à
11,04 € (FASHN Max) si l'abonné consomme tout son quota. Avec les frais de paiement (environ
0,37 € par carte sur le Web, 15 à 30 % sur mobile), l'offre reste rentable pour un fournisseur à
0,10 € par image au plus, et devient déficitaire avec FASHN Max.

**Packs (hypothèses).** De 0,173 € à 0,299 € par crédit, contre 0,031 € à 0,276 € de coût. Ils sont
rentables avec Vertex, fal.ai, FASHN v1.6 et Gemini, mais pas avec FASHN Max.

**Règle proposée** : un crédit = une image générée ; le prix du crédit vaut au moins 2,5 fois le
coût mesuré, pour couvrir les échecs, les frais de paiement et le support. Avec Vertex, cela donne
environ 0,14 € par crédit, ce qui rend le pack de 75 crédits cohérent et celui de 10 crédits
généreux.

## 6. Risques

| Risque | Effet | Parade |
| --- | --- | --- |
| Coût de l'essayage par utilisateur | Marge négative si le quota est mal dimensionné | Plafond global, tarif fondé sur le coût réel, quota gratuit réduit |
| Abus du quota gratuit | Comptes multiples | Vérification de l'adresse e-mail, limitation par empreinte |
| Qualité de l'essayage | Déception, remboursement | Essais comparatifs sur un jeu de photos réelles avant ouverture |
| Dépendance à un fournisseur | Hausse de prix, arrêt du service (Vertex : 15 mars 2027) | Abstraction déjà en place, second fournisseur testé |
| Photos de personnes | Responsabilité, conformité | Région européenne, conservation courte, suppression, information claire |
| Contenu généré inapproprié | Retrait des stores, réputation | Modération chez le fournisseur, signalement, conditions d'utilisation |
| PGlite et stockage local | Une seule instance, pas de sauvegarde | PostgreSQL managé et stockage objet en production |
| Pas de file de tâches | Travaux perdus au redémarrage | File de tâches persistante |
| Comptes administrateurs | Accès non protégé | Double authentification, journal d'audit (déjà présent) |
| Nom commercial | Conflit de marque | Recherche à l'INPI avant dépôt ; « Dressia », « Cintre » et « Galbe » sont déjà pris, « Ourlet » et « Étoffe » restent à vérifier |

## 7. Conformité

À valider avec un juriste ; les points suivants sont des repères.

- **Base légale** : exécution du contrat pour le service, consentement pour les photos personnelles,
  l'analyse et le marketing, intérêt légitime pour les journaux techniques.
- **Données** : compte, photos de vêtements, photos de personnes, préférences, journaux d'usage,
  données de paiement (chez Stripe et RevenueCat, aucune carte n'est stockée).
- **Sous-traitants** : hébergeur, fournisseurs d'IA, eBay, Stripe, RevenueCat, SMTP. Transferts
  hors Union européenne à encadrer.
- **Droits** : export et suppression sont déjà en place ; durée de conservation des journaux à
  définir.
- **Analyse d'impact** : recommandée pour le traitement de photos de personnes à grande échelle.
- **Mineurs** : âge minimum et modération à prévoir.
- **Magasins d'applications** : étiquettes de confidentialité, classification d'âge, obligation de
  suppression de compte (déjà satisfaite), règles sur les achats intégrés.
- **IA** : les images d'essayage sont générées par IA et doivent être signalées comme telles ; les
  filigranes des fournisseurs (SynthID chez Google) aident à la traçabilité.

## 8. Décisions à prendre

1. **Nom commercial et statut juridique.** Le code utilise « Ourlet » ; le changer suppose de
   modifier `BRAND_NAME`, `app.json` et les identifiants d'application.
2. **Fournisseur d'essayage.** L'étude [`docs/ETUDE-FOURNISSEURS-ESSAYAGE.md`](ETUDE-FOURNISSEURS-ESSAYAGE.md)
   retient FASHN AI (Try-On Max pour la qualité, v1.6 pour la rapidité), avec Google Gemini sur
   Vertex en complément pour les tenues à plusieurs pièces. Vertex `virtual-try-on-001` est écarté
   (retiré le 15 mars 2027). À confirmer par un essai sur les mêmes photos.
3. **Tarifs et quotas.** Valider le prix du crédit à partir du coût mesuré, puis activer les offres
   payantes.
4. **Hébergement de production.** Région européenne, PostgreSQL managé, stockage objet.
5. **Styliste.** Démarrer avec les règles ; ajouter un modèle de langage seulement si les retours
   le demandent.
6. **Shopping.** Lancer eBay uniquement si l'affiliation rapporte suffisamment.
7. **Paiements.** Stripe sur le Web, achats intégrés sur mobile.

## 9. Calendrier

Hypothèse : un développeur à temps plein, décisions prises en semaine 1. À temps partiel, compter
deux à trois fois plus. La semaine du 28 décembre sert de tampon.

| Semaine | Dates | Objectif | Dépend de vous |
| --- | --- | --- | --- |
| S1 | 7–11 déc. 2026 | Décisions, statut juridique, ouverture des comptes (essayage, eBay, Stripe, RevenueCat, SMTP), hébergement, textes juridiques | Oui : nom, fournisseur, budget |
| S2 | 14–18 déc. | Essayage en bac à sable : branchement, tests sur 30 à 50 photos, coût, latence, qualité, conservation des images | Clé du fournisseur |
| S3 | 21–25 déc. | Courriels (SMTP, vérification d'adresse), styliste par modèle de langage, recherche eBay si décidé | Comptes ouverts |
| S4 | 4–8 janv. 2027 | Paiements : Stripe, RevenueCat, idempotence, remboursements, reçus ; tarifs et crédits | Validation des tarifs |
| S5 | 11–15 janv. | Application sur téléphones : builds iOS et Android, permissions, sauvegarde, partage, performances | Comptes développeurs |
| S6 | 18–22 janv. | Production : PostgreSQL managé, stockage objet, sauvegardes, domaine, file de tâches, supervision | Hébergement choisi |
| S7 | 25–29 janv. | Sécurité et conformité : audit, double authentification administrateur, rotation des secrets, analyse d'impact | Retour du juriste |
| S8 | 1–5 févr. | Qualité : classifieur (jeans, manteaux, accessoires), essayage à plusieurs vêtements, accessibilité | Jeu de photos annotées |
| S9 | 8–12 févr. | Bêta fermée (50 à 100 utilisateurs) : retours, anomalies, coûts réels par utilisateur | Recrutement |
| S10 | 15–19 févr. | Magasins d'applications : fiches, captures, classification d'âge, examen | Comptes développeurs |
| S11 | 22–26 févr. | Lancement public, communication, surveillance, support | Décision de lancer |
| S12 | 1–5 mars | Stabilisation, ajustement des quotas et des tarifs, bilan | — |

Jalons :

| Jalon | Date | Critère |
| --- | --- | --- |
| M1 | 18 déc. 2026 | Un essayage réel de bout en bout, coût mesuré |
| M2 | 8 janv. 2027 | Achat de crédits fonctionnel en bac à sable |
| M3 | 15 janv. | Application utilisable sur iPhone et Android |
| M4 | 22 janv. | Service déployé en production |
| M5 | 29 janv. | Audit et conformité validés |
| M6 | 12 févr. | Bêta fermée concluante |
| M7 | 26 févr. | Lancement public |

Chemin critique : décisions (S1) → compte fournisseur (S1) → essayage (S2) → tarifs (S3) →
paiements (S4) → builds et comptes magasins (S5) → examen des magasins (S10) → lancement (S11).
Les retards les plus probables viennent de l'examen des magasins, de la validation juridique et de
l'ouverture des comptes (Stripe, eBay).

## 10. Limites connues du prototype

- Base PGlite mono-processus, stockage sur disque local, pas de file de tâches persistante.
- Pas de vérification d'adresse e-mail, pas de double authentification administrateur.
- Classifieur limité à 10 catégories sur 12, avec des classes faibles.
- Aucun test sur téléphone réel, aucun test de charge.
- Intégrations externes non exercées : essayage, modèle de langage, eBay, Stripe, RevenueCat, SMTP.
- PostgreSQL et le stockage objet restent à valider en conditions réelles.
