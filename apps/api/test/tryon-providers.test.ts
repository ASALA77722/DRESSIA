import { describe, expect, it } from 'vitest';
import { secretFingerprint } from '../src/lib/crypto';
import { ProviderError } from '../src/lib/errors';
import { looksLikeSecretKey, redactText, sanitizeObject } from '../src/lib/redact';
import { TRYON_CATALOG, tryOnEntry } from '../src/modules/tryon/providers/catalog';
import { buildFashnInputs, fashnCapabilities, FASHN_MAX_MODEL, FASHN_V16_MODEL } from '../src/modules/tryon/providers/fashn';
import { FAL_FASHN_MODEL, FalTryOnProvider } from '../src/modules/tryon/providers/fal';
import { closestAspectRatio, pickFinalImage, readGeminiUsage } from '../src/modules/tryon/providers/gemini';
import { parseServiceAccount, vertexHost } from '../src/modules/tryon/providers/google-auth';
import { fashnCallCost, geminiActualCost, geminiEstimatedCost, geminiModel, roundCostCents } from '../src/modules/tryon/providers/pricing';
import type { TryOnRequest } from '../src/modules/tryon/providers/types';
import { parseRouting } from '../src/modules/tryon/routing';

const request = (slot: TryOnRequest['garments'][number]['slot'] = 'top'): TryOnRequest => ({
  personImage: Buffer.from('person'),
  personMimeType: 'image/jpeg',
  garments: [{ image: Buffer.from('garment'), mimeType: 'image/png', slot, name: 'Pièce' }],
});

describe('FASHN : paramètres et coûts', () => {
  it('n’envoie que les paramètres documentés de Try-On v1.6', () => {
    const inputs = buildFashnInputs(FASHN_V16_MODEL, request('top'), {});
    expect(Object.keys(inputs).sort()).toEqual(
      [
        'category',
        'garment_image',
        'garment_photo_type',
        'mode',
        'model_image',
        'moderation_level',
        'num_samples',
        'output_format',
        'return_base64',
        'segmentation_free',
      ].sort()
    );
    expect(inputs.category).toBe('tops');
    expect(inputs.moderation_level).toBe('permissive');
    expect(inputs.return_base64).toBe(true);
    expect(inputs.num_samples).toBe(1);
    expect(buildFashnInputs(FASHN_V16_MODEL, request('bottom'), {}).category).toBe('bottoms');
    expect(buildFashnInputs(FASHN_V16_MODEL, request('dress'), {}).category).toBe('one-pieces');
  });

  it('n’envoie que les paramètres documentés de Try-On Max', () => {
    const inputs = buildFashnInputs(FASHN_MAX_MODEL, request('shoes'), {});
    expect(Object.keys(inputs).sort()).toEqual(['model_image', 'num_images', 'output_format', 'product_image', 'resolution', 'return_base64'].sort());
    expect(inputs).not.toHaveProperty('moderation_level');
    expect(inputs).not.toHaveProperty('garment_image');
    // Mode omis = « balanced » côté FASHN : on ne l'envoie que s'il est configuré.
    expect(inputs).not.toHaveProperty('generation_mode');
    expect(inputs.resolution).toBe('1k');

    const configured = buildFashnInputs(FASHN_MAX_MODEL, request('shoes'), { generationMode: 'quality', resolution: '4k', seed: 42 });
    expect(configured.generation_mode).toBe('quality');
    expect(configured.resolution).toBe('4k');
    expect(configured.seed).toBe(42);
  });

  it('refuse un réglage FASHN invalide', () => {
    expect(() => buildFashnInputs(FASHN_V16_MODEL, request(), { mode: 'turbo' })).toThrow(ProviderError);
    expect(() => buildFashnInputs(FASHN_V16_MODEL, request(), { seed: -1 })).toThrow(ProviderError);
    expect(() => buildFashnInputs(FASHN_MAX_MODEL, request(), { resolution: '8k' })).toThrow(ProviderError);
  });

  it('annonce les pièces acceptées selon le modèle', () => {
    expect(fashnCapabilities(FASHN_V16_MODEL).supportedSlots).not.toContain('shoes');
    expect(fashnCapabilities(FASHN_MAX_MODEL).supportedSlots).toContain('shoes');
    expect(fashnCapabilities(FASHN_MAX_MODEL).multiGarment).toBe(false);
  });

  it('calcule le coût à partir des crédits réellement consommés', () => {
    expect(fashnCallCost(FASHN_V16_MODEL, {}).usd).toBe(0.075);
    expect(fashnCallCost(FASHN_MAX_MODEL, {}).usd).toBe(0.15);
    expect(fashnCallCost(FASHN_MAX_MODEL, { generationMode: 'fast', resolution: '1k' }).usd).toBe(0.075);
    expect(fashnCallCost(FASHN_MAX_MODEL, { generationMode: 'quality', resolution: '4k' }).usd).toBe(0.375);
    expect(fashnCallCost(FASHN_V16_MODEL, {}, 2)).toMatchObject({ usd: 0.15, credits: 2 });
    // Palier d'abonnement : 0,0600 USD par crédit.
    expect(fashnCallCost(FASHN_V16_MODEL, { creditPriceUsd: 0.06 }).usd).toBe(0.06);
    // Une tenue de trois pièces en v1.6 = trois appels.
    expect(roundCostCents(3 * fashnCallCost(FASHN_V16_MODEL, {}).usd * 100)).toBe(22.5);
  });
});

describe('Google Gemini : modèles, coûts et réponse', () => {
  it('n’accepte que des modèles encore pris en charge', () => {
    expect(geminiModel('gemini-3.1-flash-image')?.regions).toEqual(['global', 'us', 'eu']);
    expect(geminiModel('gemini-nano-banana-2.1')?.regions).toEqual(['global']);
    expect(geminiModel('virtual-try-on-001')).toBeNull();
    expect(geminiModel('gemini-2.5-flash-image')).toBeNull();
  });

  it('estime le coût selon le nombre d’images envoyées', () => {
    const spec = geminiModel('gemini-3.1-flash-image')!;
    // Deux images (une personne + un vêtement), 1K, emplacement global :
    // (2 × 1 120 + 150) × 0,50 USD/M + 1 120 × 60 USD/M.
    expect(geminiEstimatedCost(spec, { location: 'global', imageSize: '1K' }, 2).usd).toBeCloseTo(0.068395, 6);
    // Quatre images (une personne + trois vêtements) : le coût d'entrée suit le nombre de pièces.
    expect(geminiEstimatedCost(spec, { location: 'global', imageSize: '1K' }, 4).usd).toBeCloseTo(0.069515, 6);
    // Multi-région UE : tarifs non globaux.
    expect(geminiEstimatedCost(spec, { location: 'eu', imageSize: '1K' }, 2).usd).toBe(0.075235);
  });

  it('calcule le coût réel à partir de usageMetadata', () => {
    const spec = geminiModel('gemini-nano-banana-2.1')!;
    const cost = geminiActualCost(spec, { location: 'global', imageSize: '1K' }, { tokensIn: 4000, tokensOut: 1300, thoughtsTokens: 200, imageTokens: 1120 });
    // 4 000 × 1,50 + 1 120 × 30 + (180 + 200) × 7,50, le tout par million de jetons.
    expect(cost.usd).toBeCloseTo(0.04245, 6);
    // Sans détail par modalité, les jetons d'image sont déduits de la résolution demandée.
    const fallback = geminiActualCost(spec, { location: 'global', imageSize: '2K' }, { tokensIn: 4000, tokensOut: 1680 });
    expect(fallback.usd).toBeCloseTo(0.006 + 0.0504, 6);
  });

  it('ignore les images intermédiaires du raisonnement', () => {
    const data = {
      candidates: [
        {
          content: {
            parts: [
              { thought: true, inlineData: { mimeType: 'image/png', data: 'essai' } },
              { text: 'voici' },
              { inlineData: { mimeType: 'image/png', data: 'finale' } },
            ],
          },
        },
      ],
    };
    expect(pickFinalImage(data)).toEqual({ data: 'finale', mimeType: 'image/png' });
    expect(pickFinalImage({ candidates: [{ content: { parts: [{ thought: true, inlineData: { data: 'essai' } }] } }] })).toBeNull();
    expect(pickFinalImage({})).toBeNull();
  });

  it('lit la consommation et choisit le format d’image', () => {
    expect(
      readGeminiUsage({
        usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 20, thoughtsTokenCount: 3, candidatesTokensDetails: [{ modality: 'IMAGE', tokenCount: 15 }] },
      })
    ).toEqual({ tokensIn: 10, tokensOut: 20, thoughtsTokens: 3, imageTokens: 15 });
    expect(readGeminiUsage({})).toBeUndefined();
    expect(closestAspectRatio(240, 320)).toBe('3:4');
    expect(closestAspectRatio(300, 600)).toBe('9:16');
    expect(closestAspectRatio(1920, 1080)).toBe('16:9');
  });

  it('valide le compte de service et choisit l’hôte Vertex', () => {
    expect(() => parseServiceAccount('pas du JSON')).toThrow(ProviderError);
    expect(() => parseServiceAccount('{"client_email":"a@b.c"}')).toThrow(ProviderError);
    expect(parseServiceAccount('{"client_email":"a@b.c","private_key":"cle"}').client_email).toBe('a@b.c');
    expect(vertexHost('global')).toBe('https://aiplatform.googleapis.com');
    expect(vertexHost('eu')).toBe('https://aiplatform.eu.rep.googleapis.com');
    expect(vertexHost('us')).toBe('https://aiplatform.us.rep.googleapis.com');
  });
});

describe('catalogue des fournisseurs', () => {
  it('décrit chaque fournisseur sans doublon et construit l’adaptateur correspondant', () => {
    const ids = TRYON_CATALOG.map((e) => e.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const entry of TRYON_CATALOG) {
      expect(entry.create().id).toBe(entry.id);
      expect(entry.docsUrl).toMatch(/^https:\/\//);
      expect(entry.models.length).toBeGreaterThan(0);
      // Un fournisseur externe actif exige une variable d'environnement pour sa clé ; le faux fournisseur local n'en a pas.
      if (entry.status === 'active' && !entry.localOnly) expect(entry.secretEnv).toBeTruthy();
    }
    expect(tryOnEntry('inconnu')).toBeNull();
  });

  it('réserve le faux fournisseur aux tests : local, sans coût, indisponible par défaut', () => {
    const fake = tryOnEntry('fake')!;
    expect(fake.localOnly).toBe(true);
    expect(fake.estimateCost({}, 2)!.usd).toBe(0);
    expect(fake.actualCost({}, undefined)).toEqual({ cost: { usd: 0, basis: expect.stringContaining('local') }, certain: true });
    expect(fake.create().capabilities.supportedSlots).toEqual(['top', 'bottom', 'dress', 'outerwear']);
    // Sans TRYON_FAKE_PROVIDER=1, ou en production, il n'est jamais disponible.
    const available = fake.available!;
    expect(available({ allowFakeTryOn: false, isProduction: false } as never)).toBe(false);
    expect(available({ allowFakeTryOn: true, isProduction: true } as never)).toBe(false);
    expect(available({ allowFakeTryOn: true, isProduction: false } as never)).toBe(true);
  });

  it('retire l’ancien modèle Google Virtual Try-On', () => {
    const vertex = tryOnEntry('vertex')!;
    expect(vertex.status).toBe('retired');
    expect(vertex.retiredReason).toContain('2027');
    for (const id of ['gemini', 'gemini-vertex']) {
      const entry = tryOnEntry(id)!;
      expect(entry.status).toBe('active');
      expect(entry.models).not.toContain('virtual-try-on-001');
      expect(entry.blockedModels['virtual-try-on-001']).toContain('2027');
    }
  });

  it('interdit les modèles dépréciés', () => {
    expect(tryOnEntry('fal')!.blockedModels['fal-ai/kling/v1-5/kolors-virtual-try-on']).toContain('déprécié');
    expect(tryOnEntry('fashn')!.models).toEqual(['tryon-v1.6', 'tryon-max']);
  });
});

describe('protection des secrets et routage', () => {
  it('remplace les secrets, jetons et images dans les textes journalisés', () => {
    const key = 'fashn-live-0123456789abcdef0123456789abcdef';
    expect(redactText(`Clé ${key} refusée`, [key])).toBe('Clé *** refusée');
    expect(redactText(`Clé ${key} refusée`)).not.toContain(key);
    expect(redactText('Authorization: Bearer abcdefghijklmnop')).toContain('Bearer ***');
    expect(redactText('data:image/jpeg;base64,/9j/4AAQSkZJRg==')).toBe('data:<image>;base64,***');
    expect(redactText('{"private_key":"-----BEGIN PRIVATE KEY-----\\nabc"}')).toBe('{"private_key":"***"}');
    expect(redactText('https://x.test/?api_key=abcdefghijklmnop')).toContain('api_key=***');
  });

  it('masque les champs sensibles d’un objet', () => {
    const out = sanitizeObject({ secret: 'abc', apiKey: 'def', nested: { access_token: 'ghi', label: 'ok' }, list: ['data:image/png;base64,AAAA'] }) as Record<string, unknown>;
    expect(out.secret).toBe('***');
    expect(out.apiKey).toBe('***');
    expect((out.nested as Record<string, unknown>).access_token).toBe('***');
    expect((out.nested as Record<string, unknown>).label).toBe('ok');
    expect((out.list as string[])[0]).toBe('data:<image>;base64,***');
    expect(looksLikeSecretKey('creditPriceUsd')).toBe(false);
    expect(looksLikeSecretKey('apiKey')).toBe(true);
    expect(looksLikeSecretKey('client_secret')).toBe(true);
  });

  it('ne renvoie qu’une empreinte non réversible du secret', () => {
    const key = 'sk-secret-value';
    const fingerprint = secretFingerprint(key);
    expect(fingerprint).toMatch(/^sha256:[0-9a-f]{8}$/);
    expect(fingerprint).not.toContain('sk-s');
    expect(secretFingerprint(key)).toBe(fingerprint);
    expect(secretFingerprint('sk-secret-valuE')).not.toBe(fingerprint);
  });

  it('nettoie une politique de routage invalide', () => {
    expect(parseRouting(undefined)).toEqual({ multiGarment: null, fallbacks: [] });
    expect(parseRouting({ multiGarment: 'gemini', fallbacks: ['fashn', 'fashn', 'x'.repeat(80), 3] })).toEqual({ multiGarment: 'gemini', fallbacks: ['fashn'] });
    expect(parseRouting({ multiGarment: '../etc', fallbacks: 'fashn' })).toEqual({ multiGarment: null, fallbacks: [] });
  });
});

describe('fal.ai : paramètres et coût', () => {
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  const provider = new FalTryOnProvider('https://queue.test');
  const submit = (extra: Record<string, unknown> = {}) =>
    json({
      request_id: 'req-1',
      status_url: 'https://queue.test/status/req-1',
      response_url: 'https://queue.test/result/req-1',
      ...extra,
    });

  it('envoie les champs du schéma OpenAPI de FASHN v1.6 et lit images[0].url', async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    const result = await provider.generate(request('bottom'), {
      secret: 'fal-key',
      config: { priceUsd: 0.075, seed: 42 },
      pollIntervalMs: 1,
      fetchImpl: async (url, init) => {
        calls.push({ url, init });
        if (url === `https://queue.test/${FAL_FASHN_MODEL}`) return submit();
        if (url === 'https://queue.test/status/req-1') return json({ status: 'COMPLETED' });
        if (url === 'https://queue.test/result/req-1') return json({ images: [{ url: 'data:image/jpeg;base64,aW1hZ2U=' }] });
        throw new Error(`URL inattendue : ${url}`);
      },
    });
    const body = JSON.parse(String(calls[0]!.init?.body)) as Record<string, unknown>;
    // Schéma : https://fal.ai/api/openapi/queue/openapi.json?endpoint_id=fal-ai/fashn/tryon/v1.6
    expect(Object.keys(body).sort()).toEqual(['category', 'garment_image', 'mode', 'model_image', 'output_format', 'seed']);
    expect(body.category).toBe('bottoms');
    expect(body.mode).toBe('balanced');
    expect(body.output_format).toBe('jpeg');
    expect(body.seed).toBe(42);
    expect(body.model_image).toBe(`data:image/jpeg;base64,${Buffer.from('person').toString('base64')}`);
    expect(body.garment_image).toBe(`data:image/png;base64,${Buffer.from('garment').toString('base64')}`);
    expect((calls[0]!.init?.headers as Record<string, string>)['X-Fal-Store-IO']).toBe('0');
    expect(result.image.toString()).toBe('image');
    expect(result.mimeType).toBe('image/jpeg');
    expect(result.model).toBe(FAL_FASHN_MODEL);
    expect(result.providerJobId).toBe('req-1');
  });

  it('n’envoie pas de graine lorsqu’aucune n’est configurée et refuse les réglages invalides', async () => {
    const bodies: Array<Record<string, unknown>> = [];
    const ctx = {
      secret: 'fal-key',
      config: { priceUsd: 0.075 },
      pollIntervalMs: 1,
      fetchImpl: async (url: string, init?: RequestInit) => {
        if (url === `https://queue.test/${FAL_FASHN_MODEL}`) {
          bodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
          return submit();
        }
        if (url === 'https://queue.test/status/req-1') return json({ status: 'COMPLETED' });
        return json({ images: [{ url: 'data:image/jpeg;base64,aW1hZ2U=' }] });
      },
    };
    await provider.generate(request('dress'), ctx);
    expect(bodies[0]).not.toHaveProperty('seed');
    expect(bodies[0]!.category).toBe('one-pieces');
    await expect(provider.generate(request(), { ...ctx, config: { mode: 'turbo' } })).rejects.toBeInstanceOf(ProviderError);
    await expect(provider.generate(request(), { ...ctx, config: { seed: -1 } })).rejects.toBeInstanceOf(ProviderError);
    await expect(provider.generate(request(), { ...ctx, config: { model: 'fal-ai/kling/v1-5/kolors-virtual-try-on' } })).rejects.toBeInstanceOf(ProviderError);
  });

  it('signale un coût possible non vérifié lorsque la génération est interrompue', async () => {
    const err = await provider
      .generate(request(), {
        secret: 'fal-key',
        config: { priceUsd: 0.075 },
        pollIntervalMs: 1,
        fetchImpl: async (url) => {
          if (url === `https://queue.test/${FAL_FASHN_MODEL}`) return submit();
          throw new TypeError('réseau coupé');
        },
      })
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ProviderError);
    expect((err as ProviderError).cost).toEqual({ usd: 0.075, certain: false });
  });

  it('enregistre le prix publié comme coût non vérifié', () => {
    const actual = tryOnEntry('fal')!.actualCost({ priceUsd: 0.075 }, undefined);
    expect(actual).not.toBeNull();
    expect(actual!.cost.usd).toBe(0.075);
    expect(actual!.certain).toBe(false);
    expect(actual!.cost.basis).toContain('non vérifié');
  });
});
