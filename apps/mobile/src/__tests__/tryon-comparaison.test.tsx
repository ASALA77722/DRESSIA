import { fireEvent, render, screen } from '@testing-library/react-native';
import type { ReactElement } from 'react';
import { ThemeProvider } from '@/theme/ThemeProvider';
import type { TryOnJob } from '@/api/types';
import TryOnCompareScreen from '../app/tryon/compare';

/**
 * Écran de comparaison : les deux colonnes montrent toujours deux essayages différents, et un essai
 * simulé y est signalé comme tel.
 *
 * Ce test est rangé hors de `src/app` : expo-router charge comme routes tous les fichiers de ce dossier.
 */

const mockParams: { a?: string; b?: string } = {};
const mockResponses: Record<string, unknown> = {};

jest.mock('expo-router', () => ({ useLocalSearchParams: () => mockParams }));
jest.mock('lucide-react-native', () => new Proxy({}, { get: () => require('react-native').View }));
jest.mock('@/api/config', () => ({ absoluteUrl: (url: string | null) => url }));
jest.mock('@/api/hooks', () => ({
  useApiQuery: (_key: unknown, path: string) => ({ data: mockResponses[path], isLoading: false }),
}));
jest.mock('expo-image', () => ({
  Image: ({ source }: { source?: { uri?: string } }) => {
    const { Text } = require('react-native');
    return <Text>{`image:${source?.uri ?? ''}`}</Text>;
  },
}));

function job(id: string, name: string, simulated: boolean): TryOnJob {
  return {
    id,
    status: 'succeeded',
    provider: simulated ? 'fake' : 'fashn',
    model: null,
    garments: [{ garmentId: `g-${id}`, fileId: null, category: 't-shirts', name }],
    personUrl: '/api/v1/files/person',
    resultUrl: `/api/v1/files/${id}?exp=1&sig=x`,
    errorCode: null,
    errorMessage: null,
    generations: 1,
    creditsCharged: 0,
    usedFreeQuota: false,
    simulated,
    steps: [],
    createdAt: '2026-12-04T18:00:00.000Z',
    startedAt: null,
    finishedAt: null,
  };
}

async function renderScreen(ui: ReactElement = <TryOnCompareScreen />) {
  return render(<ThemeProvider>{ui}</ThemeProvider>);
}

function shownImages(): string[] {
  return screen.queryAllByText(/^image:/).map((node) => node.props.children as string);
}

beforeEach(() => {
  mockParams.a = undefined;
  mockParams.b = undefined;
  mockResponses['/tryon'] = { jobs: [job('job-1', 'T-shirt bleu', true), job('job-2', 'Pantalon noir', true)] };
});

describe('comparaison de deux essayages', () => {
  it('affiche deux essayages différents par défaut', async () => {
    await renderScreen();
    expect(shownImages()).toEqual(['image:/api/v1/files/job-1?exp=1&sig=x', 'image:/api/v1/files/job-2?exp=1&sig=x']);
  });

  it('signale chaque essai simulé', async () => {
    await renderScreen();
    expect(screen.getAllByText('SIMULÉ')).toHaveLength(2);
    expect(screen.getAllByText(/essai simulé, sans appel externe/)).toHaveLength(2);
  });

  it('échange les colonnes quand on choisit l’essayage de l’autre colonne', async () => {
    await renderScreen();
    await fireEvent.press(screen.getAllByText('Pantalon noir')[0]!);
    expect(shownImages()).toEqual(['image:/api/v1/files/job-2?exp=1&sig=x', 'image:/api/v1/files/job-1?exp=1&sig=x']);
  });

  it('respecte l’essayage demandé dans l’adresse', async () => {
    mockParams.a = 'job-2';
    await renderScreen();
    expect(shownImages()).toEqual(['image:/api/v1/files/job-2?exp=1&sig=x', 'image:/api/v1/files/job-1?exp=1&sig=x']);
  });

  it('n’affiche pas de pastille pour un essai réel', async () => {
    mockResponses['/tryon'] = { jobs: [job('job-1', 'T-shirt bleu', false), job('job-2', 'Pantalon noir', false)] };
    await renderScreen();
    expect(screen.queryByText('SIMULÉ')).toBeNull();
    expect(shownImages()).toHaveLength(2);
  });

  it('demande deux essayages terminés', async () => {
    mockResponses['/tryon'] = { jobs: [job('job-1', 'T-shirt bleu', true)] };
    await renderScreen();
    expect(screen.getByText('Pas assez d’essayages')).toBeTruthy();
    expect(shownImages()).toHaveLength(0);
  });
});
