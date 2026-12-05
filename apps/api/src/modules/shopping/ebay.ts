import { ProviderError } from '../../lib/errors';

export interface EbayCredentials {
  clientId: string;
  clientSecret: string;
  marketplace: string;
}

export interface EbayItemSummary {
  itemId: string;
  title: string;
  image?: { imageUrl?: string };
  itemWebUrl?: string;
  itemAffiliateWebUrl?: string;
  price?: { value?: string; currency?: string };
  marketingPrice?: { originalPrice?: { value?: string; currency?: string } };
  seller?: { username?: string; feedbackPercentage?: string; feedbackScore?: number };
  categories?: Array<{ categoryId?: string; categoryName?: string }>;
  condition?: string;
  buyingOptions?: string[];
  epid?: string;
  itemEndDate?: string;
  shippingOptions?: Array<{
    shippingCost?: { value?: string; currency?: string };
    shippingCostType?: string;
    guaranteedDelivery?: boolean;
  }>;
}

export interface EbaySearchResponse {
  total?: number;
  limit?: number;
  offset?: number;
  itemSummaries?: EbayItemSummary[];
}

export type EbaySort = 'best' | 'price_asc' | 'price_desc' | 'newest';

const SORT_MAP: Record<EbaySort, string | undefined> = {
  best: undefined,
  price_asc: 'price',
  price_desc: '-price',
  newest: 'newlyListed',
};

/**
 * Client de l'API Browse d'eBay (recherche d'annonces).
 * Documentation : https://developer.ebay.com/api-docs/buy/browse/resources/item_summary/methods/search
 *
 * Les résultats proviennent exclusivement d'eBay : aucun produit, prix ou disponibilité n'est fabriqué.
 */
export class EbayClient {
  private token: { value: string; expiresAt: number } | null = null;

  constructor(
    private readonly creds: EbayCredentials,
    private readonly fetchImpl: typeof fetch = fetch
  ) {}

  private async accessToken(): Promise<string> {
    if (this.token && this.token.expiresAt > Date.now() + 60_000) return this.token.value;
    const basic = Buffer.from(`${this.creds.clientId}:${this.creds.clientSecret}`).toString('base64');
    let res: Response;
    try {
      res = await this.fetchImpl('https://api.ebay.com/identity/v1/oauth2/token', {
        method: 'POST',
        headers: { Authorization: `Basic ${basic}`, 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grant_type: 'client_credentials',
          scope: 'https://api.ebay.com/oauth/api_scope',
        }).toString(),
        signal: AbortSignal.timeout(15_000),
      });
    } catch {
      throw new ProviderError('NETWORK_ERROR', 'Impossible de joindre eBay.', { retryable: true });
    }
    if (!res.ok) {
      throw new ProviderError('PROVIDER_AUTH', `Authentification eBay refusée (${res.status}). Vérifiez les identifiants.`, {
        providerStatus: res.status,
      });
    }
    const body = (await res.json()) as { access_token?: string; expires_in?: number };
    if (!body.access_token) throw new ProviderError('PROVIDER_AUTH', 'eBay n’a pas délivré de jeton d’accès.');
    this.token = { value: body.access_token, expiresAt: Date.now() + (body.expires_in ?? 7200) * 1000 };
    return this.token.value;
  }

  async search(params: {
    q: string;
    limit?: number;
    offset?: number;
    minPrice?: number;
    maxPrice?: number;
    currency?: string;
    sort?: EbaySort;
  }): Promise<EbaySearchResponse> {
    const token = await this.accessToken();
    const url = new URL('https://api.ebay.com/buy/browse/v1/item_summary/search');
    url.searchParams.set('q', params.q.slice(0, 100));
    const limit = Math.min(Math.max(params.limit ?? 24, 1), 50);
    url.searchParams.set('limit', String(limit));
    url.searchParams.set('offset', String(Math.max(params.offset ?? 0, 0)));
    const filters: string[] = [];
    const currency = params.currency ?? 'EUR';
    if (params.minPrice !== undefined || params.maxPrice !== undefined) {
      filters.push(`price:[${params.minPrice ?? 0}..${params.maxPrice ?? ''}]`);
      filters.push(`priceCurrency:${currency}`);
    }
    if (filters.length) url.searchParams.set('filter', filters.join(','));
    const sort = SORT_MAP[params.sort ?? 'best'];
    if (sort) url.searchParams.set('sort', sort);

    let res: Response;
    try {
      res = await this.fetchImpl(url.toString(), {
        headers: {
          Authorization: `Bearer ${token}`,
          'X-EBAY-C-MARKETPLACE-ID': this.creds.marketplace,
          'Accept-Language': 'fr-FR',
        },
        signal: AbortSignal.timeout(20_000),
      });
    } catch {
      throw new ProviderError('NETWORK_ERROR', 'Impossible de joindre eBay.', { retryable: true });
    }
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new ProviderError('PROVIDER_ERROR', `La recherche eBay a échoué (${res.status}). ${text.slice(0, 200)}`, {
        retryable: res.status >= 500,
        providerStatus: res.status,
      });
    }
    return (await res.json()) as EbaySearchResponse;
  }
}
