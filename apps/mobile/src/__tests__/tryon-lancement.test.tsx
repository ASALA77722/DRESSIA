import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { ThemeProvider } from '@/theme/ThemeProvider';
import TryOnScreen from '../app/tryon/index';

/**
 * Parcours de lancement d'un essayage : aucune requête n'est envoyée au serveur sans confirmation
 * explicite, et la requête porte toujours `confirm: true`.
 *
 * Ce test est rangé hors de `src/app` : expo-router charge comme routes tous les fichiers de ce dossier,
 * y compris les tests, dont le code de test ferait alors planter l'application.
 */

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

jest.mock('@/api/client', () => ({
  apiRequest: (...args: unknown[]) => mockApiRequest(...args),
  errorMessage: (err: unknown) => (err instanceof Error ? err.message : 'Une erreur inattendue est survenue.'),
}));

jest.mock('@/api/hooks', () => ({
  formatDate: () => '4 décembre 2026',
  useApiQuery: (_key: unknown, path: string) => ({ data: mockResponses[path], isLoading: false, isSuccess: true, error: null }),
}));

jest.mock('@/components/garment', () => ({ RemoteImage: () => null }));

jest.mock('@/components/toast', () => ({ useToast: () => ({ show: mockToastShow }) }));

jest.mock('@/utils/dialog', () => ({ confirmDialog: (...args: unknown[]) => mockConfirmDialog(...args) }));

jest.mock('@/utils/picker', () => ({ pickImage: jest.fn(), uploadImage: jest.fn() }));

const fashn = {
  provider: 'fashn',
  label: 'FASHN v1.6',
  ready: true,
  simulated: false,
  multiGarment: false,
  supportedSlots: ['top', 'bottom', 'dress', 'outerwear'],
  costPerGenerationCents: 7.5,
  costBasis: '1 crédit par image',
  currency: 'USD',
  dataRetention: '3 jours sur le CDN du fournisseur',
  trainsOnData: false,
};

const baseStatus = {
  enabled: true,
  available: true,
  spendLocked: false,
  spendCapReached: false,
  simulated: false,
  routing: { multiGarment: null, fallbacks: [] },
  providers: [fashn],
  message: null,
};

const photo = { id: 'ph-1', fileId: 'person-1', label: '', isDefault: true, createdAt: '2026-12-04T10:00:00.000Z', file: { signedUrl: 'https://exemple.fr/persone.jpg' } };
const garment = { id: 'g-1', name: 'T-shirt bleu', signedUrl: 'https://exemple.fr/tshirt.jpg' };

function setResponses(status: Record<string, unknown> = baseStatus) {
  mockResponses['/tryon/status'] = status;
  mockResponses['/tryon/photos'] = { photos: [photo] };
  mockResponses['/wardrobe/garments'] = { garments: [garment] };
  mockResponses['/tryon/quota'] = { plan: 'free', limit: 3, used: 0, remaining: 3, credits: { balance: 0, held: 0, available: 0 } };
  mockResponses['/tryon'] = { jobs: [] };
}

async function renderScreen() {
  return render(
    <ThemeProvider>
      <TryOnScreen />
    </ThemeProvider>
  );
}

/** Sélectionne le premier vêtement puis appuie sur « Lancer l'essayage ». */
async function selectAndLaunch() {
  await waitFor(() => expect(screen.getByText('T-shirt bleu')).toBeTruthy());
  await fireEvent.press(screen.getByRole('button', { name: 'T-shirt bleu' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Lancer l’essayage' }));
}

describe('écran de lancement d’un essayage', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    setResponses();
    mockApiRequest.mockResolvedValue({ job: { id: 'job-1' } });
  });

  it('n’envoie aucune requête lorsque la confirmation est refusée', async () => {
    mockConfirmDialog.mockResolvedValue(false);
    await renderScreen();
    await selectAndLaunch();

    await waitFor(() => expect(mockConfirmDialog).toHaveBeenCalledTimes(1));
    expect(mockApiRequest).not.toHaveBeenCalled();
    expect(mockPush).not.toHaveBeenCalled();
  });

  it('envoie la photo, les vêtements et la confirmation explicite après validation', async () => {
    mockConfirmDialog.mockResolvedValue(true);
    await renderScreen();
    await selectAndLaunch();

    await waitFor(() => expect(mockApiRequest).toHaveBeenCalledTimes(1));
    expect(mockApiRequest).toHaveBeenCalledWith('/tryon', { method: 'POST', body: { personFileId: 'person-1', garmentIds: ['g-1'], confirm: true } });
    // La confirmation rappelle le fournisseur, le nombre d'appels et le coût.
    expect(mockConfirmDialog).toHaveBeenCalledWith('Envoyer votre photo à FASHN v1.6 ?', expect.stringContaining('1 appel · coût estimé pour le service : 0.075 USD'), 'Envoyer et lancer', false);
    await waitFor(() => expect(mockPush).toHaveBeenCalledWith({ pathname: '/tryon/[id]', params: { id: 'job-1' } }));
    expect(mockInvalidate).toHaveBeenCalledWith({ queryKey: ['tryon', 'jobs'] });
    expect(mockInvalidate).toHaveBeenCalledWith({ queryKey: ['tryon', 'quota'] });
  });

  it('affiche l’erreur du serveur sans naviguer lorsque le lancement est refusé', async () => {
    mockConfirmDialog.mockResolvedValue(true);
    mockApiRequest.mockRejectedValue(new Error('Le plafond de dépense mensuel des essayages est atteint.'));
    await renderScreen();
    await selectAndLaunch();

    await waitFor(() => expect(mockToastShow).toHaveBeenCalledWith('Le plafond de dépense mensuel des essayages est atteint.', 'error'));
    expect(mockPush).not.toHaveBeenCalled();
  });

  it('annonce le mode essai simulé et ne parle pas d’envoi externe', async () => {
    setResponses({ ...baseStatus, simulated: true, providers: [{ ...fashn, provider: 'fake', label: 'Essai simulé local', simulated: true, costPerGenerationCents: 0 }] });
    mockConfirmDialog.mockResolvedValue(false);
    await renderScreen();

    expect(screen.getByText('Mode essai simulé')).toBeTruthy();
    expect(screen.getByText(/Aucun fournisseur externe n’est configuré/)).toBeTruthy();
    await selectAndLaunch();
    await waitFor(() => expect(mockConfirmDialog).toHaveBeenCalledWith('Lancer un essai simulé ?', expect.stringContaining('Aucun envoi externe'), 'Lancer l’essai simulé', false));
    expect(mockApiRequest).not.toHaveBeenCalled();
  });

  it('affiche le motif d’indisponibilité et désactive le lancement', async () => {
    setResponses({
      ...baseStatus,
      available: false,
      spendCapReached: true,
      message: 'Le plafond de dépense mensuel des essayages est atteint. Aucun crédit n’est débité.',
    });
    await renderScreen();

    expect(screen.getByText('Plafond de dépense atteint')).toBeTruthy();
    expect(screen.getByText('Le plafond de dépense mensuel des essayages est atteint. Aucun crédit n’est débité.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Lancer l’essayage' })).toBeDisabled();
  });

  it('affiche le verrou de dépense sans proposer de lancement', async () => {
    setResponses({ ...baseStatus, available: false, spendLocked: true, message: 'Les appels aux fournisseurs d’essayage sont verrouillés (verrou de dépense actif). Aucun crédit n’est débité.' });
    await renderScreen();

    expect(screen.getByText('Essayage IA non disponible')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Lancer l’essayage' })).toBeDisabled();
  });
});
