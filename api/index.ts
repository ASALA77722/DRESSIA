import type { IncomingMessage, ServerResponse } from 'node:http';
import handler from '../apps/api/src/index';

export default async function (req: IncomingMessage, res: ServerResponse): Promise<void> {
  if (req.url) {
    const parsed = new URL(req.url, 'http://localhost');
    const captured = parsed.searchParams.get('__dressia_path');
    if (captured !== null) {
      parsed.searchParams.delete('__dressia_path');
      const qs = parsed.searchParams.toString();
      req.url = `/api/${captured}${qs ? `?${qs}` : ''}`;
    }
  }
  return handler(req, res);
}
