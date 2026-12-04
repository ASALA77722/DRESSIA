import type { TryOnJob } from '../api/types';

export const JOB_STATUS_LABELS: Record<TryOnJob['status'], string> = {
  queued: 'En attente',
  processing: 'Génération en cours',
  succeeded: 'Terminé',
  failed: 'Échec',
};
