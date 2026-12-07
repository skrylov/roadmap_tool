import { parseDriveReference } from './driveReference';
import { BodyReadError, readLimited } from './readLimited';
import type { SharedRoadmapProvider } from './sharedRoadmap';

export function driveReferenceFromFragment(fragment: string) {
  const fields = [...new URLSearchParams(fragment.slice(1))];
  return fields.length === new Set(fields.map(([key]) => key)).size
    ? parseDriveReference(Object.fromEntries(fields)) : null;
}

export class DriveAccessError extends Error {}
export class DriveUnavailableError extends Error {}
export class DriveNetworkError extends Error {}
export class DriveDataError extends Error {}
export class DriveServiceError extends Error {}

export function driveProvider(fragment: string, classifyAccessFailure = false, navigation?: AbortSignal): SharedRoadmapProvider {
  const reference = driveReferenceFromFragment(fragment);

  return async () => {
    if (!reference) throw new Error('Invalid Drive reference');
    const timeout = AbortSignal.timeout(20_000);
    const signal = navigation ? AbortSignal.any([navigation, timeout]) : timeout;
    const response = await fetch('/api/drive', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(reference),
      credentials: 'omit',
      cache: 'no-store',
      redirect: 'error',
      referrerPolicy: 'no-referrer',
      signal,
    }).catch((error: unknown) => {
      if (classifyAccessFailure) throw new DriveNetworkError('Drive request failed');
      throw error;
    });
    const json = response.headers.get('Content-Type')?.startsWith('application/json');
    if (classifyAccessFailure && (response.status === 404 || response.status === 502) && json) {
      let reason: unknown;
      try {
        const bytes = await readLimited(response, 16_384, signal);
        reason = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))?.error;
      } catch (error) {
        if (error instanceof BodyReadError || signal.aborted) throw new DriveNetworkError('Drive request failed');
      }
      if (response.status === 404 && reason === 'Roadmap could not be accessed.') {
        throw new DriveAccessError('Drive roadmap unavailable');
      }
      if (response.status === 502 && reason === 'Drive network request failed.') {
        throw new DriveNetworkError('Drive request failed');
      }
    }
    if (classifyAccessFailure && response.status === 410) {
      throw new DriveUnavailableError('Drive roadmap unavailable');
    }
    if (classifyAccessFailure && response.status === 504) {
      throw new DriveNetworkError('Drive request failed');
    }
    if (classifyAccessFailure && (response.status === 413 || response.status === 422)) {
      throw new DriveDataError('Invalid roadmap data');
    }
    if (classifyAccessFailure && (!response.ok || !json)) throw new DriveServiceError('Drive service unavailable');
    if (!response.ok || !json) {
      throw new Error('Drive roadmap unavailable');
    }
    return response.blob().catch((error: unknown) => {
      if (classifyAccessFailure) throw new DriveNetworkError('Drive request failed');
      throw error;
    });
  };
}
