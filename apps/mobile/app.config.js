// Configuration Expo dynamique : complète app.json sans le dupliquer.
//
// En développement derrière un proxy de prévisualisation (hôte public « https://<port>-<sandbox>.e2b.app »),
// le serveur Expo n'autorise par défaut que les requêtes de même origine ou locales. On déclare donc
// l'origine publique du serveur pour que les requêtes « /api/* » relayées vers l'API locale
// (voir metro.config.js) soient acceptées, quel que soit l'en-tête Host transmis par le proxy.
// La valeur est déduite de l'environnement : rien n'est figé dans le dépôt.

const previewOrigin =
  process.env.EXPO_PREVIEW_ORIGIN ??
  (process.env.E2B_SANDBOX_ID
    ? `https://${process.env.EXPO_PREVIEW_PORT ?? '8081'}-${process.env.E2B_SANDBOX_ID}.e2b.app`
    : null);

module.exports = ({ config }) => ({
  ...config,
  extra: {
    ...config.extra,
    ...(previewOrigin ? { router: { ...(config.extra?.router ?? {}), origin: previewOrigin } } : {}),
  },
});
