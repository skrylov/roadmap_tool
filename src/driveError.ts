import { readLimited } from './readLimited';

export async function driveErrorReason(response: Response, signal: AbortSignal): Promise<string | undefined> {
  try {
    const bytes = await readLimited(response, 16_384, signal);
    const { error } = JSON.parse(new TextDecoder().decode(bytes));
    const details = Array.isArray(error?.details) ? error.details : [];
    const detail = details.find((entry: { '@type'?: string } | null) =>
      entry?.['@type'] === 'type.googleapis.com/google.rpc.ErrorInfo');
    const reason = detail?.reason ?? error?.errors?.[0]?.reason;
    return typeof reason === 'string' ? reason : undefined;
  } catch {
    signal.throwIfAborted();
  }
}
