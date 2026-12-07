import { driveErrorReason } from '../driveError';
import { backupLimits } from '../backup';
import type { DriveReference } from '../driveReference';
import { BodyTooLarge, readLimited } from '../readLimited';
import { googleAuthorization, type GoogleAuthorization } from './googleAuth';
import type { DriveOwnerConfig } from './realSharing';
import { recipientSharing, type RecipientService } from './recipient';
import type { Authorization, ReadFailure, Result } from './service';
import './sharing.css';

export { RecipientSharing } from './RecipientSharing';

export function googleDriveRecipient(
  config: DriveOwnerConfig, reference: DriveReference, navigation: AbortSignal,
  auth: GoogleAuthorization = googleAuthorization(config.clientId), fetchDrive: typeof fetch = fetch,
  selectFile = async (...args: Parameters<typeof import('./googlePicker').selectGoogleFile>) =>
    (await import('./googlePicker')).selectGoogleFile(...args),
  isCurrent = () => !navigation.aborted,
): RecipientService {
  type Token = { value: string; expiresAt: number };
  let session: { authorization: Authorization; token: Token; selected: boolean } | undefined;
  navigation.addEventListener('abort', () => { session = undefined; }, { once: true });
  const active = (authorization?: Authorization) =>
    session && session.authorization === authorization && session.token.expiresAt > Date.now() ? session : undefined;

  return {
    async authorize() {
      session = undefined;
      if (!isCurrent()) return { ok: false, reason: 'cancelled' };
      const result = await auth.request();
      if (!result.ok) return result;
      if (!isCurrent()) return { ok: false, reason: 'cancelled' };
      // The SDK selects the account. The recipient needs no identity lookup.
      const authorization = { accountId: '' };
      session = { authorization, token: result.value, selected: false };
      return { ok: true, value: authorization };
    },
    async retrieve(fileId, authorization): Promise<Result<Blob, ReadFailure>> {
      if (!isCurrent() || fileId !== reference.id) return { ok: false, reason: 'denied' };
      const current = active(authorization);
      if (!current) {
        session = undefined;
        return { ok: false, reason: 'expired' };
      }
      const signal = AbortSignal.any([navigation, AbortSignal.timeout(20_000)]);
      const headers = new Headers({ Authorization: `Bearer ${current.token.value}` });
      if (reference.resourcekey) headers.set('X-Goog-Drive-Resource-Keys', `${reference.id}/${reference.resourcekey}`);
      try {
        const response = await fetchDrive(
          `https://www.googleapis.com/drive/v3/files/${reference.id}?alt=media&supportsAllDrives=true`,
          { headers, cache: 'no-store', credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer', signal },
        );
        signal.throwIfAborted();
        if (response.status === 200) {
          return { ok: true, value: new Blob([await readLimited(response, backupLimits.bytes, signal)]) };
        }
        const mayBeRestricted = response.status === 403 || response.status === 404;
        const reason = mayBeRestricted ? await driveErrorReason(response, signal) : undefined;
        if (!mayBeRestricted) void response.body?.cancel().catch(() => {});
        if (response.status === 401) {
          session = undefined;
          return { ok: false, reason: 'expired' };
        }
        // Drive can mask absent read access as notFound. Restrict any recovery
        // to the requested file and stop offering it after a confirmed selection.
        const mayNeedGrant = response.status === 404 ? reason === 'notFound' : reason === 'appNotAuthorizedToFile';
        if (mayNeedGrant) {
          return { ok: false, reason: current.selected ? 'denied' : 'per-file-required' };
        }
        if (response.status === 410) return { ok: false, reason: 'unavailable' };
        if (response.status === 403 && reason === 'insufficientFilePermissions') return { ok: false, reason: 'denied' };
        if (response.status === 403 && reason === 'fileNotDownloadable') return { ok: false, reason: 'invalid' };
        return { ok: false, reason: 'service' };
      } catch (error) {
        return { ok: false, reason: error instanceof BodyTooLarge ? 'invalid' : 'network' };
      }
    },
    async authorizeFile(authorization, fileId, selection) {
      if (!isCurrent() || selection === 'cancel') return { ok: false, reason: 'cancelled' };
      if (fileId !== reference.id) return { ok: false, reason: 'denied' };
      const current = active(authorization);
      if (!current) {
        session = undefined;
        return { ok: false, reason: 'expired' };
      }
      try {
        const result = await selectFile(config, reference.id, current.token, navigation);
        if (!isCurrent()) return { ok: false, reason: 'cancelled' };
        if (!active(authorization)) {
          session = undefined;
          return { ok: false, reason: 'expired' };
        }
        if (result.ok) current.selected = true;
        return result;
      } catch {
        return { ok: false, reason: 'picker-failed' };
      }
    },
  };
}

export function createRecipient(config: DriveOwnerConfig, reference: DriveReference, navigation: AbortSignal, current: () => boolean) {
  const auth = googleAuthorization(config.clientId);
  auth.prepare();
  return recipientSharing(googleDriveRecipient(config, reference, navigation, auth, undefined, undefined, current), reference.id, navigation,
    { screen: 'authenticate' });
}
