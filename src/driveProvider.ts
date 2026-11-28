import { parseDriveReference } from './driveReference';
import type { SharedRoadmapProvider } from './sharedRoadmap';

export function driveProvider(fragment: string): SharedRoadmapProvider {
  const fields = [...new URLSearchParams(fragment.slice(1))];
  const reference = fields.length === new Set(fields.map(([key]) => key)).size
    ? parseDriveReference(Object.fromEntries(fields)) : null;

  return async () => {
    if (!reference) throw new Error('Invalid Drive reference');
    const response = await fetch('/api/drive', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(reference),
      credentials: 'omit',
      cache: 'no-store',
      redirect: 'error',
      referrerPolicy: 'no-referrer',
      signal: AbortSignal.timeout(20_000),
    });
    if (!response.ok || !response.headers.get('Content-Type')?.startsWith('application/json')) {
      throw new Error('Drive roadmap unavailable');
    }
    return response.blob();
  };
}
