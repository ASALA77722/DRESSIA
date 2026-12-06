const mod = require('../apps/api/dist/cjs/index.cjs');
const handler = mod.default || mod;
const redactText = mod.redactText || ((s) => s);

module.exports = async function (req, res) {
  try {
    if (req.url) {
      const parsed = new URL(req.url, 'http://localhost');
      const captured = parsed.searchParams.get('__dressia_path');
      if (captured !== null) {
        parsed.searchParams.delete('__dressia_path');
        const qs = parsed.searchParams.toString();
        req.url = `/api/${captured}${qs ? `?${qs}` : ''}`;
      }
    }
    await handler(req, res);
  } catch (err) {
    const safeDetail = err instanceof Error ? redactText(err.message) : 'Erreur inconnue';
    console.error('[vercel-api] Erreur fatale :', err instanceof Error ? err.name : 'Error', safeDetail);
    if (!res.headersSent) {
      res.statusCode = 500;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.end(
        JSON.stringify({
          error: {
            code: 'SERVER_BOOTSTRAP_ERROR',
            message: 'Le serveur n’a pas pu démarrer. Consultez les journaux Vercel.',
          },
        })
      );
    }
  }
};
