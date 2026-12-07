import type { RoadmapSnapshot } from '../persistence';
import type { Account, Authorization, Publication, SharingService, WriteFailure } from './service';

export type OwnerState = {
  account?: Account;
  publication?: Publication;
  pending?: 'Connecting…' | 'Publishing…' | 'Updating…';
  error?: string;
  feedback?: 'Published roadmap updated.';
  uncertain?: boolean;
};

const accessError = "Couldn't access the published roadmap in Google Drive. Check that the file still exists and that you're using the correct Google account.";

export function ownerSharing(service: SharingService, initial: OwnerState) {
  let state = initial;
  let authorization: Authorization | undefined = initial.account && { accountId: initial.account.id };
  const listeners = new Set<() => void>();
  function change(patch: Partial<OwnerState>) {
    state = { ...state, ...patch };
    listeners.forEach((listen) => listen());
  }
  function writeError(reason: WriteFailure) {
    if (reason === 'wrong-account' && state.publication) {
      return `This roadmap was published using ${state.publication.publisher.email}. Connect that Google account to update it.`;
    }
    if (reason === 'deleted' || reason === 'inaccessible') return accessError;
    if (reason === 'uncertain') return "Couldn't confirm whether the roadmap was published. Check Google Drive before trying again.";
    return state.publication ? "Couldn't update the published roadmap. Your local roadmap is unchanged."
      : "Couldn't publish the roadmap. Your local roadmap is unchanged.";
  }
  async function connect() {
    const result = await service.authorize('owner');
    if (!result.ok) {
      change({ error: result.reason === 'cancelled' ? 'Google Drive connection cancelled.' : "Couldn't connect to Google Drive." });
      return false;
    }
    const identity = await service.identity(result.value);
    if (!identity.ok) {
      change({ error: "Couldn't identify the connected Google account." });
      return false;
    }
    if (state.publication && state.publication.publisher.id !== identity.value.id) {
      change({ error: writeError('wrong-account') });
      return false;
    }
    authorization = result.value;
    change({ account: identity.value });
    return true;
  }
  return {
    snapshot: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    async submit(snapshot: RoadmapSnapshot) {
      if (state.pending || state.uncertain) return;
      const previous = state.publication;
      change({ pending: previous ? 'Updating…' : authorization ? 'Publishing…' : 'Connecting…',
        error: undefined, feedback: undefined });
      try {
        if (!authorization && !await connect()) return;
        // A first connection ends here. An explicit update may reconnect and continue.
        if (!previous && state.pending === 'Connecting…') return;
        const result = previous
          ? await service.update(authorization!, previous, snapshot)
          : await service.publish(authorization!, snapshot);
        if (result.ok) change({ publication: result.value, feedback: previous ? 'Published roadmap updated.' : undefined });
        else change({ error: writeError(result.reason), uncertain: !previous && result.reason === 'uncertain' });
      } finally {
        change({ pending: undefined });
      }
    },
  };
}
