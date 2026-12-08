import { createExampleRoadmap } from '../exampleRoadmap';
import { serializeRoadmap } from '../persistence';
import type { Account, OwnerService, Publication, SharingService } from './service';

export const ownerScenarios = [
  'not-connected', 'connected', 'published', 'restored', 'long-details', 'auth-cancelled', 'auth-failed',
  'identity-failed', 'publish-failed', 'publish-uncertain', 'reconnect-cancelled', 'update-failed', 'wrong-account',
  'inaccessible', 'deleted',
] as const;
export const recipientScenarios = [
  'public', 'restricted', 'per-file', 'auth-cancelled', 'auth-failed', 'identity-failed',
  'denied', 'wrong-account', 'unavailable', 'network', 'initial-network', 'invalid-data', 'malformed-link',
] as const;

type OwnerScenario = typeof ownerScenarios[number];
type RecipientScenario = typeof recipientScenarios[number];
const owner: Account = { id: 'mock-owner', email: 'example@gmail.com' };
const reader: Account = { id: 'mock-reader', email: 'reader@example.test' };
const other: Account = { id: 'mock-other', email: 'another@example.test' };
const wrongReader: Account = { id: 'mock-wrong-reader', email: 'other-reader@example.test' };
const longOwner = { ...owner, email: `${'long.publisher.'.repeat(6)}example@example.test` };
const baseFileId = 'lastrm-mock-roadmap';
export const isMockFile = (fileId: string) => fileId === baseFileId || fileId === baseFileId + '_'.repeat(140) ||
  /^lastrm-mock-roadmap-\d+$/.test(fileId);
const success = <T>(value: T) => ({ ok: true as const, value });
const failure = <E extends string>(reason: E) => ({ ok: false as const, reason });

export function createSharingMock(search: string, delay = () => new Promise<void>((resolve) => setTimeout(resolve, 450))) {
  const query = new URLSearchParams(search);
  const ownerScenario = ownerScenarios.find((scenario) => scenario === query.get('owner')) ?? 'not-connected';
  const recipientScenario = recipientScenarios.find((scenario) => scenario === query.get('recipient')) ?? 'restricted';
  const publisher = ownerScenario === 'long-details' ? longOwner : owner;
  const fixture = { ...createExampleRoadmap(new Date()), name: 'Shared example roadmap' };
  const content = new Map<string, string>();
  const restored = ['restored', 'reconnect-cancelled', 'wrong-account', 'inaccessible', 'deleted', 'update-failed', 'long-details'].includes(ownerScenario);
  const account = ownerScenario === 'connected' || ownerScenario === 'published' ? publisher : undefined;
  const publication: Publication | undefined = restored || ownerScenario === 'published' ? {
    fileId: ownerScenario === 'long-details' ? baseFileId + '_'.repeat(140) : baseFileId,
    publisher, publishedAt: Date.now() - 3_600_000,
  } : undefined;
  let currentPublication = publication;
  let disconnectCount = 0;
  let publishUncertain = false;
  const grants = new Set<string>();
  let recipientAttempts = 0;

  const service: SharingService & OwnerService = {
    async authorize(role) {
      await delay();
      const scenario = role === 'owner' ? ownerScenario : recipientScenario;
      if (scenario === 'auth-cancelled' || scenario === 'reconnect-cancelled') return failure('cancelled');
      if (scenario === 'auth-failed') return failure('auth-failed');
      const account = role === 'owner' ? ownerScenario === 'wrong-account' ? other : publisher
        : recipientScenario === 'wrong-account' && recipientAttempts++ === 0 ? wrongReader : reader;
      return success({ accountId: account.id });
    },
    async identity(authorization) {
      const scenario = [reader.id, wrongReader.id].includes(authorization.accountId) ? recipientScenario : ownerScenario;
      if (scenario === 'identity-failed') return failure('auth-failed');
      const account = [publisher, reader, other, wrongReader].find(({ id }) => id === authorization.accountId);
      return account ? success(account) : failure('auth-failed');
    },
    async publish(authorization, snapshot) {
      await delay();
      if (currentPublication || publishUncertain || authorization.accountId !== publisher.id || ownerScenario === 'publish-failed') {
        return failure('write-failed');
      }
      if (ownerScenario === 'publish-uncertain') {
        publishUncertain = true;
        return failure('uncertain');
      }
      const fileId = disconnectCount ? `${baseFileId}-${disconnectCount}` : baseFileId;
      content.set(fileId, serializeRoadmap(snapshot));
      currentPublication = { fileId, publisher, publishedAt: Date.now() };
      return success(currentPublication);
    },
    async update(authorization, previous, snapshot) {
      await delay();
      if (authorization.accountId !== previous.publisher.id) return failure('wrong-account');
      if (previous.fileId !== currentPublication?.fileId || ownerScenario === 'deleted') return failure('deleted');
      if (ownerScenario === 'inaccessible') return failure('inaccessible');
      if (ownerScenario === 'update-failed') return failure('write-failed');
      content.set(previous.fileId, serializeRoadmap(snapshot));
      currentPublication = { ...previous, publishedAt: Math.max(Date.now(), previous.publishedAt + 1) };
      return success(currentPublication);
    },
    async disconnect(previous) {
      if (currentPublication !== previous) return failure('stale-association');
      currentPublication = undefined;
      disconnectCount++;
      return success(undefined);
    },
    async retrieve(fileId, authorization) {
      await delay();
      if (recipientScenario === 'initial-network') return failure('network');
      if (recipientScenario === 'invalid-data') return success(new Blob(['{"version":1,"items":null}']));
      if (recipientScenario !== 'public' && !authorization) return failure('restricted');
      if (recipientScenario === 'network') return failure('network');
      if (!isMockFile(fileId) || recipientScenario === 'unavailable') return failure('unavailable');
      if (recipientScenario === 'denied' || authorization?.accountId === wrongReader.id) return failure('denied');
      if (recipientScenario === 'per-file' && !grants.has(`${authorization?.accountId}/${fileId}`)) {
        return failure('per-file-required');
      }
      return success(new Blob([content.get(fileId) ?? serializeRoadmap(fixture)]));
    },
    async authorizeFile(authorization, fileId, selection) {
      await delay();
      if (selection === 'cancel') return failure('cancelled');
      if (recipientScenario !== 'per-file' || !isMockFile(fileId) || authorization.accountId !== reader.id) {
        return failure('denied');
      }
      grants.add(`${authorization.accountId}/${fileId}`);
      return success(undefined);
    },
  };
  return { service, account, publication };
}

export function mockSharedUrl(origin: string, fileId: string, scenario = 'restricted') {
  return `${origin}/shared/drive?drive-sharing=mock&recipient=${scenario}#id=${fileId}`;
}
