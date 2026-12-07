import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { ThemeProvider } from '@/theme/ThemeProvider';
import TryOnScreen from '../app/tryon/index';

const mockApiRequest = jest.fn();
const mockConfirmDialog = jest.fn();
const mockPush = jest.fn();
const mockInvalidate = jest.fn();
const mockToastShow = jest.fn();

jest.mock('expo-router', () => ({
  useLocalSearchParams: () => ({}),
  useRouter: () => ({ push: mockPush, replace: jest.fn(), back: jest.fn() }),
}));

jest.mock('@tanstack/react-query', () => ({
  useQueryClient: () => ({ invalidateQueries: mockInvalidate }),
}));

jest.mock('@/api/client', () => ({
  apiRequest: (...args: unknown[]) => mockApiRequest(...args),
  errorMessage: (err: unknown) => (err instanceof Error ? err.message : 'Erreur inattendue'),
}));

jest.mock('@/api/hooks', () => ({
  formatDate: () => '4 décembre 2026',
  useApiQuery: (_key: unknown, path: string) => {
    const map: Record<string, unknown> = {
      '/tryon/status': {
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
            supportedSlots: ['top', 'bottom', 'dress', 'outerwear', 'shoes', 'accessory'],
            costPerGenerationCents: 7.5,
            costBasis: '1 crédit par image',
            currency: 'USD',
            dataRetention: '3 jours',
            trainsOnData: false,
          },
        ],
        message: null,
      },
      '/tryon/photos': {
        photos: [
          {
            id: 'ph-1',
            fileId: 'person-1',
            label: 'Face',
            isDefault: true,
            createdAt: '2026-12-04T10:00:00.000Z',
            file: { signedUrl: 'https://exemple.fr/face.jpg' },
          },
        ],
      },
      '/wardrobe/garments': {
        garments: [
          {
            id: 'g-hat',
            name: 'Chapeau feutre camel',
            category: 'accessoires',
            slot: 'accessory',
            signedUrl: 'https://exemple.fr/hat.jpg',
          },
          {
            id: 'g-boots',
            name: 'Bottes hautes cuir',
            category: 'chaussures',
            slot: 'shoes',
            signedUrl: 'https://exemple.fr/boots.jpg',
          },
        ],
      },
      '/tryon/quota': {
        plan: 'free',
        limit: 3,
        used: 0,
        remaining: 3,
        credits: { balance: 0, held: 0, available: 0 },
      },
      '/tryon': { jobs: [] },
    };
    return { data: map[path], isLoading: false, isSuccess: true, error: null };
  },
}));

jest.mock('@/components/garment', () => ({ RemoteImage: () => null }));
jest.mock('@/components/toast', () => ({ useToast: () => ({ show: mockToastShow }) }));
jest.mock('@/utils/dialog', () => ({ confirmDialog: (...args: unknown[]) => mockConfirmDialog(...args) }));
jest.mock('@/utils/picker', () => ({ pickImage: jest.fn(), uploadImage: jest.fn() }));

describe('studio interactif corps entier, caméra guidée, rotation et flèches', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockConfirmDialog.mockResolvedValue(true);
    mockApiRequest.mockResolvedValue({ message: { content: 'Associez le chapeau feutre camel à vos bottes hautes.' }, job: { id: 'job-99' } });
  });

  it('affiche la mention de chiffrement de bout en bout et ouvre la caméra guidée tête-aux-pieds', async () => {
    await render(
      <ThemeProvider>
        <TryOnScreen />
      </ThemeProvider>
    );

    expect(screen.getAllByText(/Tout est chiffré de bout en bout/).length).toBeGreaterThanOrEqual(2);
    await fireEvent.press(screen.getByRole('button', { name: 'Me prendre en photo (tête aux pieds)' }));

    await waitFor(() => expect(screen.getByText('Prenez-vous de la tête aux pieds')).toBeTruthy());
    expect(screen.getByText('1. Reculez à ~2 m de la caméra')).toBeTruthy();
    expect(screen.getByText('2. Tête et pieds bien visibles')).toBeTruthy();
  });

  it('permet de faire tourner le corps et d’appuyer au bout des flèches (Choisir / Générer / Habillé)', async () => {
    await render(
      <ThemeProvider>
        <TryOnScreen />
      </ThemeProvider>
    );

    expect(screen.getByText('0° · Face')).toBeTruthy();
    expect(screen.getByText('Roulette 360°')).toBeTruthy();
    expect(screen.getByLabelText('Roulette de rotation 360° (0°, Face)')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Homme' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Carnation Ébène' }));
    expect(screen.getByLabelText('Modèle 3D Homme à 0 degrés')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Tourner le corps à droite' }));
    expect(screen.getByText('45° · Profil droit')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Dos (180°)' }));
    expect(screen.getByText('180° · Dos')).toBeTruthy();
    expect(screen.getByLabelText('Modèle 3D Homme à 180 degrés')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Faire un tour complet à 360°' })).toBeTruthy();

    // Appuyer au bout de la flèche Pieds -> choisir les bottes -> passer en mode Habillé -> lancer
    await fireEvent.press(screen.getByRole('button', { name: 'Zone Pieds : Pieds · Bottes' }));
    expect(screen.getByText('Pieds, bottes & chaussures')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Habiller Pieds avec Bottes hautes cuir' }));

    // Tester le mode Générer sur la zone Tête
    await fireEvent.press(screen.getByRole('button', { name: 'Zone Tête : Tête · Chapeaux' }));
    await fireEvent.press(screen.getByRole('button', { name: /Générer/ }));
    await fireEvent.press(screen.getByRole('button', { name: 'Idée : Chapeau feutre camel' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Créer mon idée sur mesure avec l’IA' }));

    await waitFor(() => expect(mockApiRequest).toHaveBeenCalledWith('/stylist/messages', expect.objectContaining({ method: 'POST' })));
    expect(screen.getByText('Associez le chapeau feutre camel à vos bottes hautes.')).toBeTruthy();

    // Passer en mode Habillé et lancer l'essayage réel
    await fireEvent.press(screen.getByRole('button', { name: /Habillé/ }));
    await fireEvent.press(screen.getByRole('button', { name: 'Habiller ma silhouette maintenant' }));

    await waitFor(() => expect(mockApiRequest).toHaveBeenCalledWith('/tryon', expect.objectContaining({ method: 'POST' })));
  });
});
