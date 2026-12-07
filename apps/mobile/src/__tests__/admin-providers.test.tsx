import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { ThemeProvider } from '@/theme/ThemeProvider';
import AdminScreen from '../app/admin/index';
import TryOnScreen from '../app/tryon/index';

const mockApiRequest = jest.fn();
const mockConfirmDialog = jest.fn();
const mockPush = jest.fn();
const mockInvalidate = jest.fn();
const mockToastShow = jest.fn();
const mockResponses: Record<string, unknown> = {};

jest.mock('expo-router', () => ({
  useLocalSearchParams: () => ({}),
  useRouter: () => ({ push: mockPush, replace: jest.fn(), back: jest.fn() }),
}));

jest.mock('@tanstack/react-query', () => ({
  useQueryClient: () => ({ invalidateQueries: mockInvalidate }),
}));

jest.mock('lucide-react-native', () => new Proxy({}, { get: () => require('react-native').View }));

jest.mock('@/store/auth', () => ({
  useAuth: () => ({
    user: { id: 'admin-1', email: 'admin@dressia.fr', displayName: 'Admin', role: 'admin', status: 'active', plan: 'free' },
  }),
}));

jest.mock('@/api/client', () => ({
  apiRequest: (...args: unknown[]) => mockApiRequest(...args),
  errorMessage: (err: unknown) => (err instanceof Error ? err.message : 'Erreur.'),
}));

jest.mock('@/api/hooks', () => ({
  formatDate: () => '4 décembre 2026',
  formatPrice: (cents: number) => `${(cents / 100).toFixed(2)} €`,
  useApiQuery: (_key: unknown, path: string, opts?: { enabled?: boolean }) => ({
    data: opts?.enabled === false ? undefined : mockResponses[path],
    isLoading: false,
    isSuccess: true,
    error: null,
  }),
}));

jest.mock('@/components/garment', () => ({ RemoteImage: () => null }));
jest.mock('@/components/toast', () => ({ useToast: () => ({ show: mockToastShow }) }));
jest.mock('@/utils/dialog', () => ({ confirmDialog: (...args: unknown[]) => mockConfirmDialog(...args) }));
jest.mock('@/utils/picker', () => ({ pickImage: jest.fn(), uploadImage: jest.fn() }));
jest.mock('@/utils/uuid', () => ({ makeUuid: () => '00000000-0000-4000-8000-000000000001' }));

beforeEach(() => {
  jest.clearAllMocks();
  mockResponses['/admin/metrics'] = {
    generatedAt: '2026-12-04T10:00:00.000Z',
    users: { total: 10, premium: 1, suspended: 0, new30d: 10 },
    content: { garments: 20, outfits: 5 },
    tryon: { byStatus: {}, generations: 0, spendLocked: true, cost: { estimatedCents: 0, actualCents: 0, uncertainCents: 0, currency: 'USD' } },
    ai: { byProvider: [], estimatedCostEurCents: 0, usdToEur: 0.92, note: '' },
    revenue: { byStatus: [], succeededEurCents: 0, note: '' },
    credits: { granted: 0, consumed: 0, outstanding: 0 },
    errors: { last24h: 0, total: 0 },
    providers: [],
  };
  mockResponses['/admin/revenue'] = { monthly: [] };
  mockResponses['/admin/errors?limit=30'] = { errors: [] };
  mockResponses['/admin/providers'] = {
    providers: [
      {
        kind: 'tryon',
        provider: 'fashn',
        label: 'FASHN (Try-On v1.6)',
        status: 'active',
        retiredReason: null,
        isEnabled: false,
        isDefault: true,
        ready: false,
        localOnly: false,
        hasSecret: false,
        secretFingerprint: null,
        model: 'tryon-v1.6',
        modelAllowed: true,
        modelWarning: null,
        costPerGenerationCents: 7.5,
        costOverrideCents: null,
        costBasis: '1 crédit par image',
        currency: 'USD',
        dataRetention: '60 min en base64',
        trainsOnData: false,
        notes: 'Choix n°1',
      },
      {
        kind: 'tryon',
        provider: 'fashn-max',
        label: 'FASHN (Try-On Max)',
        status: 'active',
        retiredReason: null,
        isEnabled: false,
        isDefault: false,
        ready: false,
        localOnly: false,
        hasSecret: false,
        secretFingerprint: null,
        model: 'tryon-max',
        modelAllowed: true,
        modelWarning: null,
        costPerGenerationCents: 15,
        costOverrideCents: null,
        costBasis: '2 crédits en 1K balanced',
        currency: 'USD',
        dataRetention: '60 min en base64',
        trainsOnData: false,
        notes: 'HD + chaussures/accessoires',
      },
    ],
  };
  mockResponses['/admin/tryon/routing'] = {
    spendLocked: true,
    spendCapCents: 5000,
    routing: { multiGarment: null, fallbacks: [] },
    providers: [
      { provider: 'fashn', label: 'FASHN (Try-On v1.6)', status: 'active', ready: false, isDefault: true, localOnly: false, multiGarment: false },
      { provider: 'fashn-max', label: 'FASHN (Try-On Max)', status: 'active', ready: false, isDefault: false, localOnly: false, multiGarment: false },
    ],
  };
  mockResponses['/admin/tryon/spend-cap'] = {
    capCents: 5000,
    currency: 'USD',
    verifiedCents: 0,
    uncertainCents: 0,
    inProgressCents: 0,
    totalCents: 0,
    remainingCents: 5000,
  };
  mockResponses['/admin/sources'] = { sources: [] };
  mockResponses['/admin/settings'] = { settings: [], flags: [] };
});

describe('Configuration fournisseur FASHN (Admin & Try-On)', () => {
  it('permet de coller la clé FASHN dans Admin et d’activer v1.6 + Max en un clic', async () => {
    mockApiRequest.mockResolvedValue({ ok: true, status: 'verified', message: 'Clé API FASHN authentifiée (0 crédit consommé).' });

    await render(
      <ThemeProvider>
        <AdminScreen />
      </ThemeProvider>
    );

    await waitFor(() => expect(screen.getByText('Fournisseurs')).toBeTruthy());
    await fireEvent.press(screen.getByText('Fournisseurs'));

    await waitFor(() => expect(screen.getByText('FASHN Try-On Max (Le meilleur) + v1.6')).toBeTruthy());
    expect(screen.getByText('Configuration requise')).toBeTruthy();

    const input = screen.getByPlaceholderText('Coller la clé FASHN (ou définir FASHN_API_KEY sur Vercel)');
    await fireEvent.changeText(input, 'fashn_live_secret_key_1234');
    await fireEvent.press(screen.getByRole('button', { name: 'Installer FASHN Max (Le meilleur)' }));

    await waitFor(() => {
      expect(mockApiRequest).toHaveBeenCalledWith('/admin/providers/tryon/fashn-max', {
        method: 'PUT',
        body: {
          secret: 'fashn_live_secret_key_1234',
          isEnabled: true,
          isDefault: true,
          config: { model: 'tryon-max', generationMode: 'quality', resolution: '2k', outputFormat: 'jpeg' },
        },
      });
      expect(mockApiRequest).toHaveBeenCalledWith('/admin/providers/tryon/fashn', {
        method: 'PUT',
        body: {
          secret: 'fashn_live_secret_key_1234',
          isEnabled: true,
          config: { model: 'tryon-v1.6', mode: 'quality', moderationLevel: 'permissive', outputFormat: 'jpeg' },
        },
      });
    });
  });

  it('teste la clé FASHN sans coût et permet de changer de profil Max', async () => {
    (mockResponses['/admin/providers'] as { providers: Array<Record<string, unknown>> }).providers[1]!.hasSecret = true;
    (mockResponses['/admin/providers'] as { providers: Array<Record<string, unknown>> }).providers[1]!.ready = true;
    (mockResponses['/admin/providers'] as { providers: Array<Record<string, unknown>> }).providers[1]!.isEnabled = true;
    (mockResponses['/admin/providers'] as { providers: Array<Record<string, unknown>> }).providers[1]!.isDefault = true;
    (mockResponses['/admin/providers'] as { providers: Array<Record<string, unknown>> }).providers[1]!.secretFingerprint = 'sha256:abcd1234';
    mockApiRequest.mockResolvedValue({ ok: true, status: 'verified', message: 'Clé API FASHN authentifiée auprès de FASHN AI (0 crédit consommé).' });

    await render(
      <ThemeProvider>
        <AdminScreen />
      </ThemeProvider>
    );

    await waitFor(() => expect(screen.getByText('Fournisseurs')).toBeTruthy());
    await fireEvent.press(screen.getByText('Fournisseurs'));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Tester la clé FASHN (0 €)' })).toBeTruthy());
    await fireEvent.press(screen.getByRole('button', { name: 'Tester la clé FASHN (0 €)' }));

    await waitFor(() => {
      expect(mockApiRequest).toHaveBeenCalledWith('/admin/providers/tryon/fashn-max/check', { method: 'POST' });
    });
    await waitFor(() => {
      expect(screen.getAllByText('Clé API FASHN authentifiée auprès de FASHN AI (0 crédit consommé).').length).toBeGreaterThanOrEqual(1);
    });

    await fireEvent.press(screen.getByRole('button', { name: 'Appliquer ce profil sur Max' }));
    await waitFor(() => {
      expect(mockApiRequest).toHaveBeenCalledWith('/admin/providers/tryon/fashn-max', {
        method: 'PUT',
        body: {
          isDefault: true,
          isEnabled: true,
          config: { model: 'tryon-max', generationMode: 'quality', resolution: '2k', outputFormat: 'jpeg' },
        },
      });
    });
  });

  it('sélectionne automatiquement FASHN Max (2 crédits) sur TryOnScreen pour les chaussures', async () => {
    mockResponses['/tryon/status'] = {
      enabled: true,
      available: true,
      spendLocked: false,
      spendCapReached: false,
      simulated: false,
      routing: { multiGarment: null, fallbacks: [] },
      providers: [
        {
          provider: 'fashn',
          label: 'FASHN v1.6',
          ready: true,
          simulated: false,
          multiGarment: false,
          supportedSlots: ['top', 'bottom', 'dress', 'outerwear'],
          costPerGenerationCents: 7.5,
          creditsPerGeneration: 1,
          isHd: false,
          costBasis: '1 crédit',
          currency: 'USD',
          dataRetention: '60 min',
          trainsOnData: false,
        },
        {
          provider: 'fashn-max',
          label: 'FASHN Max',
          ready: true,
          simulated: false,
          multiGarment: false,
          supportedSlots: ['top', 'bottom', 'dress', 'outerwear', 'shoes', 'accessory'],
          costPerGenerationCents: 15,
          creditsPerGeneration: 2,
          isHd: true,
          costBasis: '2 crédits',
          currency: 'USD',
          dataRetention: '60 min',
          trainsOnData: false,
        },
      ],
      message: null,
    };
    mockResponses['/tryon/photos'] = {
      photos: [{ id: 'ph-1', fileId: 'person-1', label: 'Face', isDefault: true, createdAt: '2026-12-04T10:00:00.000Z', file: { signedUrl: 'https://exemple.fr/p.jpg' } }],
    };
    mockResponses['/wardrobe/garments'] = {
      garments: [{ id: 'shoe-1', name: 'Bottines noires', slot: 'shoes', category: 'chaussures', signedUrl: 'https://exemple.fr/s.jpg' }],
    };
    mockResponses['/tryon/quota'] = { plan: 'free', limit: 3, used: 3, remaining: 0, credits: { balance: 5, held: 0, available: 5 } };
    mockResponses['/tryon'] = { jobs: [] };
    mockConfirmDialog.mockResolvedValue(false);

    await render(
      <ThemeProvider>
        <TryOnScreen />
      </ThemeProvider>
    );

    await waitFor(() => expect(screen.getByText('Bottines noires')).toBeTruthy());
    await fireEvent.press(screen.getByText('Bottines noires'));
    await fireEvent.press(screen.getByText('Lancer l’essayage'));

    await waitFor(() => expect(mockConfirmDialog).toHaveBeenCalled());
    const message = String(mockConfirmDialog.mock.calls[0]?.[1] ?? '');
    expect(message).toContain('FASHN Max');
    expect(message).toContain('0.150 USD');
    expect(screen.getByText(/2 crédits/)).toBeTruthy();
  });
});
