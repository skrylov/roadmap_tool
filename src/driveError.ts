import { readLimited } from './readLimited';

export async function driveErrorReason(response: Response, signal: AbortSignal): Promise<string | undefined> {
  try {
    const bytes = await readLimited(response, 16_384, signal);
    const { error } = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
    if (error?.details !== undefined && !Array.isArray(error.details)) return;
    const details = error?.details ?? [];
    const info = details.filter((entry: { '@type'?: string } | null) =>
      entry?.['@type'] === 'type.googleapis.com/google.rpc.ErrorInfo');
    // ErrorInfo can disambiguate a generic legacy reason. A malformed or
    // ambiguous ErrorInfo must not promote the legacy reason to an access error.
    const entries = info.length ? info : error?.errors;
    if (!Array.isArray(entries) || entries.length !== 1) return;
    const reason = entries[0]?.reason;
    return typeof reason === 'string' ? reason : undefined;
  } catch {
    signal.throwIfAborted();
  }
}
