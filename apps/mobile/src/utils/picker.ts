import * as ImagePicker from 'expo-image-picker';
import { Platform } from 'react-native';
import { apiRequest } from '../api/client';
import type { FileDto } from '../api/types';

export type PickedImage = ImagePicker.ImagePickerAsset;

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

/** Envoie une photo à l'API (stockage privé) et renvoie sa référence. */
export async function uploadImage(kind: 'garment' | 'person', asset: PickedImage): Promise<FileDto> {
  const form = new FormData();
  const name = asset.fileName ?? 'photo.jpg';
  if (Platform.OS === 'web') {
    const blob = await (await fetch(asset.uri)).blob();
    form.append('file', blob, name);
  } else {
    form.append('file', { uri: asset.uri, name, type: asset.mimeType ?? 'image/jpeg' } as unknown as Blob);
  }
  form.append('kind', kind);
  const res = await apiRequest<{ file: FileDto }>('/files', { method: 'POST', form });
  return res.file;
}
