import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { ThemeProvider } from '@/theme/ThemeProvider';
import TryOnResultScreen from '../app/tryon/[id]';

/**
 * Écran de résultat : la suppression et la relance exigent toutes deux une confirmation explicite,
 * la relance envoie `confirm: true`, et un essai simulé est signalé comme tel.
 *
 * Ce test est rangé hors de `src/app` : expo-router charge comme routes tous les fichiers de ce dossier,
 * y compris les tests, dont le code de test ferait alors planter l'application.
 */

const mockApiRequest = jest.fn();
const mockConfirmDialog = jest.fn();
const mockReplace = jest.fn();
const mockPush = jest.fn();
const mockInvalidate = jest.fn();
const mockToastShow = jest.fn();
const mockResponses: Record<string, unknown> = {};

jest.mock('expo-router', () => ({
  useLocalSearchParams: () => ({ id: 'job-1' }),
  useRouter: () => ({ push: mockPush, replace: mockReplace, back: jest.fn() }),
}));

jest.mock('@tanstack/react-query', () => ({
  useQueryClient: () => ({ invalidateQueries: mockInvalidate }),
}));

jest.mock('lucide-react-native', () => new Proxy({}, { get: () => require('react-native').View }));

jest.mock('@/api/config', () => ({ absoluteUrl: (url: string | null) => url }));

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

jest.mock('@/utils/save', () => ({ saveImageToDevice: jest.fn() }));

const status = {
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
      costBasis: '1 crédit par image',
      currency: 'USD',
      dataRetention: '3 jours',
      trainsOnData: false,
    },
  ],
  message: null,
};

const succeededJob = {
  id: 'job-1',
  status: 'succeeded',
  provider: 'fashn',
  model: 'tryon-v1.6',
  garments: [
    { garmentId: 'g-1', fileId: 'f-1', category: 't-shirts', name: 'T-shirt bleu' },
    { garmentId: 'g-2', fileId: 'f-2', category: 'pantalons', name: 'Pantalon noir' },
  ],
  personUrl: 'https://exemple.fr/persone.jpg',
  resultUrl: 'https://exemple.fr/resultat.jpg',
  errorCode: null,
  errorMessage: null,
  generations: 2,
  creditsCharged: 0,
  usedFreeQuota: true,
  simulated: false,
  steps: [
    { index: 0, provider: 'fashn', model: 'tryon-v1.6', status: 'succeeded', durationMs: 5200, costCents: 7.5 },
    { index: 1, provider: 'fashn', model: 'tryon-v1.6', status: 'succeeded', durationMs: 6100, costCents: 7.5 },
  ],
  createdAt: '2026-12-04T10:00:00.000Z',
  startedAt: '2026-12-04T10:00:01.000Z',
  finishedAt: '2026-12-04T10:00:13.000Z',
};

function setJob(job: Record<string, unknown> = succeededJob, serviceStatus: Record<string, unknown> = status) {
  mockResponses['/tryon/job-1'] = { job };
  mockResponses['/tryon/status'] = serviceStatus;
}

async function renderScreen() {
  return render(
    <ThemeProvider>
      <TryOnResultScreen />
    </ThemeProvider>
  );
}

describe('écran de résultat d’un essayage', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    setJob();
    mockApiRequest.mockResolvedValue({ ok: true });
  });

  it('supprime l’essayage après confirmation', async () => {
    mockConfirmDialog.mockResolvedValue(true);
    await renderScreen();

    await fireEvent.press(screen.getByRole('button', { name: 'Supprimer' }));

    await waitFor(() => expect(mockApiRequest).toHaveBeenCalledWith('/tryon/job-1', { method: 'DELETE' }));
    expect(mockConfirmDialog).toHaveBeenCalledWith('Supprimer cet essayage ?', 'L’image générée sera effacée du serveur. Cette action est irréversible.', 'Supprimer');
    expect(mockInvalidate).toHaveBeenCalledWith({ queryKey: ['tryon', 'jobs'] });
    expect(mockInvalidate).toHaveBeenCalledWith({ queryKey: ['tryon', 'quota'] });
    await waitFor(() => expect(mockReplace).toHaveBeenCalledWith('/tryon'));
    expect(mockToastShow).toHaveBeenCalledWith('Essayage supprimé.', 'info');
  });

  it('ne supprime rien lorsque la confirmation est refusée', async () => {
    mockConfirmDialog.mockResolvedValue(false);
    await renderScreen();

    await fireEvent.press(screen.getByRole('button', { name: 'Supprimer' }));

    await waitFor(() => expect(mockConfirmDialog).toHaveBeenCalledTimes(1));
    expect(mockApiRequest).not.toHaveBeenCalled();
    expect(mockReplace).not.toHaveBeenCalled();
  });

  it('affiche l’erreur du serveur si la suppression est refusée', async () => {
    mockConfirmDialog.mockResolvedValue(true);
    mockApiRequest.mockRejectedValue(new Error('Un essayage en cours ne peut pas être supprimé.'));
    await renderScreen();

    await fireEvent.press(screen.getByRole('button', { name: 'Supprimer' }));

    await waitFor(() => expect(mockToastShow).toHaveBeenCalledWith('Un essayage en cours ne peut pas être supprimé.', 'error'));
    expect(mockReplace).not.toHaveBeenCalled();
  });

  it('n’affiche pas de bouton de suppression pendant la génération', async () => {
    setJob({ ...succeededJob, status: 'processing', resultUrl: null });
    await renderScreen();

    expect(screen.queryByRole('button', { name: 'Supprimer' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Relancer' })).toBeDisabled();
  });

  it('relance avec une nouvelle confirmation explicite', async () => {
    mockConfirmDialog.mockResolvedValue(true);
    mockApiRequest.mockResolvedValue({ job: { id: 'job-2' } });
    await renderScreen();

    await fireEvent.press(screen.getByRole('button', { name: 'Relancer' }));

    await waitFor(() => expect(mockApiRequest).toHaveBeenCalledWith('/tryon/job-1/retry', { method: 'POST', body: { confirm: true } }));
    expect(mockConfirmDialog).toHaveBeenCalledWith('Relancer cet essayage ?', expect.stringContaining('2 appels · coût estimé pour le service : 0.150 USD'), 'Envoyer et relancer', false);
    await waitFor(() => expect(mockReplace).toHaveBeenCalledWith({ pathname: '/tryon/[id]', params: { id: 'job-2' } }));
  });

  it('ne relance pas sans confirmation', async () => {
    mockConfirmDialog.mockResolvedValue(false);
    await renderScreen();

    await fireEvent.press(screen.getByRole('button', { name: 'Relancer' }));

    await waitFor(() => expect(mockConfirmDialog).toHaveBeenCalledTimes(1));
    expect(mockApiRequest).not.toHaveBeenCalled();
  });

  it('désactive la relance si la photo personnelle a été supprimée', async () => {
    setJob({ ...succeededJob, personUrl: null });
    await renderScreen();

    expect(screen.getByRole('button', { name: 'Relancer' })).toBeDisabled();
    expect(screen.getByText('La photo utilisée pour cet essayage a été supprimée : la relance est impossible.')).toBeTruthy();
  });

  it('désactive la relance lorsque le service n’accepte plus d’appel', async () => {
    setJob(succeededJob, { ...status, available: false, spendLocked: true, message: 'Les appels aux fournisseurs d’essayage sont verrouillés (verrou de dépense actif).' });
    await renderScreen();

    expect(screen.getByRole('button', { name: 'Relancer' })).toBeDisabled();
    expect(screen.getByText('Les appels aux fournisseurs d’essayage sont verrouillés (verrou de dépense actif).')).toBeTruthy();
  });

  it('signale un essai simulé et un coût non vérifié', async () => {
    setJob({
      ...succeededJob,
      provider: 'fake',
      model: 'fake-local',
      simulated: true,
      generations: 1,
      steps: [{ index: 0, provider: 'fake', model: 'fake-local', status: 'succeeded', durationMs: 120, costCents: 7.5, costCertain: false }],
    });
    await renderScreen();

    expect(screen.getByText('Essai simulé')).toBeTruthy();
    expect(screen.getByText(/coût possible 0.075 USD \(non vérifié\)/)).toBeTruthy();
  });

  it('affiche le motif d’un échec', async () => {
    setJob({ ...succeededJob, status: 'failed', resultUrl: null, errorCode: 'PROVIDER_BILLING', errorMessage: 'Crédits épuisés chez le fournisseur.' });
    await renderScreen();

    expect(screen.getByText('PROVIDER_BILLING')).toBeTruthy();
    expect(screen.getByText('Crédits épuisés chez le fournisseur.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Enregistrer' })).toBeNull();
  });
});
