import { parseDriveReference } from '../driveReference';
import { workspaceRevision } from '../persistence';
import type { Account, Publication } from './service';

export const publicationKey = 'little-roadmap-drive-publication';
export type Attempt = { fileId: string; publisher: Account; config: string; operation: string };
export type PublicationRecord = { publication?: Publication; attempt?: Attempt; disconnectId?: string };

export function isAccount(value: unknown): value is Account {
  const account = value as Account | null;
  return !!account && typeof account.id === 'string' && account.id.trim().length > 0 &&
    typeof account.email === 'string' && /^[^\s@]+@[^\s@]+$/.test(account.email);
}

export function publicationStore(storage: Storage, revision: string) {
  return {
    read(): PublicationRecord {
      if (workspaceRevision(storage) !== revision) throw new Error('Workspace replaced');
      const raw = storage.getItem(publicationKey);
      if (!raw) return {};
      const record = JSON.parse(raw);
      if (record?.version !== 1 || typeof record.revision !== 'string') throw new Error('Invalid publication record');
      if (record.revision !== revision) return {};

      const { publication, attempt, disconnectId } = record;
      if (disconnectId !== undefined && (typeof disconnectId !== 'string' ||
        !/^[a-f0-9-]{36}$/.test(disconnectId))) throw new Error('Invalid disconnection record');
      if (publication !== undefined && (!publication || !validTarget(publication) ||
        !parseDriveReference({ id: publication.fileId, resourcekey: publication.resourcekey }) ||
        !Number.isFinite(publication.publishedAt) || publication.publishedAt <= 0)) throw new Error('Invalid publication');
      if (attempt !== undefined && (!attempt || !validTarget(attempt) ||
        typeof attempt.operation !== 'string' || !/^[a-f0-9-]{36}$/.test(attempt.operation) ||
        (publication && (attempt.fileId !== publication.fileId || attempt.config !== publication.config ||
          attempt.publisher.id !== publication.publisher.id)))) throw new Error('Invalid publication attempt');
      return { publication, attempt, disconnectId };
    },
    write(record: PublicationRecord) {
      if (workspaceRevision(storage) !== revision) throw new Error('Workspace replaced');
      storage.setItem(publicationKey, JSON.stringify({ version: 1, revision, ...record }));
    },
  };
}

function validTarget(target: Attempt | Publication) {
  return parseDriveReference({ id: target.fileId }) && isAccount(target.publisher) &&
    typeof target.config === 'string' && target.config.length > 0;
}
