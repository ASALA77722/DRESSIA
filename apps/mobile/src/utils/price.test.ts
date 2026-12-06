import { intervalLabel, priceToCents } from './price';

describe('priceToCents', () => {
  it('convertit un prix en euros en centimes', () => {
    expect(priceToCents('19,90')).toBe(1990);
    expect(priceToCents('19.9')).toBe(1990);
    expect(priceToCents(' 7 ')).toBe(700);
    expect(priceToCents('0')).toBe(0);
  });

  it('renvoie null pour un champ vide ou invalide', () => {
    expect(priceToCents('')).toBeNull();
    expect(priceToCents('   ')).toBeNull();
    expect(priceToCents('abc')).toBeNull();
    expect(priceToCents('-5')).toBeNull();
  });
});

describe('intervalLabel', () => {
  it('traduit les périodicités', () => {
    expect(intervalLabel('month')).toBe('mois');
    expect(intervalLabel('year')).toBe('an');
    expect(intervalLabel(null)).toBe('');
    expect(intervalLabel('quarter')).toBe('quarter');
  });
});
