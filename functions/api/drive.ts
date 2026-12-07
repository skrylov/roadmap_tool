import { driveErrorReason } from '../../src/driveError';
import { BodyReadError, BodyTooLarge, readLimited } from '../../src/readLimited';
import { backupLimits, readBackup } from '../../src/backup';
import { parseDriveReference } from '../../src/driveReference';

const requestLimit = 1024;
const responseHeaders = {
  'Cache-Control': 'no-store',
  'Content-Type': 'application/json; charset=utf-8',
  'X-Content-Type-Options': 'nosniff',
};

function errorResponse(status: number, message: string) {
  return new Response(JSON.stringify({ error: message }), {
    status,
    headers: { ...responseHeaders, ...(status === 405 ? { Allow: 'POST' } : {}) },
  });
}

export async function onRequest({ request, env }: {
  request: Request;
  env: { GOOGLE_DRIVE_API_KEY?: string };
}) {
  const url = new URL(request.url);
  const production = url.origin === 'https://lastrm.app';
  const loopback = url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname);
  if ((!production && !loopback) || url.pathname !== '/api/drive') {
    return errorResponse(404, 'Drive retrieval unavailable.');
  }
  if (request.method !== 'POST') return errorResponse(405, 'Use POST.');
  if (request.headers.get('Origin') !== url.origin) return errorResponse(403, 'Request not allowed.');
  if (url.search) return errorResponse(400, 'Invalid Drive request.');
  if (request.headers.get('Content-Type')?.split(';', 1)[0].trim().toLowerCase() !== 'application/json') {
    return errorResponse(415, 'Use a JSON request body.');
  }
  const key = env.GOOGLE_DRIVE_API_KEY?.trim();
  if (!key || /[^A-Za-z0-9_-]/.test(key)) return errorResponse(503, 'Drive retrieval unavailable.');

  let reference;
  try {
    const bytes = await readLimited(request, requestLimit, AbortSignal.timeout(3_000));
    reference = parseDriveReference(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)));
  } catch (error) {
    if (error instanceof BodyTooLarge) return errorResponse(413, 'Request is too large.');
    return errorResponse(400, 'Invalid Drive request.');
  }
  if (!reference) return errorResponse(400, 'Invalid Drive request.');

  const { id, resourcekey } = reference;
  const headers = new Headers({ 'X-Goog-Api-Key': key, 'Cache-Control': 'no-cache' });
  if (resourcekey) headers.set('X-Goog-Drive-Resource-Keys', `${id}/${resourcekey}`);
  const signal = AbortSignal.timeout(12_000);

  let upstream: Response;
  try {
    upstream = await fetch(`https://www.googleapis.com/drive/v3/files/${id}?alt=media`, {
      headers, cache: 'no-store', redirect: 'manual', signal,
    });
  } catch {
    if (signal.aborted) return errorResponse(504, 'Drive retrieval timed out.');
    return errorResponse(502, 'Drive network request failed.');
  }

  try {
    if (upstream.status !== 200) {
      const mayBeRestricted = upstream.status === 403 || upstream.status === 404;
      const reason = mayBeRestricted ? await driveErrorReason(upstream, signal) : undefined;
      if (!mayBeRestricted) void upstream.body?.cancel().catch(() => {});
      if (upstream.status === 410) return errorResponse(410, 'Roadmap is no longer available.');
      // Drive uses notFound both for missing files and for absent read access.
      const accessDenied = upstream.status === 404 ? reason === 'notFound'
        : upstream.status === 403 && (reason === 'insufficientFilePermissions' || reason === 'appNotAuthorizedToFile');
      return accessDenied
        ? errorResponse(404, 'Roadmap could not be accessed.')
        : errorResponse(502, 'Drive retrieval unavailable.');
    }

    const bytes = await readLimited(upstream, backupLimits.bytes, signal);
    try {
      await readBackup(new Blob([bytes]));
    } catch {
      return errorResponse(422, 'Roadmap data is invalid.');
    }
    return new Response(bytes, { headers: responseHeaders });
  } catch (error) {
    if (signal.aborted) return errorResponse(504, 'Drive retrieval timed out.');
    if (error instanceof BodyReadError) return errorResponse(502, 'Drive network request failed.');
    if (error instanceof BodyTooLarge) return errorResponse(413, 'Roadmap is too large.');
    return errorResponse(502, 'Drive retrieval unavailable.');
  }
}
