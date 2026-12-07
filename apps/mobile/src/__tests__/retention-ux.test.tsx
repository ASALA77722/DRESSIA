import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { ThemeProvider } from '@/theme/ThemeProvider';
import HomeScreen from '../app/(tabs)/index';
import TryOnResultScreen from '../app/tryon/[id]';

const mockApiRequest = jest.fn();
const mockPush = jest.fn();
const mockReplace = jest.fn();
const mockInvalidate = jest.fn();
const mockToastShow = jest.fn();
const mockRefetch = jest.fn();

jest.mock('expo-router', () => ({
  useLocalSearchParams: () => ({ id: 'job-1' }),
  useRouter: () => ({ push: mockPush, replace: mockReplace, back: jest.fn() }),
}));

jest.mock('@tanstack/react-query', () => ({
  useQueryClient: () => ({ invalidateQueries: mockInvalidate }),
}));

jest.mock('@/store/auth', () => ({
  useAuth: () => ({
    user: { id: 'u-1', email: 'client@dressia.fr', displayName: 'Camille', role: 'user', plan: 'free' },
    preferences: {
      favoriteColors: [],
      preferredStyles: [],
      sizes: {},
      personalizationEnabled: true,
      recommendationPrefs: {},
    },
  }),
}));

jest.mock('@/api/config', () => ({ absoluteUrl: (url: string | null) => url }));

jest.mock('@/api/client', () => ({
  apiRequest: (...args: unknown[]) => mockApiRequest(...args),
  errorMessage: (err: unknown) => (err instanceof Error ? err.message : 'Erreur'),
}));

const homeMockData = {
  brand: 'DRESSIA',
  counts: { garments: 6, outfits: 2, favorites: 3 },
  quickActions: {
    tryon: { available: true, label: 'Essayer' },
    wardrobe: { available: true, label: 'Dressing' },
    stylist: { available: true, label: 'Styliste' },
    shopping: { available: true, label: 'Shopping' },
  },
  quota: { plan: 'free', limit: 3, used: 0, remaining: 3 },
  credits: { balance: 0, held: 0, available: 0 },
  suggestions: {
    enabled: true,
    engine: 'rules',
    proposals: [
      {
        title: 'Blazer noir + Pantalon lin',
        garmentIds: ['g-1', 'g-2'],
        explanation: 'Un ensemble ton sur ton.',
        occasion: 'travail',
        season: 'printemps',
        garments: [
          { id: 'g-1', name: 'Blazer noir', category: 'vestes', slot: 'outerwear', signedUrl: 'https://exemple.fr/1.jpg', wearCount: 0, isFavorite: true },
          { id: 'g-2', name: 'Pantalon lin', category: 'pantalons', slot: 'bottom', signedUrl: 'https://exemple.fr/2.jpg', wearCount: 1, isFavorite: false },
        ],
      },
    ],
    reason: null,
  },
  recentTryons: [],
  recommendations: { enabled: false, items: [] },
  recentGarments: [],
};

const resultJobMock = {
  id: 'job-1',
  status: 'succeeded',
  provider: 'fashn',
  model: 'tryon-v1.6',
  garments: [{ garmentId: 'g-1', fileId: 'f-1', category: 'vestes', name: 'Blazer noir' }],
  personUrl: 'https://exemple.fr/person.jpg',
  resultUrl: 'https://exemple.fr/result.jpg',
  errorCode: null,
  errorMessage: null,
  generations: 1,
  creditsCharged: 0,
  usedFreeQuota: true,
  simulated: false,
  steps: [],
  createdAt: '2026-12-04T10:00:00.000Z',
  startedAt: '2026-12-04T10:00:01.000Z',
  finishedAt: '2026-12-04T10:00:10.000Z',
};

jest.mock('@/api/hooks', () => ({
  formatDate: () => '4 décembre 2026',
  useApiQuery: (_key: unknown, path: string) => {
    if (path === '/home') return { data: homeMockData, isLoading: false, isSuccess: true, error: null, refetch: mockRefetch, isRefetching: false };
    if (path === '/tryon/job-1') return { data: { job: resultJobMock }, isLoading: false, isSuccess: true, error: null };
    if (path === '/tryon/status') return { data: { available: true, providers: [] }, isLoading: false, isSuccess: true, error: null };
    return { data: undefined, isLoading: false, isSuccess: true, error: null };
  },
}));

jest.mock('@/components/garment', () => {
  const actual = jest.requireActual('@/components/garment');
  return { ...actual, RemoteImage: () => null };
});
jest.mock('@/components/toast', () => ({ useToast: () => ({ show: mockToastShow }) }));
jest.mock('@/utils/dialog', () => ({ confirmDialog: jest.fn().mockResolvedValue(true) }));
jest.mock('@/utils/save', () => ({ saveImageToDevice: jest.fn() }));

describe('expérience d’attachement client (Tenue du jour, Passeport de style, Miroir Avant/Après & Enregistrement)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockApiRequest.mockResolvedValue({ ok: true, outfit: { id: 'o-1' }, proposals: [] });
  });

  it('affiche sur l’Accueil les stats du dressing, le Passeport de style, la Tenue du jour et les occasions', async () => {
    await render(
      <ThemeProvider>
        <HomeScreen />
      </ThemeProvider>
    );

    expect(screen.getByText('Votre Passeport de Style')).toBeTruthy();
    expect(screen.getByText('Tenue du jour')).toBeTruthy();
    expect(screen.getByText('Je m’habille pour…')).toBeTruthy();

    await fireEvent.press(screen.getByRole('button', { name: 'Portée aujourd’hui' }));
    await waitFor(() => {
      expect(mockApiRequest).toHaveBeenCalledWith('/wardrobe/garments/g-1/worn', { method: 'POST' });
      expect(mockApiRequest).toHaveBeenCalledWith('/wardrobe/garments/g-2/worn', { method: 'POST' });
    });

    await fireEvent.press(screen.getAllByRole('button', { name: 'Essayer sur moi' })[0]!);
    expect(mockPush).toHaveBeenCalledWith({ pathname: '/tryon', params: { garmentIds: 'g-1,g-2' } });
  });

  it('propose le mode Avant · Après, le partage et l’enregistrement en tenue sur l’écran Résultat', async () => {
    await render(
      <ThemeProvider>
        <TryOnResultScreen />
      </ThemeProvider>
    );

    expect(screen.getByText('Avant · Après')).toBeTruthy();
    await fireEvent.press(screen.getByText('Avant · Après'));
    expect(screen.getByText('Avant')).toBeTruthy();
    expect(screen.getByText('Après')).toBeTruthy();

    await fireEvent.press(screen.getByRole('button', { name: 'Enregistrer en tenue' }));
    await waitFor(() =>
      expect(mockApiRequest).toHaveBeenCalledWith(
        '/wardrobe/outfits',
        expect.objectContaining({ method: 'POST', body: expect.objectContaining({ garmentIds: ['g-1'] }) })
      )
    );
    expect(screen.getByRole('button', { name: 'Partager' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Donner mon avis' })).toBeTruthy();
  });
});
