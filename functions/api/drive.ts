import { backupLimits, readBackup } from '../../src/backup';
import { parseDriveReference } from '../../src/driveReference';

const requestLimit = 1024;
const responseHeaders = {
  'Cache-Control': 'no-store',
  'Content-Type': 'application/json; charset=utf-8',
  'X-Content-Type-Options': 'nosniff',
};

class BodyTooLarge extends Error {}

async function readLimited(message: Request | Response, limit: number, signal: AbortSignal) {
  const stream = message.body;
  if (!stream) throw new Error('Empty body');
  if (Number(message.headers.get('Content-Length')) > limit) {
    void stream.cancel().catch(() => {});
    throw new BodyTooLarge();
  }

  const reader = stream.getReader();
  const cancel = () => { void reader.cancel().catch(() => {}); };
  const chunks: Uint8Array[] = [];
  let size = 0;
  signal.addEventListener('abort', cancel, { once: true });
  try {
    signal.throwIfAborted();
    while (true) {
      const { done, value } = await reader.read();
      signal.throwIfAborted();
      if (done) break;
      size += value.byteLength;
      if (size > limit) throw new BodyTooLarge();
      chunks.push(value);
    }
  } catch (error) {
    cancel();
    throw error;
  } finally {
    signal.removeEventListener('abort', cancel);
    reader.releaseLock();
  }

  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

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

  try {
    const upstream = await fetch(`https://www.googleapis.com/drive/v3/files/${id}?alt=media`, {
      headers, cache: 'no-store', redirect: 'manual', signal,
    });
    if (upstream.status !== 200) {
      void upstream.body?.cancel().catch(() => {});
      return upstream.status === 403 || upstream.status === 404 || upstream.status === 410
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
    if (error instanceof BodyTooLarge) return errorResponse(413, 'Roadmap is too large.');
    return errorResponse(502, 'Drive retrieval unavailable.');
  }
}
