import type { IncomingMessage, ServerResponse } from 'node:http';
import handler from '../apps/api/src/index';
import { redactText } from '../apps/api/src/lib/redact';

export default async function (req: IncomingMessage, res: ServerResponse): Promise<void> {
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
}
