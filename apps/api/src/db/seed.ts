import type { Db } from './client';
import { appSettings, featureFlags, invitationCodes, plans, providerConfigs, shoppingSources } from './schema';

/**
 * Données de référence insérées au démarrage (idempotent).
 * Les tarifs sont des HYPOTHÈSES commerciales à tester : ils sont modifiables depuis l'administration.
 */
export async function seedDatabase(db: Db): Promise<void> {
  await db
    .insert(plans)
    .values([
      {
        id: 'free',
        name: 'Gratuit',
        kind: 'free',
        priceCents: 0,
        currency: 'EUR',
        credits: 0,
        monthlyGenerations: 3,
        features: [
          'Dressing personnel illimité',
          'Accès au shopping et styliste à règles',
          '3 essayages gratuits offerts au total (une seule fois)',
        ],
        isHypothesis: false,
        sortOrder: 0,
      },
      {
        id: 'premium_monthly',
        name: 'Premium',
        kind: 'subscription',
        priceCents: 799,
        currency: 'EUR',
        interval: 'month',
        credits: 0,
        monthlyGenerations: 40,
        features: [
          '40 générations mensuelles (Standard)',
          'Historique étendu',
          'Suggestions personnalisées',
          'Styliste IA avancé',
        ],
        // Désactivée tant que la rentabilité n’est pas validée par l’administrateur.
        isActive: false,
        isHypothesis: true,
        sortOrder: 4,
      },
      {
        id: 'pack_10',
        name: 'Pack Découverte · 10 crédits',
        kind: 'pack',
        priceCents: 199,
        currency: 'EUR',
        credits: 10,
        features: [
          '10 essayages standard (0,20 € / essayage)',
          'Paiement unique, sans abonnement',
          'Crédits sans date d’expiration',
        ],
        isActive: false,
        isHypothesis: true,
        sortOrder: 1,
      },
      {
        id: 'pack_30',
        name: 'Pack Garde-robe · 30 crédits',
        kind: 'pack',
        priceCents: 499,
        currency: 'EUR',
        credits: 30,
        features: [
          '30 essayages standard (0,17 € / essayage)',
          'Paiement unique, sans abonnement',
          'Crédits sans date d’expiration',
        ],
        isActive: false,
        isHypothesis: true,
        sortOrder: 2,
      },
      {
        id: 'pack_75',
        name: 'Pack Atelier · 75 crédits',
        kind: 'pack',
        priceCents: 1199,
        currency: 'EUR',
        credits: 75,
        features: [
          '75 essayages standard (0,16 € / essayage · meilleur prix)',
          'Paiement unique, sans abonnement',
          'Crédits sans date d’expiration',
        ],
        isActive: false,
        isHypothesis: true,
        sortOrder: 3,
      },
    ])
    .onConflictDoNothing();

  await db
    .insert(featureFlags)
    .values([
      { key: 'tryon', enabled: true, description: 'Essayage virtuel IA' },
      { key: 'stylist_rules', enabled: true, description: 'Styliste — moteur local à règles' },
      { key: 'stylist_llm', enabled: true, description: 'Styliste — modèles de langage (si un fournisseur est configuré)' },
      { key: 'shopping', enabled: true, description: 'Shopping intelligent' },
      { key: 'photo_search', enabled: true, description: 'Recherche par photographie' },
      { key: 'outfit_suggestions', enabled: true, description: 'Suggestions de tenues' },
      { key: 'recommendations', enabled: true, description: 'Recommandations personnalisées' },
      { key: 'billing', enabled: true, description: 'Crédits, abonnements et achats intégrés' },
    ])
    .onConflictDoNothing();

  await db
    .insert(appSettings)
    .values([
      { key: 'free_monthly_generations', value: 3 },
      { key: 'premium_monthly_generations', value: 40 },
      { key: 'credits_per_generation', value: 1 },
      { key: 'free_monthly_budget_cents', value: 5000 },
      // Plafond de dépense mensuel de tous les essayages, toutes offres confondues (50 USD par défaut).
      { key: 'tryon_monthly_spend_cap_cents', value: 5000 },
      { key: 'usd_to_eur', value: 0.92 },
      // Verrou de dépense : tant qu'il vaut vrai, aucun appel n'est envoyé à un fournisseur d'essayage.
      { key: 'tryon_spend_lock', value: true },
    ])
    .onConflictDoNothing();

  // Fournisseurs d'essayage : désactivés tant qu'aucune clé n'est configurée, et verrou de dépense actif.
  // Les coûts ne sont pas saisis ici : ils sont calculés à partir des grilles tarifaires du catalogue
  // (`modules/tryon/providers/pricing.ts`, relevés du 4 décembre 2026). `costPerGenerationCents` reste nul,
  // sauf si l'administrateur force un coût différent.
  await db
    .insert(providerConfigs)
    .values([
      {
        kind: 'tryon',
        provider: 'fashn',
        isEnabled: false,
        isDefault: false,
        config: { model: 'tryon-v1.6', mode: 'quality', moderationLevel: 'permissive', outputFormat: 'jpeg' },
        costPerGenerationCents: null,
        currency: 'USD',
        dataRetention:
          'Entrées base64 supprimées après traitement ; sorties base64 disponibles 60 min ; journal des requêtes conservé (sans images).',
        trainsOnData: false,
        notes: 'FASHN Try-On v1.6 (Stable · mode quality) : 1 crédit par image, 0,075 USD à l’unité. Sert pour les 3 essais gratuits et le mode Standard.',
      },
      {
        kind: 'tryon',
        provider: 'fashn-max',
        isEnabled: false,
        isDefault: true,
        config: { model: 'tryon-max', generationMode: 'balanced', resolution: '1k', outputFormat: 'jpeg' },
        costPerGenerationCents: null,
        currency: 'USD',
        dataRetention: 'Identique à FASHN v1.6 (voir documentation FASHN).',
        trainsOnData: false,
        notes: 'FASHN Try-On Max (Meilleur fournisseur · par défaut) : 1 à 5 crédits selon mode et résolution (2K Quality = le meilleur réalisme). Prend en charge vêtements, chaussures, chapeaux, sacs et bijoux.',
      },
      {
        kind: 'tryon',
        provider: 'gemini-vertex',
        isEnabled: false,
        config: { model: 'gemini-3.1-flash-image', location: 'eu', imageSize: '1K' },
        costPerGenerationCents: null,
        currency: 'USD',
        dataRetention: 'Compte Google Cloud payant : contenu non utilisé pour l’entraînement ; multi-région UE disponible ; filigrane SynthID.',
        trainsOnData: false,
        notes: 'Google Gemini sur Vertex AI : plusieurs vêtements en un seul appel. Modèles acceptés : gemini-3.1-flash-image (UE possible), gemini-nano-banana-2.1 et gemini-3-pro-image (global uniquement).',
      },
      {
        kind: 'tryon',
        provider: 'gemini',
        isEnabled: false,
        config: { model: 'gemini-nano-banana-2.1', location: 'global', imageSize: '1K' },
        costPerGenerationCents: null,
        currency: 'USD',
        dataRetention: 'Palier payant requis : le contenu n’est pas utilisé pour améliorer les produits Google. Emplacement global : pas de résidence garantie.',
        trainsOnData: false,
        notes: 'API Gemini Developer (AI Studio) : plusieurs vêtements en un seul appel. Mêmes modèles que sur Vertex AI.',
      },
      {
        kind: 'tryon',
        provider: 'fal',
        isEnabled: false,
        config: { model: 'fal-ai/fashn/tryon/v1.6', priceUsd: 0.075 },
        costPerGenerationCents: null,
        currency: 'USD',
        dataRetention: 'À vérifier dans les conditions fal.ai avant activation ; conservation des charges utiles désactivée (X-Fal-Store-IO: 0).',
        trainsOnData: false,
        notes: 'FASHN Try-On v1.6 via la file d’attente fal.ai : prix par image à confirmer sur la page du modèle.',
      },
      {
        kind: 'tryon',
        provider: 'vertex',
        isEnabled: false,
        config: { model: 'virtual-try-on-001', location: 'us-central1' },
        costPerGenerationCents: null,
        currency: 'USD',
        dataRetention: 'Données non utilisées pour l’entraînement ; région UE disponible ; filigrane SynthID.',
        trainsOnData: false,
        notes: 'Ancien modèle Google Virtual Try-On : déprécié le 14 septembre 2026, retiré le 15 mars 2027. Ne peut plus être activé.',
      },
      {
        kind: 'tryon',
        provider: 'fake',
        isEnabled: false,
        isDefault: false,
        config: { model: 'fake-local' },
        // Aucun coût forcé : la fiche du catalogue porte déjà « aucun coût : traitement local ».
        currency: 'USD',
        dataRetention: 'Aucune : traitement local, aucune image envoyée à un tiers.',
        trainsOnData: false,
        notes:
          'Outil de test : compose la photo de la personne et celle du vêtement, sans réseau ni coût, avec un bandeau « ESSAI SIMULÉ ». Exige la variable TRYON_FAKE_PROVIDER=1 (sans effet en production) ; ne peut jamais servir de repli.',
      },
      {
        kind: 'llm',
        provider: 'gemini',
        isEnabled: false,
        config: { model: 'gemini-4-hydrogen' },
        costPerGenerationCents: 0,
        currency: 'USD',
        dataRetention: 'Palier gratuit : le contenu peut être utilisé par Google pour améliorer ses produits.',
        trainsOnData: true,
        notes: 'Gemini 4 Hydrogen (texte uniquement) : 1,50 USD par million de jetons en entrée, 7,50 USD en sortie en palier payant ; 0 en palier gratuit, où le contenu peut améliorer les produits Google. À réserver aux métadonnées du dressing, jamais aux photos.',
      },
      {
        kind: 'llm',
        provider: 'openai-compatible',
        isEnabled: false,
        config: { model: 'openai/gpt-oss-120b', baseUrl: 'https://api.groq.com/openai/v1' },
        costPerGenerationCents: 0,
        currency: 'USD',
        dataRetention: 'Selon le fournisseur (Groq, Mistral, OpenAI…). À renseigner avant activation.',
        trainsOnData: false,
        notes: 'API compatible OpenAI : Groq (palier gratuit), Mistral, OpenAI, OpenRouter… Renseigner l’URL de base et le modèle.',
      },
    ])
    .onConflictDoNothing();

  // Sources shopping : aucune source active par défaut (aucun produit inventé).
  // La cible de conflit (kind, name) s'appuie sur la contrainte d'unicité du schéma : sans elle, l'identifiant
  // aléatoire de la source ne peut jamais entrer en conflit et chaque démarrage ajoutait un doublon.
  await db
    .insert(shoppingSources)
    .values([
      {
        name: 'eBay Browse API',
        kind: 'ebay',
        isEnabled: false,
        config: { marketplace: 'EBAY_FR' },
        status: 'never_synced',
      },
    ])
    .onConflictDoNothing({ target: [shoppingSources.kind, shoppingSources.name] });

  // Aucun code d'invitation par défaut n'est inséré. L'administrateur crée les codes
  // depuis l'administration (ou directement en base) avant d'ouvrir le lien public.
  // Aucun code n'est exposé ici : rien n'apparaît dans le frontend ni dans les journaux.
}
