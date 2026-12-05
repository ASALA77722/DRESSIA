import { fireEvent, render, screen } from '@testing-library/react-native';
import type { ReactElement } from 'react';
import { ThemeProvider } from '../theme/ThemeProvider';
import { Banner, Button, Chip, Input, Txt } from './ui';

async function renderWithTheme(ui: ReactElement) {
  return render(<ThemeProvider>{ui}</ThemeProvider>);
}

describe('composants d’interface', () => {
  it('déclenche l’action au clic sur un bouton', async () => {
    const onPress = jest.fn();
    await renderWithTheme(<Button label="Essayer un vêtement" onPress={onPress} />);
    await fireEvent.press(screen.getByRole('button', { name: 'Essayer un vêtement' }));
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it('désactive un bouton en cours de chargement', async () => {
    const onPress = jest.fn();
    await renderWithTheme(<Button label="Envoyer" onPress={onPress} loading />);
    await fireEvent.press(screen.getByRole('button', { name: 'Envoyer' }));
    expect(onPress).not.toHaveBeenCalled();
  });

  it('expose l’état sélectionné d’une puce', async () => {
    await renderWithTheme(<Chip label="Favoris" selected onPress={() => undefined} />);
    expect(screen.getByRole('button', { name: 'Favoris' })).toBeSelected();
  });

  it('associe une étiquette accessible au champ de saisie', async () => {
    const onChangeText = jest.fn();
    await renderWithTheme(<Input label="Adresse e-mail" value="" onChangeText={onChangeText} />);
    await fireEvent.changeText(screen.getByLabelText('Adresse e-mail'), 'camille@exemple.fr');
    expect(onChangeText).toHaveBeenCalledWith('camille@exemple.fr');
  });

  it('affiche les textes et les bandeaux', async () => {
    await renderWithTheme(
      <>
        <Txt variant="h1">Dressing</Txt>
        <Banner tone="warning" title="Essayage indisponible" message="Aucun fournisseur configuré." />
      </>
    );
    expect(screen.getByText('Dressing')).toBeTruthy();
    expect(screen.getByText('Essayage indisponible')).toBeTruthy();
    expect(screen.getByText('Aucun fournisseur configuré.')).toBeTruthy();
  });
});
