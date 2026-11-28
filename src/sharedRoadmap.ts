import { readBackup } from './backup';

export type SharedRoadmapProvider = (id: string) => Promise<Blob>;

// undefined identifies the local app. null identifies an invalid shared URL.
export function sharedRoadmapId(pathname: string): string | null | undefined {
  if (pathname !== '/shared' && !pathname.startsWith('/shared/')) return undefined;
  return /^\/shared\/([A-Za-z0-9_-]+)\/?$/.exec(pathname)?.[1] ?? null;
}

export async function loadSharedRoadmap(id: string | null, provider?: SharedRoadmapProvider) {
  if (!id || !provider) throw new Error('Shared roadmap unavailable');
  const initial = await readBackup(await provider(id));
  return { initial };
}
