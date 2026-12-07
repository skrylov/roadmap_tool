export class BodyTooLarge extends Error {}
export class BodyReadError extends Error {}

export async function readLimited(message: Request | Response, limit: number, signal: AbortSignal) {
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
      const { done, value } = await reader.read().catch(() => {
        throw new BodyReadError('Body stream interrupted');
      });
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
