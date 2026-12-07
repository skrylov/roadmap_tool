import { BodyTooLarge, readLimited } from './readLimited';

export async function driveErrorReason(response: Response, signal: AbortSignal): Promise<string | undefined> {
  if (!response.body) return;
  const bytes = await readLimited(response, 16_384, signal).catch((error: unknown) => {
    if (error instanceof BodyTooLarge) return;
    throw error;
  });
  if (!bytes) return;
  try {
    const { error } = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
    if (error?.code !== undefined && error.code !== response.status) return;
    const status = response.status === 404 ? 'NOT_FOUND' : 'PERMISSION_DENIED';
    if (error?.status !== undefined && error.status !== status) return;
    // Drive documents these file errors in errors[] under the global domain.
    // Its documentation does not map typed details to these file reasons.
    // Treat additional details as unclassified instead of combining formats.
    if (error?.details !== undefined && (!Array.isArray(error.details) || error.details.length)) return;
    const entries = error?.errors;
    if (!Array.isArray(entries) || entries.length !== 1) return;
    const entry = entries[0];
    if (entry?.domain === 'global' && typeof entry.reason === 'string') return entry.reason;
  } catch {
    // Malformed error payloads cannot signal restricted access.
  }
}
