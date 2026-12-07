import { loadSharedRoadmap } from '../sharedRoadmap';
import type { RoadmapSnapshot } from '../persistence';
import type { Authorization, Result, SharingService } from './service';

export type RecipientState =
  | { screen: 'authenticate'; feedback?: string }
  | { screen: 'picker'; cancelled?: true; feedback?: string }
  | { screen: 'denied' | 'unavailable' | 'network' | 'service' }
  | { screen: 'invalid' }
  | { screen: 'roadmap'; initial: RoadmapSnapshot };

export type PickerFailure = 'cancelled' | 'denied' | 'picker-failed' | 'expired';
export type RecipientService = Pick<SharingService, 'authorize' | 'retrieve'> & {
  identity?: SharingService['identity'];
  authorizeFile(authorization: Authorization, fileId: string, selection: 'select' | 'cancel'):
    Promise<Result<void, PickerFailure>>;
};

export function recipientSharing(
  service: RecipientService, fileId: string, navigation?: AbortSignal, initial?: RecipientState,
) {
  let authorization: Authorization | undefined;
  let busy = false;
  let state = initial;

  function expired(): RecipientState {
    authorization = undefined;
    return { screen: 'authenticate', feedback: 'Google access expired. Connect again to continue.' };
  }

  async function retrieve(): Promise<RecipientState> {
    const result = await service.retrieve(fileId, authorization);
    if (!result.ok) {
      switch (result.reason) {
        case 'restricted': return { screen: authorization ? 'denied' : 'authenticate' };
        case 'per-file-required': return { screen: authorization ? 'picker' : 'authenticate' };
        case 'expired': return expired();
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
    if (busy || navigation?.aborted) return;
    busy = true;
    try {
      const next = await action();
      if (!navigation?.aborted) {
        state = next;
        return next;
      }
    } finally {
      busy = false;
    }
  }
  const load = () => run(retrieve);
  async function connect() {
    if (state?.screen !== 'authenticate' && state?.screen !== 'picker' && state?.screen !== 'denied') return;
    return run(async () => {
      authorization = undefined;
      const result = await service.authorize('recipient');
      if (!result.ok) return {
        screen: 'authenticate',
        feedback: result.reason === 'cancelled' ? 'Google connection cancelled.' : "Couldn't connect to Google.",
      };
      if (navigation?.aborted) return { screen: 'authenticate' };
      const identity = await service.identity?.(result.value);
      if (identity && !identity.ok) return { screen: 'authenticate', feedback: "Couldn't identify the connected Google account." };
      if (navigation?.aborted) return { screen: 'authenticate' };
      authorization = result.value;
      return retrieve();
    });
  }
  return {
    start: () => initial ? Promise.resolve(initial) : load(),
    retry: load,
    connect,
    select: (selection: 'select' | 'cancel') => run(async () => {
      if (!authorization || state?.screen !== 'picker') return { screen: 'authenticate' };
      const result = await service.authorizeFile(authorization, fileId, selection);
      if (navigation?.aborted) return { screen: 'authenticate' };
      if (result.ok) {
        const next = await retrieve();
        return next.screen === 'picker' ? { screen: 'denied' } : next;
      }
      switch (result.reason) {
        case 'expired': return expired();
        case 'picker-failed': return { screen: 'picker', feedback: "Couldn't open Google Picker. Try again." };
        case 'cancelled': return { screen: 'picker', cancelled: true };
        default: return { screen: 'denied' };
      }
    }),
  };
}
