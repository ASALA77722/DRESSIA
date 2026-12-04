import { File, Paths } from 'expo-file-system';
import { Asset, requestPermissionsAsync } from 'expo-media-library';
import * as Sharing from 'expo-sharing';
import { Platform } from 'react-native';

function downloadOnWeb(url: string, filename: string): void {
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.rel = 'noopener';
  document.body.appendChild(link);
  link.click();
  link.remove();
}

/** Enregistre une image (essayage) dans la galerie de l'appareil. */
export async function saveImageToDevice(url: string, filename: string): Promise<void> {
  if (Platform.OS === 'web') {
    downloadOnWeb(url, filename);
    return;
  }
  const permission = await requestPermissionsAsync(true, ['photo']);
  if (!permission.granted) throw new Error('L’accès à la galerie photo a été refusé : l’image n’a pas été enregistrée.');
  const file = await File.downloadFileAsync(url, new File(Paths.cache, filename), { idempotent: true });
  await Asset.create(file.uri);
}

/** Exporte un fichier JSON (portabilité RGPD) : téléchargement sur le Web, partage de fichier sur mobile. */
export async function exportJson(filename: string, data: unknown): Promise<void> {
  const json = JSON.stringify(data, null, 2);
  if (Platform.OS === 'web') {
    const url = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
    downloadOnWeb(url, filename);
    setTimeout(() => URL.revokeObjectURL(url), 5000);
    return;
  }
  const file = new File(Paths.cache, filename);
  file.create({ overwrite: true });
  file.write(json);
  if (!(await Sharing.isAvailableAsync())) throw new Error('Le partage de fichiers n’est pas disponible sur cet appareil.');
  await Sharing.shareAsync(file.uri, { mimeType: 'application/json', UTI: 'public.json', dialogTitle: 'Exporter mes données' });
}
