import { deleteConfirmation, formatUsd, launchBody, launchConfirmation, retryConfirmation, type TryOnLaunchInfo } from './tryon';

const external: TryOnLaunchInfo = {
  providerLabel: 'FASHN v1.6',
  simulated: false,
  garmentCount: 2,
  calls: 2,
  costPerGenerationCents: 7.5,
  currency: 'USD',
  dataRetention: '3 jours sur le CDN du fournisseur',
  trainsOnData: false,
};

describe('confirmations avant envoi au fournisseur', () => {
  it('formate les montants en dollars avec trois décimales', () => {
    expect(formatUsd(7.5)).toBe('0.075 USD');
    expect(formatUsd(0)).toBe('0.000 USD');
    expect(formatUsd(150)).toBe('1.500 USD');
  });

  it('rappelle le fournisseur, le nombre d’appels, le coût et la conservation des images', () => {
    const confirmation = launchConfirmation(external);
    expect(confirmation.title).toBe('Envoyer votre photo à FASHN v1.6 ?');
    expect(confirmation.confirmLabel).toBe('Envoyer et lancer');
    expect(confirmation.message).toContain('Votre photo et 2 vêtements seront envoyés à FASHN v1.6');
    expect(confirmation.message).toContain('2 appels');
    expect(confirmation.message).toContain('0.150 USD');
    expect(confirmation.message).toContain('3 jours sur le CDN du fournisseur');
    expect(confirmation.message).toContain('n’entraîne pas ses modèles');
    expect(confirmation.message).toContain('Aucun crédit n’est débité si la génération échoue.');
  });

  it('emploie le singulier pour un seul vêtement', () => {
    const confirmation = launchConfirmation({ ...external, garmentCount: 1, calls: 1 });
    expect(confirmation.message).toContain('Votre photo et 1 vêtement seront envoyés');
    expect(confirmation.message).toContain('1 appel ·');
    expect(confirmation.message).toContain('0.075 USD');
  });

  it('signale un fournisseur qui entraîne ses modèles', () => {
    const confirmation = launchConfirmation({ ...external, trainsOnData: true });
    expect(confirmation.message).toContain('peut entraîner ses modèles');
    expect(confirmation.message).not.toContain('n’entraîne pas ses modèles');
  });

  it('n’annonce aucun envoi externe ni coût pour un essai simulé', () => {
    const confirmation = launchConfirmation({ ...external, simulated: true });
    expect(confirmation.title).toBe('Lancer un essai simulé ?');
    expect(confirmation.message).toContain('Aucun envoi externe');
    expect(confirmation.message).toContain('ESSAI SIMULÉ');
    expect(confirmation.message).not.toContain('USD');
  });

  it('exige une nouvelle confirmation pour une relance', () => {
    const confirmation = retryConfirmation(external);
    expect(confirmation.title).toBe('Relancer cet essayage ?');
    expect(confirmation.message).toContain('envoyés de nouveau à FASHN v1.6');
    expect(confirmation.message).toContain('0.150 USD');
    expect(retryConfirmation({ ...external, simulated: true }).message).toBe('Aucun envoi externe, aucun coût.');
  });

  it('prévient que la suppression efface l’image du serveur', () => {
    const confirmation = deleteConfirmation();
    expect(confirmation).toEqual({
      title: 'Supprimer cet essayage ?',
      message: 'L’image générée sera effacée du serveur. Cette action est irréversible.',
      confirmLabel: 'Supprimer',
    });
  });

  it('joint toujours la confirmation explicite à la requête de lancement', () => {
    expect(launchBody('photo-1', ['g-1', 'g-2'])).toEqual({ personFileId: 'photo-1', garmentIds: ['g-1', 'g-2'], confirm: true });
  });
});
