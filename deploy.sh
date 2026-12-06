#!/bin/bash
# =============================================================================
# Script d'aide au déploiement DRESSIA sur Vercel + Supabase
# Usage : ./deploy.sh
# Ce script ne crée aucun compte, ne déploie rien, ne dépense rien.
# Il prépare, vérifie et guide l'utilisateur à travers chaque étape.
# =============================================================================

set -euo pipefail

RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
NC='\033[0m' # No Color

echo -e "${BLUE}====================================================================${NC}"
echo -e "${BLUE}  DRESSIA — Déploiement Vercel + Supabase (0 €)${NC}"
echo -e "${BLUE}====================================================================${NC}"
echo ""

# -----------------------------------------------------------------------------
# Vérification 1 : État du dépôt Git
# -----------------------------------------------------------------------------
echo -e "${YELLOW}[1/6] Vérification du dépôt Git...${NC}"

CURRENT_BRANCH=$(git branch --show-current 2>/dev/null || echo "inconnu")
LAST_COMMIT=$(git log --oneline -1 2>/dev/null || echo "inconnu")
GIT_STATUS=$(git status --short 2>/dev/null || echo "erreur")

echo "  Branche actuelle : $CURRENT_BRANCH"
echo "  Dernier commit   : $LAST_COMMIT"

if [ "$CURRENT_BRANCH" != "arena/94f1c0e1-dressia" ]; then
    echo -e "  ${RED}ATTENTION : vous n'êtes pas sur la branche arena/94f1c0e1-dressia${NC}"
fi

if [ -n "$GIT_STATUS" ]; then
    echo -e "  ${RED}ATTENTION : le dépôt contient des modifications non commitées${NC}"
    echo "$GIT_STATUS"
else
    echo -e "  ${GREEN}✓ Dépôt propre, rien à committer${NC}"
fi

echo ""

# -----------------------------------------------------------------------------
# Vérification 2 : Fichiers de déploiement présents
# -----------------------------------------------------------------------------
echo -e "${YELLOW}[2/6] Vérification des fichiers de déploiement...${NC}"

FILES_OK=true
for f in vercel.json apps/api/src/scripts/migrate.ts apps/api/src/db/migrations/0005_invitation_codes.sql apps/api/package.json; do
    if [ -f "$f" ]; then
        echo -e "  ${GREEN}✓ $f${NC}"
    else
        echo -e "  ${RED}✗ $f manquant${NC}"
        FILES_OK=false
    fi
done

if [ "$FILES_OK" = false ]; then
    echo -e "  ${RED}ERREUR : certains fichiers de déploiement sont manquants${NC}"
    exit 1
fi

echo ""

# -----------------------------------------------------------------------------
# Vérification 3 : Tests et TypeCheck
# -----------------------------------------------------------------------------
echo -e "${YELLOW}[3/6] Vérification des tests et TypeCheck...${NC}"

echo "  Exécution de npm run typecheck..."
if npm run typecheck > /tmp/dressia-typecheck.log 2>&1; then
    echo -e "  ${GREEN}✓ TypeCheck réussi${NC}"
else
    echo -e "  ${RED}✗ TypeCheck échoué${NC}"
    tail -20 /tmp/dressia-typecheck.log
    exit 1
fi

echo "  Exécution de npm test..."
if npm test > /tmp/dressia-tests.log 2>&1; then
    echo -e "  ${GREEN}✓ Tous les tests passent${NC}"
else
    echo -e "  ${RED}✗ Certains tests échouent${NC}"
    tail -30 /tmp/dressia-tests.log
    exit 1
fi

echo ""

# -----------------------------------------------------------------------------
# Vérification 4 : Génération des secrets
# -----------------------------------------------------------------------------
echo -e "${YELLOW}[4/6] Génération des secrets de production...${NC}"

JWT_SECRET=$(openssl rand -hex 32 2>/dev/null || python3 -c "import secrets; print(secrets.token_hex(32))" 2>/dev/null || echo "ERREUR_GENERATION")
ENCRYPTION_KEY=$(openssl rand -hex 32 2>/dev/null || python3 -c "import secrets; print(secrets.token_hex(32))" 2>/dev/null || echo "ERREUR_GENERATION")

echo "  JWT_SECRET     : $JWT_SECRET"
echo "  ENCRYPTION_KEY : $ENCRYPTION_KEY"
echo ""
echo -e "${BLUE}  Copiez ces valeurs dans les variables d'environnement Vercel :${NC}"
echo "    - JWT_SECRET     = $JWT_SECRET"
echo "    - APP_ENCRYPTION_KEY = $ENCRYPTION_KEY"
echo ""

# -----------------------------------------------------------------------------
# Vérification 5 : Résumé des étapes restantes
# -----------------------------------------------------------------------------
echo -e "${YELLOW}[5/6] Étapes restantes à effectuer manuellement...${NC}"

echo ""
echo -e "${BLUE}====================================================================${NC}"
echo -e "${BLUE}  ACTIONS REQUISES (votre intervention est nécessaire)${NC}"
echo -e "${BLUE}====================================================================${NC}"
echo ""
echo -e "  ${YELLOW}Étape A${NC} : Créer le projet Supabase"
echo -e "           1. Allez sur https://supabase.com"
echo -e "           2. Créez un projet « dressia-essai », région Paris (eu-west-3)"
echo -e "           3. Dans Settings > Database, copiez la Connection String (URI)"
echo -e "           4. Notez-la : DATABASE_URL=postgresql://postgres:<mdp>@db.xxx.supabase.co:5432/postgres"
echo ""
echo -e "  ${YELLOW}Étape B${NC} : Appliquer les migrations"
echo -e "           cd apps/api"
echo -e "           DATABASE_URL=\"<votre_connection_string>\" npm run db:migrate"
echo ""
echo -e "  ${YELLOW}Étape C${NC} : Configurer Vercel"
echo -e "           Dans le tableau de bord Vercel > Projet dressia-peach > Settings > Environment Variables :"
echo -e "             NODE_ENV=production"
echo -e "             DATABASE_URL=<votre_connection_string>"
echo -e "             JWT_SECRET=$JWT_SECRET"
echo -e "             APP_ENCRYPTION_KEY=$ENCRYPTION_KEY"
echo -e "             PUBLIC_BASE_URL=https://dressia-peach.vercel.app"
echo -e "             CORS_ORIGINS=https://dressia-peach.vercel.app"
echo -e "             ADMIN_EMAILS=<votre@email.fr>"
echo -e "             TRYON_FAKE_PROVIDER=1"
echo -e "             SIMULATED_TRYON=1"
echo ""
echo -e "  ${YELLOW}Étape D${NC} : Redéployer"
echo -e "           vercel --prod   (ou depuis le tableau de bord Vercel)"
echo ""
echo -e "  ${YELLOW}Étape E${NC} : Créer un code d'invitation"
echo -e "           Dans l'éditeur SQL de Supabase :"
echo -e "             INSERT INTO invitation_codes (code, email, expires_at)"
echo -e "             VALUES ('VOTRE_CODE', '<votre@email.fr>', NULL);"
echo ""

# -----------------------------------------------------------------------------
# Vérification 6 : Checklist finale
# -----------------------------------------------------------------------------
echo -e "${YELLOW}[6/6] Checklist avant déploiement public${NC}"

echo ""
echo -e "${BLUE}====================================================================${NC}"
echo -e "${BLUE}  CHECKLIST${NC}"
echo -e "${BLUE}====================================================================${NC}"
echo ""
echo -e "  [ ] Projet Supabase créé (région Paris ou Francfort)"
echo -e "  [ ] Migration exécutée (29 tables, base vide de comptes)"
echo -e "  [ ] Variables d'environnement configurées dans Vercel"
echo -e "  [ ] Code d'invitation créé dans Supabase"
echo -e "  [ ] Redéploiement déclenché (vercel --prod)"
echo -e "  [ ] Vérification : https://dressia-peach.vercel.app/api/v1/health"
echo -e "  [ ] Vérification : inscription avec code d'invitation"
echo -e "  [ ] Vérification : essayage simulé (bandeau « ESSAI SIMULÉ », 0,000 USD)"
echo ""

echo -e "${GREEN}====================================================================${NC}"
echo -e "${GREEN}  Le dépôt est prêt. Aucun frais engagé à ce stade.${NC}"
echo -e "${GREEN}====================================================================${NC}"
echo ""
