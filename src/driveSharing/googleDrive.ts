import { readBackup } from '../backup';
import { parseDriveReference } from '../driveReference';
import { publicationLock, serializeRoadmap, type RoadmapSnapshot } from '../persistence';
import { isAccount, type Attempt, type PublicationRecord, type publicationStore } from './publicationStore';
import type { GoogleAuthorization } from './googleAuth';
import type { Account, AuthFailure, Authorization, DisconnectFailure, Publication, Result, WriteFailure } from './service';

const drive = 'https://www.googleapis.com/drive/v3';
const upload = 'https://www.googleapis.com/upload/drive/v3';
const fileFields = 'id,resourceKey,modifiedTime,trashed,mimeType,appProperties,capabilities(canEdit)';
const publicationProperty = 'lastrmPublicationOperation';
const failure = <T extends AuthFailure | WriteFailure | DisconnectFailure>(reason: T) => ({ ok: false, reason } as const);

export function googleDriveOwner(
  auth: GoogleAuthorization,
  config: string,
  store: ReturnType<typeof publicationStore>,
  locks: LockManager,
  fetchDrive: typeof fetch = fetch,
  newOperation = () => crypto.randomUUID(),
) {
  let session: { authorization: Authorization; token: string; expiresAt: number; account: Account } | undefined;
  const initialRecord = store.read();
  let disconnectId = initialRecord.disconnectId;

  function matches(record: PublicationRecord, previous?: Publication) {
    return record.disconnectId === disconnectId &&
      JSON.stringify(record.publication) === JSON.stringify(previous);
  }

  async function disconnect(previous: Publication): Promise<Result<void, DisconnectFailure>> {
    try {
      return await locks.request(publicationLock, { ifAvailable: true }, (lock) => {
        if (!lock) return failure('busy');
        const record = store.read();
        if (!matches(record, previous)) return failure('stale-association');
        if (record.attempt) return failure('uncertain');
        const nextId = newOperation();
        store.write({ disconnectId: nextId });
        disconnectId = nextId;
        return { ok: true, value: undefined };
      });
    } catch {
      return failure('write-failed');
    }
  }

  function active(authorization: Authorization) {
    return session?.authorization === authorization && session.expiresAt > Date.now() ? session : undefined;
  }

  async function request(url: string, token: string, init?: RequestInit) {
    const response = await fetchDrive(url, {
      ...init,
      credentials: 'omit',
      cache: 'no-store',
      redirect: 'error',
      referrerPolicy: 'no-referrer',
      signal: AbortSignal.timeout(20_000),
      headers: { ...init?.headers, Authorization: `Bearer ${token}` },
    });
    if (response.status === 401 && session?.token === token) session = undefined;
    return response;
  }

  async function authorize(): Promise<Result<Authorization, AuthFailure>> {
    session = undefined;
    const result = await auth.request();
    if (!result.ok) return result;
    try {
      const response = await request(`${drive}/about?fields=user(permissionId,emailAddress)`, result.value.value);
      if (!response.ok) return failure('auth-failed');
      const { user } = await response.json();
      const account = { id: user?.permissionId, email: user?.emailAddress };
      if (!isAccount(account)) return failure('auth-failed');
      const authorization = { accountId: account.id };
      session = { authorization, token: result.value.value, expiresAt: result.value.expiresAt, account };
      return { ok: true, value: authorization };
    } catch {
      return failure('auth-failed');
    }
  }

  async function write(
    authorization: Authorization,
    snapshot: RoadmapSnapshot,
    previous?: Publication,
  ): Promise<Result<Publication, WriteFailure>> {
    try {
      return await locks.request(publicationLock, { ifAvailable: true }, async (lock) => {
        const current = active(authorization);
        if (!lock || !current) return failure('write-failed');
        const record = store.read();
        if (!matches(record, previous)) return failure('stale-association');
        const target = record.attempt ?? previous;
        if (target && target.config !== config) return failure('incompatible-config');
        if (target && target.publisher.id !== current.account.id) return failure('wrong-account');
        return await writeLocked(record, current, snapshot);
      });
    } catch {
      return failure('write-failed');
    }
  }

  async function writeLocked(
    record: PublicationRecord,
    current: NonNullable<typeof session>,
    snapshot: RoadmapSnapshot,
  ): Promise<Result<Publication, WriteFailure>> {
    const { publication, attempt } = record;
    const target = attempt ?? publication;
    const headers: Record<string, string> = {};
    if (publication?.resourcekey) headers['X-Goog-Drive-Resource-Keys'] = `${publication.fileId}/${publication.resourcekey}`;

    if (target) {
      try {
        const response = await request(`${drive}/files/${target.fileId}?fields=${fileFields}`, current.token, { headers });
        if (response.ok) {
          const file = await response.json();
          if (file.id !== target.fileId || file.trashed !== false || file.mimeType !== 'application/json' ||
            file.capabilities?.canEdit !== true) return failure('inaccessible');
          if (attempt) return confirm(file, attempt, publication);
        } else if (attempt && (publication || response.status !== 404)) {
          return failure('uncertain');
        } else if (!attempt) {
          return failure(accessFailure(response.status));
        }
      } catch {
        return failure(attempt ? 'uncertain' : 'write-failed');
      }
    }

    const document = serializeRoadmap(snapshot);
    await readBackup(new Blob([document]));

    // Only retry an uncertain create after Drive returns 404, using the same ID.
    let fileId = target?.fileId;
    if (!fileId) {
      const response = await request(`${drive}/files/generateIds?count=1&space=drive`, current.token);
      if (!response.ok) return failure('write-failed');
      const { ids } = await response.json();
      const reference = parseDriveReference({ id: ids?.[0] });
      if (!reference) return failure('write-failed');
      fileId = reference.id;
    }

    if (!active(current.authorization)) return failure('write-failed');
    const pending = attempt ?? { fileId, publisher: current.account, config, operation: newOperation() };
    const metadata = {
      name: `${snapshot.name ?? 'Roadmap'}.json`,
      appProperties: { [publicationProperty]: pending.operation },
      ...(publication ? {} : { id: fileId, mimeType: 'application/json' }),
    };
    const boundary = `lastrm-${newOperation()}`;
    const body = [
      `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(metadata)}`,
      `--${boundary}\r\nContent-Type: application/json\r\n\r\n${document}`,
      `--${boundary}--\r\n`,
    ].join('\r\n');
    // Keep recovery information even if the page closes or confirming storage fails.
    store.write({ disconnectId, publication, attempt: pending });

    try {
      const path = publication ? `/files/${fileId}` : '/files';
      const response = await request(`${upload}${path}?uploadType=multipart&fields=${fileFields}`, current.token, {
        method: publication ? 'PATCH' : 'POST',
        headers: { ...headers, 'Content-Type': `multipart/related; boundary=${boundary}` },
        body,
      });
      if (response.ok) return confirm(await response.json(), pending, publication);
      if (attempt || ![400, 401, 403, 404, 413, 415, 422, 429].includes(response.status)) return failure('uncertain');
      store.write({ disconnectId, publication });
      return failure(publication ? accessFailure(response.status) : 'write-failed');
    } catch {
      return failure('uncertain');
    }
  }

  function confirm(file: Record<string, unknown>, attempt: Attempt, previous?: Publication): Result<Publication, WriteFailure> {
    const operation = (file.appProperties as Record<string, unknown> | undefined)?.[publicationProperty];
    const reference = parseDriveReference({ id: file.id, resourcekey: file.resourceKey });
    const publishedAt = typeof file.modifiedTime === 'string' ? Date.parse(file.modifiedTime) : NaN;
    if (!reference || reference.id !== attempt.fileId || operation !== attempt.operation ||
      file.trashed !== false || file.mimeType !== 'application/json' || !Number.isFinite(publishedAt) ||
      publishedAt <= 0 || (previous && publishedAt < previous.publishedAt)) return failure('uncertain');
    const publication = {
      fileId: reference.id,
      resourcekey: previous ? previous.resourcekey : reference.resourcekey,
      publisher: previous?.publisher ?? attempt.publisher,
      config,
      publishedAt,
    };
    try {
      store.write({ disconnectId, publication });
      return { ok: true, value: publication };
    } catch {
      return failure('uncertain');
    }
  }

  return {
    authorize,
    disconnect,
    initialRecord,
    isAuthorized: (authorization: Authorization) => Boolean(active(authorization)),
    async identity(authorization: Authorization): Promise<Result<Account, 'auth-failed'>> {
      const current = active(authorization);
      return current ? { ok: true, value: current.account } : failure('auth-failed');
    },
    publish: (authorization: Authorization, snapshot: RoadmapSnapshot) => write(authorization, snapshot),
    update: (authorization: Authorization, publication: Publication, snapshot: RoadmapSnapshot) =>
      write(authorization, snapshot, publication),
  };
}

function accessFailure(status: number) {
  return status === 403 ? 'inaccessible' : status === 404 ? 'deleted' : 'write-failed';
}
