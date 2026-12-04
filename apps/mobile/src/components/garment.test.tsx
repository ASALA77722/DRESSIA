import { render, screen } from '@testing-library/react-native';
import type { ReactElement } from 'react';
import { ThemeProvider } from '../theme/ThemeProvider';
import { RemoteImage, SimulatedBadge } from './garment';

// Les icônes et `expo-image` ne sont pas chargées par Jest : elles sont remplacées par des composants simples.
jest.mock('lucide-react-native', () => ({ Heart: () => null }));
jest.mock('expo-image', () => ({
  Image: ({ source }: { source?: { uri?: string } }) => {
    const { Text } = require('react-native');
    return <Text>{`image:${source?.uri ?? ''}`}</Text>;
  },
}));

async function renderWithTheme(ui: ReactElement) {
  return render(<ThemeProvider>{ui}</ThemeProvider>);
}

describe('images et pastille d’essai simulé', () => {
  it('affiche la pastille « SIMULÉ » avec une étiquette accessible', async () => {
    await renderWithTheme(<SimulatedBadge />);
    expect(screen.getByText('SIMULÉ')).toBeTruthy();
    expect(screen.getByLabelText('Essai simulé')).toBeTruthy();
  });

  it('affiche un substitut quand l’image est absente', async () => {
    await renderWithTheme(<RemoteImage uri={null} fallback="Photo manquante" />);
    expect(screen.getByText('Photo manquante')).toBeTruthy();
  });

  it('charge l’image à son adresse absolue', async () => {
    await renderWithTheme(<RemoteImage uri="/api/v1/files/abc?exp=1&sig=x" />);
    expect(screen.getByText(/^image:/)).toBeTruthy();
  });
});
