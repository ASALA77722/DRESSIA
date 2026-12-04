import { makeUuid } from './uuid';

describe('makeUuid', () => {
  it('produit un identifiant au format UUID v4', () => {
    const id = makeUuid();
    expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });

  it('produit des identifiants distincts', () => {
    const ids = new Set(Array.from({ length: 200 }, () => makeUuid()));
    expect(ids.size).toBe(200);
  });
});
