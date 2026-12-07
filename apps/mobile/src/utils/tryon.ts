import type { TryOnJob } from '../api/types';

export const JOB_STATUS_LABELS: Record<TryOnJob['status'], string> = {
  queued: 'En attente',
  processing: 'Génération en cours',
  succeeded: 'Terminé',
  failed: 'Échec',
};

/** Montant en dollars avec trois décimales (les appels coûtent quelques centimes). */
export function formatUsd(cents: number): string {
  return `${(cents / 100).toFixed(3)} USD`;
}

export interface TryOnLaunchInfo {
  providerLabel: string;
  /** Fournisseur local de test : aucun envoi externe, aucun coût. */
  simulated: boolean;
  garmentCount: number;
  calls: number;
  costPerGenerationCents: number;
  currency: string;
  dataRetention: string | null;
  trainsOnData: boolean;
}

export interface Confirmation {
  title: string;
  message: string;
  confirmLabel: string;
}

/**
 * Texte de la confirmation exigée avant tout envoi de photo à un fournisseur d'essayage.
 * La confirmation n'est pas une simple case : elle rappelle ce qui est envoyé, à qui, et à quel coût.
 */
export function launchConfirmation(info: TryOnLaunchInfo): Confirmation {
  if (info.simulated) {
    return {
      title: 'Lancer un essai simulé ?',
      message:
        'Aucun envoi externe : l’image est composée sur le serveur, sans appel à un fournisseur et sans coût. Le résultat porte la mention « ESSAI SIMULÉ ».',
      confirmLabel: 'Lancer l’essai simulé',
    };
  }
  const pieces = `${info.garmentCount} vêtement${info.garmentCount > 1 ? 's' : ''}`;
  const lines = [
    `Votre photo et ${pieces} seront envoyés à ${info.providerLabel} pour générer l’essayage.`,
    `${info.calls} appel${info.calls > 1 ? 's' : ''} · coût estimé pour le service : ${formatUsd(info.calls * info.costPerGenerationCents)}.`,
    info.dataRetention ? `Conservation par le fournisseur : ${info.dataRetention}` : null,
    info.trainsOnData
      ? 'Ce fournisseur peut entraîner ses modèles sur les images : désactivé par l’administrateur.'
      : 'Ce fournisseur n’entraîne pas ses modèles sur vos photos.',
    'Aucun crédit n’est débité si la génération échoue.',
  ].filter((line): line is string => line !== null);
  return { title: `Envoyer votre photo à ${info.providerLabel} ?`, message: lines.join('\n'), confirmLabel: 'Envoyer et lancer' };
}

/** Confirmation avant une relance : une nouvelle génération, donc de nouveaux appels et un nouveau coût. */
export function retryConfirmation(info: Pick<TryOnLaunchInfo, 'providerLabel' | 'simulated' | 'garmentCount' | 'calls' | 'costPerGenerationCents'>): Confirmation {
  if (info.simulated) {
    return { title: 'Relancer l’essai simulé ?', message: 'Aucun envoi externe, aucun coût.', confirmLabel: 'Relancer' };
  }
  const pieces = `${info.garmentCount} vêtement${info.garmentCount > 1 ? 's' : ''}`;
  return {
    title: 'Relancer cet essayage ?',
    message: `Votre photo et ${pieces} seront envoyés de nouveau à ${info.providerLabel}.\n${info.calls} appel${info.calls > 1 ? 's' : ''} · coût estimé pour le service : ${formatUsd(info.calls * info.costPerGenerationCents)}.`,
    confirmLabel: 'Envoyer et relancer',
  };
}

/** Confirmation avant la suppression d'un essayage : l'image générée est effacée du serveur. */
export function deleteConfirmation(): Confirmation {
  return {
    title: 'Supprimer cet essayage ?',
    message: 'L’image générée sera effacée du serveur. Cette action est irréversible.',
    confirmLabel: 'Supprimer',
  };
}

/**
 * Corps de la requête de lancement. `confirm: true` atteste que l'utilisateur a validé l'envoi de sa photo
 * et de ses vêtements au fournisseur ; le serveur refuse toute requête sans cette confirmation.
 */
export function launchBody(
  personFileId: string,
  garmentIds: string[],
  quality: 'standard' | 'hd' = 'standard'
): { personFileId: string; garmentIds: string[]; quality?: 'hd'; confirm: true } {
  return quality === 'hd' ? { personFileId, garmentIds, quality: 'hd', confirm: true } : { personFileId, garmentIds, confirm: true };
}
