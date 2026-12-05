// Configuration Metro de l'application mobile (Expo).
// En développement, le serveur Expo relaie les requêtes « /api/* » vers l'API locale : le navigateur
// (y compris derrière un proxy de prévisualisation) parle ainsi à une seule origine, sans CORS ni localhost.
const { getDefaultConfig } = require('expo/metro-config');
const http = require('node:http');

const config = getDefaultConfig(__dirname);

const API_HOST = process.env.API_PROXY_HOST ?? '127.0.0.1';
const API_PORT = Number(process.env.API_PROXY_PORT ?? process.env.PORT_API ?? 4000);

/** Transmet la requête telle quelle (méthode, en-têtes, corps en flux) à l'API locale. */
function proxyToApi(req, res) {
  const headers = { ...req.headers, host: `${API_HOST}:${API_PORT}` };
  // Le client réel est l'appelant du serveur Expo, pas le serveur lui-même.
  if (req.socket?.remoteAddress) headers['x-forwarded-for'] = req.socket.remoteAddress;

  const upstream = http.request(
    { host: API_HOST, port: API_PORT, method: req.method, path: req.url, headers },
    (upstreamRes) => {
      res.writeHead(upstreamRes.statusCode ?? 502, upstreamRes.headers);
      upstreamRes.pipe(res);
    }
  );

  upstream.on('error', () => {
    if (!res.headersSent) {
      res.writeHead(502, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    }
    res.end(
      JSON.stringify({
        error: {
          code: 'API_UNREACHABLE',
          message: "L'API locale ne répond pas. Démarrez-la avec « npm run dev:api » à la racine du dépôt.",
        },
      })
    );
  });

  req.pipe(upstream);
}

const previousEnhanceMiddleware = config.server?.enhanceMiddleware;

config.server = {
  ...config.server,
  enhanceMiddleware: (metroMiddleware, server) => {
    const enhanced = previousEnhanceMiddleware ? previousEnhanceMiddleware(metroMiddleware, server) : metroMiddleware;
    return (req, res, next) => {
      if (typeof req.url === 'string' && (req.url === '/api' || req.url.startsWith('/api/'))) {
        return proxyToApi(req, res);
      }
      return enhanced(req, res, next);
    };
  },
};

module.exports = config;
