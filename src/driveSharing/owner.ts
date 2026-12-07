import type { RoadmapSnapshot } from '../persistence';
import type { Account, Authorization, Publication, OwnerService, WriteFailure } from './service';

export type OwnerState = {
  account?: Account;
  publication?: Publication;
  pending?: 'Connecting…' | 'Publishing…' | 'Updating…' | 'Disconnecting…';
  error?: string;
  feedback?: 'Published roadmap updated.';
  uncertain?: boolean;
  blocked?: boolean;
};

export const uncertainError = "Couldn't confirm whether the roadmap was published. Check Google Drive before trying again.";
export const configError = "This roadmap was published using a different Google Drive app configuration. Use the original configuration to update it.";

const accessError = "Couldn't access the published roadmap in Google Drive. Check that the file still exists and that you're using the correct Google account.";

export function ownerSharing(service: OwnerService, initial: OwnerState, recoveryPublisher?: Account) {
  let state = initial;
  let authorization: Authorization | undefined = initial.account && { accountId: initial.account.id };
  const listeners = new Set<() => void>();
  function change(patch: Partial<OwnerState>) {
    state = { ...state, ...patch };
    listeners.forEach((listen) => listen());
  }
  function writeError(reason: WriteFailure) {
    const publisher = state.publication?.publisher ?? recoveryPublisher;
    if (reason === 'wrong-account' && publisher) {
      return `This roadmap was published using ${publisher.email}. Connect that Google account to update it.`;
    }
    if (reason === 'incompatible-config') return configError;
    if (reason === 'stale-association') return 'Publication details changed in another tab. Reload this page before continuing.';
    if (reason === 'deleted' || reason === 'inaccessible') return accessError;
    if (reason === 'uncertain') return uncertainError;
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
    const publisher = state.publication?.publisher ?? recoveryPublisher;
    if (publisher && publisher.id !== identity.value.id) {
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
    async disconnect() {
      const { publication, pending, uncertain } = state;
      if (!publication || pending || uncertain) return false;
      change({ pending: 'Disconnecting…', error: undefined });
      try {
        const result = await service.disconnect(publication);
        if (!result.ok) {
          const error = result.reason === 'busy' ? 'Another tab is saving. Try disconnecting again.'
            : result.reason === 'write-failed' ? "Couldn't disconnect the published roadmap. Try again."
            : writeError(result.reason);
          change({ error, uncertain: result.reason === 'uncertain' });
          return false;
        }
        if (authorization && service.isAuthorized?.(authorization) === false) authorization = undefined;
        recoveryPublisher = undefined;
        change({ publication: undefined, feedback: undefined, account: authorization ? state.account : undefined,
          blocked: false });
        return true;
      } finally {
        change({ pending: undefined });
      }
    },
    async submit(snapshot: RoadmapSnapshot) {
      if (state.pending || state.blocked || (state.uncertain && !service.isAuthorized)) return;
      if (authorization && service.isAuthorized?.(authorization) === false) authorization = undefined;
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
        if (result.ok) change({ publication: result.value, uncertain: false, feedback: previous ? 'Published roadmap updated.' : undefined });
        else {
          if (service.isAuthorized?.(authorization!) === false || result.reason === 'wrong-account') {
            authorization = undefined;
            change({ account: undefined });
          }
          change({ error: writeError(result.reason), uncertain: result.reason === 'uncertain' && (!previous || Boolean(service.isAuthorized)) });
        }
      } finally {
        change({ pending: undefined });
      }
    },
  };
}
