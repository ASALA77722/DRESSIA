import { fireEvent, render, screen } from '@testing-library/react-native';
import { Dimensions } from 'react-native';
import { Badge, Button, Card, FadeInBlock, Input, PageHeader, Row, Screen, SegmentedControl, StatTile } from '../components/ui';
import { TryOnExampleShowcase } from '../components/TryOnExampleShowcase';
import { ThemeProvider } from '../theme/ThemeProvider';
import { ACCENTS, buildPalette } from '../theme/tokens';

const VIEWPORTS = [
  { name: 'petit mobile', width: 320, height: 568 },
  { name: 'iPhone', width: 375, height: 812 },
  { name: 'grand mobile', width: 430, height: 932 },
  { name: 'tablette', width: 768, height: 1024 },
  { name: 'ordinateur', width: 1280, height: 800 },
];

describe('responsive multi-écrans, accessibilité et thème luxe', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it.each(VIEWPORTS)('rend les composants principaux sans erreur sur $name ($width×$height)', async ({ width, height }) => {
    const original = Dimensions.get('window');
    jest.spyOn(Dimensions, 'get').mockReturnValue({ ...original, width, height });

    await render(
      <ThemeProvider>
        <Screen>
          <PageHeader
            eyebrow="ATELIER DRESSIA"
            title="Votre solde et nos formules"
            right={<Badge label="3 essais offerts" tone="accent" />}
          />
          <FadeInBlock delay={40}>
            <Card variant="accent">
              <TryOnExampleShowcase />
              <Button label="Vos 3 essais offerts sont utilisés · Voir les packs" onPress={() => undefined} />
            </Card>
          </FadeInBlock>
          <SegmentedControl
            value="garments"
            onChange={() => undefined}
            options={[
              { value: 'garments', label: 'Vêtements' },
              { value: 'outfits', label: 'Tenues' },
            ]}
          />
          <Row style={{ flexWrap: 'wrap' }}>
            <StatTile label="Pièces" value={18} />
            <StatTile label="Tenues" value={5} />
          </Row>
          <Input label="Rechercher" value="" onChangeText={() => undefined} />
        </Screen>
      </ThemeProvider>
    );

    expect(screen.getByText('Votre solde et nos formules')).toBeTruthy();
    expect(screen.getByText('3 essais offerts')).toBeTruthy();
    expect(screen.getByText('Femme · Profil I')).toBeTruthy();
    expect(screen.getByText('Homme · Profil I')).toBeTruthy();
    expect(screen.getByText('Femme · Profil II')).toBeTruthy();
    expect(screen.getByText('Homme · Profil II')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Femme Profil 2 · Transition 3 : Camel & bottes' }));
    expect(screen.getAllByText('4/4 · Transition 3').length).toBeGreaterThanOrEqual(4);
    const input = screen.getByLabelText('Rechercher');
    const flattenedStyle = Array.isArray(input.props.style)
      ? Object.assign({}, ...input.props.style.filter(Boolean))
      : input.props.style;
    expect(flattenedStyle.fontSize).toBeGreaterThanOrEqual(16);
  });

  it('applique la palette sombre obsidienne et les accents harmonisés', () => {
    const darkPalette = buildPalette('dark', 'rose');
    expect(darkPalette.background).toBe('#08080B');
    expect(darkPalette.surface).toBe('#111116');
    expect(darkPalette.accent).toBe('#E292A6');
    expect(ACCENTS.length).toBe(6);
  });
});
