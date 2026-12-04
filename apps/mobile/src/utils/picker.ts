import * as ImagePicker from 'expo-image-picker';
import { Platform } from 'react-native';
import { apiRequest } from '../api/client';
import type { FileDto } from '../api/types';

export type PickedImage = ImagePicker.ImagePickerAsset;

/** Taille maximale d'une photo envoyée sur le Web (corps de requête HTTP, sous la limite de 4,5 Mo de Vercel). */
const MAX_WEB_UPLOAD_BYTES = 4_000_000;

export async function pickImage(source: 'library' | 'camera'): Promise<PickedImage | null> {
  if (source === 'camera') {
    const permission = await ImagePicker.requestCameraPermissionsAsync();
    if (!permission.granted) throw new Error('L’accès à l’appareil photo a été refusé.');
    const result = await ImagePicker.launchCameraAsync({ quality: 0.85 });
    return result.canceled ? null : (result.assets[0] ?? null);
  }
  const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
  if (!permission.granted) throw new Error('L’accès à la galerie photo a été refusé.');
  const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 0.85 });
  return result.canceled ? null : (result.assets[0] ?? null);
}

/** Compresse une image sur le Web pour rester sous la limite du corps de requête (4,5 Mo sur Vercel). */
async function compressWebImage(blob: Blob): Promise<Blob> {
  if (blob.size <= MAX_WEB_UPLOAD_BYTES) return blob;
  const img = new Image();
  const url = URL.createObjectURL(blob);
  img.src = url;
  await new Promise((resolve) => { img.onload = resolve; });
  URL.revokeObjectURL(url);

  const canvas = document.createElement('canvas');
  const scale = Math.sqrt(MAX_WEB_UPLOAD_BYTES / blob.size) * 0.8;
  canvas.width = Math.max(1, Math.round(img.width * scale));
  canvas.height = Math.max(1, Math.round(img.height * scale));
  const ctx = canvas.getContext('2d')!;
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error('Compression d’image impossible'))),
      'image/jpeg',
      0.85
    );
  });
}

/** Envoie une photo à l'API (stockage privé) et renvoie sa référence. */
export async function uploadImage(kind: 'garment' | 'person', asset: PickedImage): Promise<FileDto> {
  const form = new FormData();
  const name = asset.fileName ?? 'photo.jpg';
  if (Platform.OS === 'web') {
    const blob = await (await fetch(asset.uri)).blob();
    const compressed = await compressWebImage(blob);
    form.append('file', compressed, name);
  } else {
    form.append('file', { uri: asset.uri, name, type: asset.mimeType ?? 'image/jpeg' } as unknown as Blob);
  }
  form.append('kind', kind);
  const res = await apiRequest<{ file: FileDto }>('/files', { method: 'POST', form });
  return res.file;
}
