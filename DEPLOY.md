# Déploiement DRESSIA sur Vercel + Supabase

Lien public : https://dressia-peach.vercel.app (actuellement en 404 en attendant la base de données)

## Prérequis
- Un compte [Supabase](https://supabase.com) (gratuit, sans carte bancaire)
- Un compte [Vercel](https://vercel.com) (gratuit, sans carte bancaire)
- Le dépôt GitHub `ASALA77722/DRESSIA` déjà lié à Vercel (branche `arena/94f1c0e1-dressia`)

---

## Étape 1 — Créer le projet Supabase (5 minutes)

1. Allez sur [supabase.com](https://supabase.com) et créez un compte.
2. Créez un nouveau projet :
   - **Nom** : `dressia-essai`
   - **Région** : `Paris (eu-west-3)` ou `Francfort (eu-central-1)`
   - **Mot de passe base de données** : notez-le, vous en aurez besoin
3. Attendez que le projet soit prêt (quelques minutes).
4. Dans **Se connecter > Connection string** (ou **Settings > Database**), récupérez :
   - L'URI du **Transaction pooler** (port `6543`, compatible IPv4 pour Vercel) : `postgresql://postgres.<ref>:<password>@aws-0-eu-west-3.pooler.supabase.com:6543/postgres`
   - Cela sera votre `DATABASE_URL`
5. Dans **Storage**, créez un seau (**Bucket**) **privé** (Public bucket décoché) nommé `dressia-uploads`.
6. Dans **Settings > API**, notez `Project URL` (`SUPABASE_URL`) et la clé `service_role` (`SUPABASE_SERVICE_ROLE_KEY`, à garder strictement côté serveur dans Vercel).

---

## Étape 2 — Appliquer les migrations sur Supabase

Dans le répertoire `apps/api/`, exécutez :

```bash
cd apps/api
DATABASE_URL="postgresql://postgres:<VOTRE_MOT_DE_PASSE>@db.<ref>.supabase.co:5432/postgres" npm run db:migrate
```

Vous devriez voir :
```
[migrate] Application des migrations…
[migrate] Migrations appliquées.
[migrate] Insertion des données de référence…
[migrate] Données de référence insérées.
[migrate] Terminé.
```

**Ce que cela crée** : 29 tables, 5 migrations, 7 réglages, 8 indicateurs, 5 formules, 9 fournisseurs désactivés, 1 source shopping, et la table `invitation_codes`. **Aucun compte utilisateur n'est créé.** La base est vide de données personnelles.

---

## Étape 3 — Configurer les variables d'environnement Vercel

Dans le tableau de bord Vercel, allez sur votre projet `dressia-peach` > **Settings > Environment Variables**. Ajoutez chaque variable suivante (sélectionnez **Production**, **Preview**, **Development** pour toutes) :

| Variable | Valeur | Exemple |
|----------|--------|---------|
| `NODE_ENV` | `production` | `production` |
| `DATABASE_URL` | URI **Transaction pooler** Supabase (port `6543`) | `postgresql://postgres.<ref>:xxx@aws-0-eu-west-3.pooler.supabase.com:6543/postgres` |
| `JWT_SECRET` | 32+ caractères aléatoires | `a1b2c3d4e5f6...` (générez avec `openssl rand -hex 32`) |
| `APP_ENCRYPTION_KEY` | 64 caractères hexadécimaux | `a1b2c3d4...` (générez avec `openssl rand -hex 32`) |
| `PUBLIC_BASE_URL` | URL de votre projet | `https://dressia-peach.vercel.app` |
| `CORS_ORIGINS` | Votre URL | `https://dressia-peach.vercel.app` |
| `ADMIN_EMAILS` | Votre adresse e-mail | `votre@email.fr` |
| `BRAND_NAME` | Nom affiché | `Ourlet` |
| `TRYON_FAKE_PROVIDER` | `1` (pour mode simulation) | `1` |
| `SIMULATED_TRYON` | `1` (pour mode simulation en production) | `1` |
| `SMTP_URL` | (optionnel) Pour les e-mails réels | Laissez vide pour journalisation console uniquement |
| `STORAGE_DRIVER` | `supabase` (recommandé sur Vercel) | `supabase` |
| `SUPABASE_URL` | URL du projet Supabase | `https://<ref>.supabase.co` |
| `SUPABASE_SERVICE_ROLE_KEY` | Clé `service_role` Supabase (secrète) | `eyJ...` |
| `SUPABASE_STORAGE_BUCKET` | Nom du seau privé Supabase | `dressia-uploads` |

### Générer les secrets (exécutez dans votre terminal)

```bash
# JWT_SECRET et APP_ENCRYPTION_KEY
openssl rand -hex 32
```

Copiez le résultat dans les deux variables correspondantes.

### Notes importantes
- **Mode simulation** : avec `TRYON_FAKE_PROVIDER=1` et `SIMULATED_TRYON=1`, l'essayage est simulé localement, sans appel réseau, sans coût, avec bandeau « ESSAI SIMULÉ ».
- **Sans ces variables** : l'essayage répondra « indisponible » (503) car aucun fournisseur externe n'est configuré et le verrou de dépense est actif.
- **Stockage des photos** : par défaut local (disque Vercel éphémère). Pour un stockage persistant, configurez `SUPABASE_URL` et `SUPABASE_SERVICE_ROLE_KEY` et utilisez l'adaptateur `SupabaseStorage`.

---

## Étape 4 — Redéployer

Après avoir ajouté les variables, Vercel redéploie automatiquement. Vous pouvez aussi forcer un redéploiement :

```bash
vercel --prod
```

(ou depuis le tableau de bord Vercel : **Deployments > Redeploy**)

---

## Étape 5 — Vérifier le déploiement

Ouvrez https://dressia-peach.vercel.app et testez :

1. **Santé** : `https://dressia-peach.vercel.app/api/v1/health`
   - Doit répondre `200` avec `tryonSimulated: true` (si mode simulation activé)
2. **Inscription** : créez un compte avec le code d'invitation
3. **Code d'invitation** : l'administrateur doit d'abord créer un code dans la base (ou directement via SQL) — aucun code par défaut n'est inséré
4. **Essayage** : avec mode simulation, bandeau « ESSAI SIMULÉ », coût 0,000 USD

---

## Étape 6 — Créer le premier administrateur et un code d'invitation

Aucun code d'invitation n'est créé par défaut (sécurité). Pour en créer un :

### Option A : Via l'interface Supabase
Dans l'éditeur SQL de Supabase, exécutez :

```sql
INSERT INTO invitation_codes (code, email, expires_at)
VALUES ('VOTRE_CODE_SECRET', 'votre@email.fr', NULL);
```

### Option B : Via l'API (si vous avez un accès admin)
Une fois qu'un administrateur existe, il peut créer des codes depuis l'interface d'administration.

Le premier compte inscrit avec le code `votre@email.fr` deviendra automatiquement administrateur si son e-mail est dans `ADMIN_EMAILS`.

---

## Dépannage

| Problème | Cause probable | Solution |
|----------|---------------|----------|
| 404 sur `/` | Pas de build statique ou `WEB_DIST` manquant | Vérifiez que l'export Web est dans le dossier attendu par `vercel.json` |
| 503 sur `/tryon` | Aucun fournisseur activé ou verrou de dépense | Vérifiez `SIMULATED_TRYON=1` et `TRYON_FAKE_PROVIDER=1` |
| Erreur de connexion base | `DATABASE_URL` incorrect | Vérifiez la connection string dans Supabase Settings > Database |
| Inscription refusée | Aucun code d'invitation valide | Créez un code dans Supabase (voir Étape 6) |

---

## Coûts

- **Vercel Hobby** : 0 € (usage personnel non commercial)
- **Supabase Free** : 0 € (500 Mo BD, 1 Go stockage, 5 Go egress/mois)
- **Aucune carte bancaire requise**

---

## Fichiers modifiés dans ce déploiement

22 fichiers : configuration, point d'entrée serverless, migration, stockage Supabase, code d'invitation, compression Web, nettoyage des journaux, tests.

Aucune donnée personnelle n'a été transférée. La base Supabase est vide au démarrage.
