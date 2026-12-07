import type { RoadmapSnapshot } from '../persistence';

export type Account = { id: string; email: string };
export type Authorization = { accountId: string };
export type Publication = { fileId: string; publisher: Account; publishedAt: number; resourcekey?: string; config?: string };
export type AuthFailure = 'cancelled' | 'auth-failed';
export type WriteFailure = 'write-failed' | 'uncertain' | 'wrong-account' | 'inaccessible' | 'deleted' | 'incompatible-config' | 'stale-association';
export type DisconnectFailure = 'write-failed' | 'uncertain' | 'stale-association' | 'busy';
export type ReadFailure = 'restricted' | 'per-file-required' | 'denied' | 'unavailable' | 'network' | 'invalid' | 'service' | 'expired';
export type Result<T, E> = { ok: true; value: T } | { ok: false; reason: E };

export type OwnerService = Pick<SharingService, 'authorize' | 'identity' | 'publish' | 'update'> & {
  isAuthorized?(authorization: Authorization): boolean;
  disconnect(publication: Publication): Promise<Result<void, DisconnectFailure>>;
};

export interface SharingService {
  authorize(role: 'owner' | 'recipient'): Promise<Result<Authorization, AuthFailure>>;
  identity(authorization: Authorization): Promise<Result<Account, 'auth-failed'>>;
  publish(authorization: Authorization, snapshot: RoadmapSnapshot): Promise<Result<Publication, WriteFailure>>;
  update(authorization: Authorization, publication: Publication, snapshot: RoadmapSnapshot): Promise<Result<Publication, WriteFailure>>;
  retrieve(fileId: string, authorization?: Authorization): Promise<Result<Blob, ReadFailure>>;
  authorizeFile(authorization: Authorization, fileId: string, selection: 'select' | 'cancel'): Promise<Result<void, 'cancelled' | 'denied'>>;
}
