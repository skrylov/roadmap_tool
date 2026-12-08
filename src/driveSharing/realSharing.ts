import { googleAuthorization } from './googleAuth';
import { googleDriveOwner } from './googleDrive';
import { configError, ownerSharing, uncertainError, type OwnerState } from './owner';
import { publicationStore } from './publicationStore';

export { OwnerSharingDialog } from './SharingDialog';

export type DriveOwnerConfig = { clientId: string; pickerKey: string; projectNumber: string };

export function createOwner(config: DriveOwnerConfig, revision: string) {
  // A Picker key rotation does not change the owner OAuth client or Drive app.
  const identity = JSON.stringify([location.origin, config.clientId, config.projectNumber]);
  const auth = googleAuthorization(config.clientId);
  const initial: OwnerState = {};

  try {
    const store = publicationStore(localStorage, revision);
    const service = googleDriveOwner(auth, identity, store, navigator.locks);
    const { publication, attempt } = service.initialRecord;
    initial.publication = publication;
    initial.uncertain = Boolean(attempt);
    const target = attempt ?? publication;
    if (navigator.locks) auth.prepare();
    if (target && target.config !== identity) {
      initial.blocked = true;
      initial.error = configError;
    } else if (!navigator.locks) {
      initial.blocked = true;
      initial.error = "Couldn't prepare Google Drive sharing in this browser.";
    } else {
      if (attempt) initial.error = uncertainError;
    }
    return ownerSharing(service, initial, attempt?.publisher);
  } catch {
    return ownerSharing({
      async authorize() { return { ok: false, reason: 'auth-failed' }; },
      async identity() { return { ok: false, reason: 'auth-failed' }; },
      async publish() { return { ok: false, reason: 'write-failed' }; },
      async update() { return { ok: false, reason: 'write-failed' }; },
      async disconnect() { return { ok: false, reason: 'write-failed' }; },
    }, { blocked: true, error: "Couldn't read Google Drive publication details from browser storage." });
  }
}
