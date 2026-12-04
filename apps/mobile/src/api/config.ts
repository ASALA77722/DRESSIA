import Constants from 'expo-constants';
import { Platform } from 'react-native';

/**
 * URL de base de l'API.
 * 1. EXPO_PUBLIC_API_URL si défini (obligatoire pour un export Web statique et recommandé sur appareil réel) ;
 * 2. sur le Web : requêtes relatives sur la même origine. Le serveur de développement Expo les relaie vers
 *    l'API locale (voir metro.config.js) ; en local, l'API est appelée directement sur son port ;
 * 3. sur mobile : `extra.apiUrl` de app.json (http://localhost:4000 par défaut, à remplacer par le serveur de production).
 */
function resolveBaseUrl(): string {
  const env = process.env.EXPO_PUBLIC_API_URL;
  if (env) return env.replace(/\/$/, '');
  if (Platform.OS === 'web' && typeof window !== 'undefined') {
    const { protocol, hostname } = window.location;
    if (hostname === 'localhost' || hostname === '127.0.0.1') return `${protocol}//${hostname}:4000`;
    return '';
  }
  const extra = Constants.expoConfig?.extra as { apiUrl?: string } | undefined;
  return (extra?.apiUrl ?? 'http://localhost:4000').replace(/\/$/, '');
}

export const API_BASE_URL = resolveBaseUrl();
export const API_URL = `${API_BASE_URL}/api/v1`;

/** Transforme un chemin relatif renvoyé par l'API en URL absolue utilisable par <Image>. */
export function absoluteUrl(path: string | null | undefined): string | null {
  if (!path) return null;
  if (/^https?:\/\//i.test(path)) return path;
  return `${API_BASE_URL}${path}`;
}
