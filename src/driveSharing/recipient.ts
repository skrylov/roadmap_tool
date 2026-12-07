import { loadSharedRoadmap } from '../sharedRoadmap';
import type { RoadmapSnapshot } from '../persistence';
import type { Authorization, SharingService } from './service';

export type RecipientState =
  | { screen: 'authenticate'; feedback?: string }
  | { screen: 'picker'; cancelled?: true }
  | { screen: 'denied' | 'unavailable' | 'network' }
  | { screen: 'invalid' }
  | { screen: 'roadmap'; initial: RoadmapSnapshot };

export function recipientSharing(service: SharingService, fileId: string) {
  let authorization: Authorization | undefined;
  let busy = false;
  let state: RecipientState | undefined;

  async function retrieve(): Promise<RecipientState> {
    const result = await service.retrieve(fileId, authorization);
    if (!result.ok) {
      switch (result.reason) {
        case 'restricted': return { screen: authorization ? 'denied' : 'authenticate' };
        case 'per-file-required': return { screen: authorization ? 'picker' : 'authenticate' };
        default: return { screen: result.reason };
      }
    }
    try {
      return { screen: 'roadmap', ...(await loadSharedRoadmap(fileId, async () => result.value)) };
    } catch {
      return { screen: 'invalid' };
    }
  }

  async function run(action: () => Promise<RecipientState>) {
    if (busy) return;
    busy = true;
    try {
      state = await action();
      return state;
    } finally {
      busy = false;
    }
  }
  const load = () => run(retrieve);
  return {
    start: load,
    retry: load,
    connect: () => run(async () => {
      authorization = undefined;
      const result = await service.authorize('recipient');
      if (!result.ok) return {
        screen: 'authenticate',
        feedback: result.reason === 'cancelled' ? 'Google connection cancelled.' : "Couldn't connect to Google.",
      };
      const identity = await service.identity(result.value);
      if (!identity.ok) return { screen: 'authenticate', feedback: "Couldn't identify the connected Google account." };
      authorization = result.value;
      return retrieve();
    }),
    select: (selection: 'select' | 'cancel') => run(async () => {
      if (!authorization || state?.screen !== 'picker') return { screen: 'authenticate' };
      const result = await service.authorizeFile(authorization, fileId, selection);
      if (result.ok) return retrieve();
      return result.reason === 'cancelled' ? { screen: 'picker', cancelled: true } : { screen: 'denied' };
    }),
  };
}
