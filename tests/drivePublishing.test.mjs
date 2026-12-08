import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { createServer } from 'vite';

const vite = await createServer({ server: { middlewareMode: true, ws: false }, appType: 'custom' });
after(() => vite.close());
const { googleAuthorization } = await vite.ssrLoadModule('/src/driveSharing/googleAuth.ts');
const { googleDriveOwner } = await vite.ssrLoadModule('/src/driveSharing/googleDrive.ts');
const { publicationStore, publicationKey } = await vite.ssrLoadModule('/src/driveSharing/publicationStore.ts');
const { ownerSharing } = await vite.ssrLoadModule('/src/driveSharing/owner.ts');
const { loadRoadmap, saveRoadmap, deserializeRoadmap, serializeRoadmap, storageKey, workspaceRevision, publicationLock, WorkspaceReplacedError } = await vite.ssrLoadModule('/src/persistence.ts');

const snapshot = {
  name: 'Synthetic roadmap', items: [], markers: [], includeWeekends: false, boardMode: 'Detailed', view: 'Board',
};
const id = 'synthetic-drive-file';
const resourcekey = 'synthetic-key';
const config = 'synthetic-config';
const account = { permissionId: 'publisher-id', emailAddress: 'publisher@example.com' };

function fixture() {
  const values = new Map();
  const storage = {
    getItem: (key) => values.get(key) ?? null,
    setItem(key, value) { values.set(key, value); },
  };
  const requests = [];
  let locked = false;
  const locks = {
    async request(_name, options, callback) {
      assert.equal(options.ifAvailable, true);
      if (locked) return callback(null);
      locked = true;
      try { return await callback({}); } finally { locked = false; }
    },
  };
  const auth = {
    prepare() {},
    async request() {
      return { ok: true, value: { value: 'synthetic-memory-token', expiresAt: Date.now() + 60_000 } };
    },
  };
  const files = new Map();
  let generated = 0;
  let time = Date.UTC(2026, 11, 7);
  const remote = {
    account,
    beforeUpload: undefined,
    afterUpload: undefined,
    getStatus: undefined,
    uploads: [],
  };
  async function fetchDrive(url, init) {
    requests.push({ url, init });
    assert.equal(init.headers.Authorization, 'Bearer synthetic-memory-token');
    assert.equal(init.credentials, 'omit');
    assert.equal(init.redirect, 'error');
    const { pathname } = new URL(url);
    if (pathname.endsWith('/about')) return Response.json({ user: remote.account });
    if (pathname.endsWith('/generateIds')) {
      return Response.json({ ids: [generated++ === 0 ? id : `${id}-${generated}`] });
    }
    if (init.method === 'POST' || init.method === 'PATCH') {
      const [, meta, roadmap] = init.body.split(/\r\n\r\n/);
      const metadata = JSON.parse(meta.split('\r\n--')[0]);
      const payload = deserializeRoadmap(roadmap.split('\r\n--')[0]);
      remote.uploads.push({ metadata, payload, method: init.method, pathname });
      const result = await remote.beforeUpload?.();
      if (result) return result;
      const fileId = init.method === 'POST' ? metadata.id : pathname.split('/').at(-1);
      if (init.method === 'PATCH') {
        assert.ok(files.has(fileId));
        assert.equal(init.headers['X-Goog-Drive-Resource-Keys'], `${fileId}/${resourcekey}`);
      }
      const file = { id: fileId, resourceKey: resourcekey, modifiedTime: new Date(++time).toISOString(),
        trashed: false, mimeType: 'application/json', appProperties: metadata.appProperties,
        capabilities: { canEdit: true } };
      files.set(fileId, file);
      await remote.afterUpload?.();
      return Response.json(file);
    }
    const file = files.get(pathname.split('/').at(-1));
    if (remote.getStatus) return new Response(null, { status: remote.getStatus });
    return file ? Response.json(file) : new Response(null, { status: 404 });
  }
  const store = publicationStore(storage, workspaceRevision(storage));
  const service = (identity = config) => googleDriveOwner(auth, identity, publicationStore(storage, workspaceRevision(storage)), locks, fetchDrive);
  return { values, storage, requests, remote, auth, store, service, files };
}

test('Disconnect AC-03–05: persist a local-only disconnect and publish independently with the active session', async () => {
  const { service, store, requests, files, remote, storage } = fixture();
  storage.setItem(storageKey, serializeRoadmap(snapshot));
  const controller = ownerSharing(service(), {});
  await controller.submit(snapshot);
  await controller.submit(snapshot);
  const previous = controller.snapshot().publication;
  const oldFile = files.get(previous.fileId);
  const count = requests.length;
  assert.equal(await controller.disconnect(), true);
  assert.equal(requests.length, count);
  assert.deepEqual(deserializeRoadmap(storage.getItem(storageKey)), snapshot);
  assert.equal(controller.snapshot().account.id, account.permissionId);
  assert.equal(controller.snapshot().publication, undefined);
  assert.equal(publicationStore(storage, workspaceRevision(storage)).read().publication, undefined);
  await controller.submit(snapshot);
  assert.notEqual(controller.snapshot().publication.fileId, previous.fileId);
  assert.equal(files.get(previous.fileId), oldFile);
  assert.deepEqual(remote.uploads.map(({ method }) => method), ['POST', 'POST']);
  assert.equal(requests.filter(({ url }) => url.includes('/about')).length, 1);
});

test('Disconnect AC-05: stale published and unpublished tabs cannot write after a disconnect', async () => {
  const { service, store, requests, auth } = fixture();
  const staleUnpublished = service();
  const staleAuth = (await staleUnpublished.authorize()).value;
  const writer = service();
  const publication = (await writer.publish((await writer.authorize()).value, snapshot)).value;
  const stalePublished = ownerSharing(service(), { publication });
  const request = auth.request;
  let finishAuthorization;
  auth.request = () => new Promise((resolve) => { finishAuthorization = resolve; });
  const update = stalePublished.submit(snapshot);
  const before = requests.length;
  assert.equal((await writer.disconnect(publication)).ok, true);
  assert.equal(requests.length, before);
  finishAuthorization(await request());
  await update;
  assert.match(stalePublished.snapshot().error, /another tab/);
  const after = requests.length;
  assert.deepEqual(await staleUnpublished.publish(staleAuth, snapshot), { ok: false, reason: 'stale-association' });
  assert.deepEqual(await service().disconnect(publication), { ok: false, reason: 'stale-association' });
  assert.equal(requests.length, after);
  assert.equal(store.read().publication, undefined);
});

test('Disconnect AC-05: pending and uncertain writes block disconnect even in a different tab', async () => {
  const { service, store, remote, requests } = fixture();
  const publisher = ownerSharing(service(), {});
  await publisher.submit(snapshot);
  await publisher.submit(snapshot);
  const publication = publisher.snapshot().publication;
  const otherTab = ownerSharing(service(), { publication });
  let uploadStarted;
  const started = new Promise((resolve) => { uploadStarted = resolve; });
  let failUpload;
  remote.beforeUpload = () => new Promise((_, reject) => {
    failUpload = reject;
    uploadStarted();
  });
  const update = publisher.submit(snapshot);
  await started;
  const count = requests.length;
  assert.equal(await publisher.disconnect(), false);
  assert.equal(await otherTab.disconnect(), false);
  assert.match(otherTab.snapshot().error, /Another tab/);
  failUpload(new Error('Lost connection'));
  await update;
  const pending = store.read();
  assert.ok(pending.attempt);
  assert.equal(await otherTab.disconnect(), false);
  assert.equal(otherTab.snapshot().uncertain, true);
  assert.deepEqual(store.read(), pending);
  assert.equal(requests.length, count);
});

test('Disconnect AC-05: storage failure preserves the confirmed association and allows a local retry', async () => {
  const { service, store, storage, requests } = fixture();
  const writer = service();
  const publication = (await writer.publish((await writer.authorize()).value, snapshot)).value;
  const controller = ownerSharing(service(), { publication });
  const count = requests.length;
  const setItem = storage.setItem;
  storage.setItem = () => { throw new Error('Quota'); };
  assert.equal(await controller.disconnect(), false);
  assert.deepEqual(controller.snapshot().publication, publication);
  assert.deepEqual(store.read().publication, publication);
  assert.match(controller.snapshot().error, /Couldn't disconnect/);
  storage.setItem = setItem;
  assert.equal(await controller.disconnect(), true);
  assert.equal(store.read().publication, undefined);
  assert.equal(requests.length, count);
});

test('AC-01: GIS requests just drive.file from the gesture and classifies cancellation, failure, and scope mismatch', async (t) => {
  let oauthConfig;
  let popupCount = 0;
  let next = () => oauthConfig.error_callback({ type: 'popup_closed' });
  globalThis.window = { google: { accounts: { oauth2: {
    initTokenClient(config) {
      oauthConfig = config;
      return { requestAccessToken() { popupCount++; next(); } };
    },
  } } } };
  t.after(() => { delete globalThis.window; });

  const oauth = googleAuthorization('synthetic-client');
  oauth.prepare();
  assert.equal(popupCount, 0);
  const cancelled = oauth.request();
  assert.equal(popupCount, 1);
  assert.deepEqual(await cancelled, { ok: false, reason: 'cancelled' });
  assert.equal(oauthConfig.scope, 'https://www.googleapis.com/auth/drive.file');
  assert.equal(oauthConfig.include_granted_scopes, false);
  next = () => oauthConfig.error_callback({ type: 'popup_failed_to_open' });
  assert.deepEqual(await oauth.request(), { ok: false, reason: 'auth-failed' });
  next = () => oauthConfig.callback({ access_token: 'synthetic-token', expires_in: 60, scope: 'different-scope' });
  assert.deepEqual(await oauth.request(), { ok: false, reason: 'auth-failed' });
  next = () => oauthConfig.callback({ access_token: 'synthetic-token', expires_in: 60, scope: oauthConfig.scope });
  assert.equal((await oauth.request()).value.value, 'synthetic-token');
});

test('AC-01–05, AC-07–08: connect, publish portable JSON, reopen without a token and explicitly update the same file', async () => {
  const { service, store, remote, requests, values } = fixture();
  const owner = ownerSharing(service(), {});
  assert.equal(requests.length, 0);
  await owner.submit(snapshot);
  assert.equal(owner.snapshot().account.email, account.emailAddress);
  assert.equal(remote.uploads.length, 0);

  await Promise.all([owner.submit(snapshot), owner.submit(snapshot)]);
  const first = owner.snapshot().publication;
  assert.equal(first.publisher.id, account.permissionId);
  assert.equal(first.resourcekey, resourcekey);
  assert.equal(first.config, config);
  assert.deepEqual(store.read().publication, first);
  assert.deepEqual(remote.uploads[0].payload, snapshot);
  assert.deepEqual(Object.keys(remote.uploads[0].metadata).sort(), ['appProperties', 'id', 'mimeType', 'name']);

  const restored = ownerSharing(service(), { publication: store.read().publication });
  assert.equal(restored.snapshot().account, undefined);
  const renamed = { ...snapshot, name: 'Updated synthetic roadmap' };
  await restored.submit(renamed);
  const latest = restored.snapshot().publication;
  assert.deepEqual(latest, { ...first, publishedAt: first.publishedAt + 1 });
  assert.equal(restored.snapshot().feedback, 'Published roadmap updated.');
  assert.deepEqual(remote.uploads.map(({ method }) => method), ['POST', 'PATCH']);
  assert.deepEqual(remote.uploads[1].payload, renamed);
  assert.equal([...values.values()].some((value) => value.includes('synthetic-memory-token')), false);
  assert.ok(requests.every(({ url }) => !url.includes('/permissions')));
});

test('AC-03 and AC-05: a lost response and failed final persistence recover only the intended file', async () => {
  const { service, store, storage, remote, requests } = fixture();
  const first = service();
  const firstAuth = (await first.authorize()).value;
  remote.afterUpload = () => { throw new Error('Lost response'); };
  assert.deepEqual(await first.publish(firstAuth, snapshot), { ok: false, reason: 'uncertain' });
  assert.equal(store.read().attempt.fileId, id);
  assert.equal(store.read().publication, undefined);

  const reopened = service();
  const reopenedAuth = (await reopened.authorize()).value;
  const setItem = storage.setItem;
  storage.setItem = () => { throw new Error('Quota'); };
  assert.deepEqual(await reopened.publish(reopenedAuth, snapshot), { ok: false, reason: 'uncertain' });
  assert.equal(store.read().attempt.fileId, id);
  storage.setItem = setItem;
  assert.equal((await reopened.publish(reopenedAuth, snapshot)).value.fileId, id);
  assert.equal(remote.uploads.length, 1);
  assert.equal(requests.filter(({ url }) => url.includes('generateIds')).length, 1);
});

test('AC-03: a Drive 404 check precedes a create retry with the same generated ID', async () => {
  const { service, remote, requests } = fixture();
  const owner = service();
  const authorization = (await owner.authorize()).value;
  remote.beforeUpload = () => { throw new Error('Timeout'); };
  assert.equal((await owner.publish(authorization, snapshot)).reason, 'uncertain');
  remote.beforeUpload = undefined;
  assert.ok((await owner.publish(authorization, snapshot)).ok);
  assert.deepEqual(remote.uploads.map(({ metadata }) => metadata.id), [id, id]);
  assert.match(requests.at(-2).url, /drive\/v3\/files\/synthetic-drive-file\?/);
});

test('AC-03: storage failure before upload sends no write and concurrent tabs create at most one file', async () => {
  const { service, storage, remote } = fixture();
  const first = service();
  const second = service();
  const firstAuth = (await first.authorize()).value;
  const secondAuth = (await second.authorize()).value;
  const setItem = storage.setItem;
  storage.setItem = () => { throw new Error('Quota'); };
  assert.equal((await first.publish(firstAuth, snapshot)).reason, 'write-failed');
  assert.equal(remote.uploads.length, 0);
  storage.setItem = setItem;
  const outcomes = await Promise.all([first.publish(firstAuth, snapshot), second.publish(secondAuth, snapshot)]);
  assert.equal(outcomes.filter(({ ok }) => ok).length, 1);
  assert.equal(remote.uploads.length, 1);
  assert.equal((await second.publish(secondAuth, snapshot)).reason, 'stale-association');
});

test('AC-04, AC-06–07: account, configuration, cancellation, deletion and expiry preserve the existing association', async () => {
  const { service, auth, remote, store, requests } = fixture();
  const owner = service();
  const token = (await owner.authorize()).value;
  const publication = (await owner.publish(token, snapshot)).value;
  remote.account = { ...account, permissionId: 'other-id' };
  const wrongAccountService = service();
  const wrongToken = (await wrongAccountService.authorize()).value;
  assert.equal((await wrongAccountService.update(wrongToken, publication, snapshot)).reason, 'wrong-account');
  const wrongConfigService = service('other-client');
  remote.account = account;
  const wrongConfigToken = (await wrongConfigService.authorize()).value;
  assert.equal((await wrongConfigService.update(wrongConfigToken, publication, snapshot)).reason, 'incompatible-config');

  const authorize = auth.request;
  auth.request = async () => ({ ok: false, reason: 'cancelled' });
  const reopened = ownerSharing(service(), { publication });
  await reopened.submit(snapshot);
  assert.match(reopened.snapshot().error, /cancelled/);
  assert.equal(reopened.snapshot().publication, publication);
  auth.request = authorize;

  remote.getStatus = 404;
  assert.equal((await owner.update(token, publication, snapshot)).reason, 'deleted');
  remote.getStatus = 401;
  assert.equal((await owner.update(token, publication, snapshot)).reason, 'write-failed');
  assert.equal(owner.isAuthorized(token), false);
  const count = requests.length;
  assert.equal((await owner.update(token, publication, snapshot)).reason, 'write-failed');
  assert.equal(requests.length, count);
  assert.equal(remote.uploads.length, 1);
  assert.deepEqual(store.read().publication, publication);
});

test('AC-04 and AC-07: an unconfirmed update preserves metadata and never blindly resends a PATCH', async () => {
  const { service, remote, store } = fixture();
  const owner = service();
  const token = (await owner.authorize()).value;
  const publication = (await owner.publish(token, snapshot)).value;
  remote.beforeUpload = () => { throw new Error('Uncertain update'); };
  assert.equal((await owner.update(token, publication, snapshot)).reason, 'uncertain');
  assert.deepEqual(store.read().publication, publication);
  remote.beforeUpload = undefined;
  assert.equal((await owner.update(token, publication, snapshot)).reason, 'uncertain');
  assert.equal(remote.uploads.length, 2);
  assert.deepEqual(store.read().publication, publication);
});

test('AC-05: restore changes the workspace identity atomically and leaves portable JSON unchanged', async (t) => {
  const { service, storage, store, values } = fixture();
  editorStorage(t, storage);
  const owner = service();
  const token = (await owner.authorize()).value;
  const publication = (await owner.publish(token, snapshot)).value;
  const revision = loadRoadmap().revision;
  await saveRoadmap({ ...snapshot, name: 'Renamed' }, revision);
  assert.deepEqual(publicationStore(storage, revision).read().publication, publication);
  const write = storage.setItem;
  storage.setItem = () => { throw new Error('Quota'); };
  await assert.rejects(saveRoadmap(snapshot, revision, true), /Quota/);
  assert.deepEqual(store.read().publication, publication);
  storage.setItem = write;
  const restored = await saveRoadmap(snapshot, revision, true);
  assert.deepEqual(publicationStore(storage, restored).read(), {});
  assert.throws(() => store.read(), /Workspace replaced/);
  assert.deepEqual(deserializeRoadmap(values.get(storageKey)), snapshot);
  assert.notEqual(values.get(storageKey), values.get(publicationKey));
  assert.doesNotMatch(serializeRoadmap(snapshot), /workspaceRevision|publisher|fileId/);
});

function editorStorage(t, storage) {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  let queue = Promise.resolve();
  globalThis.window = { localStorage: storage };
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: {
    locks: {
      request(name, callback) {
        assert.equal(name, publicationLock);
        const turn = queue.then(callback);
        queue = turn.catch(() => {});
        return turn;
      },
    },
  } });
  t.after(() => {
    delete globalThis.window;
    if (descriptor) Object.defineProperty(globalThis, 'navigator', descriptor);
    else delete globalThis.navigator;
  });
}

test('AC-05: restore waits for an autosave already performing its revision check', async (t) => {
  const { storage, values, store, service } = fixture();
  editorStorage(t, storage);
  const openRevision = loadRoadmap().revision;
  const owner = service();
  const token = (await owner.authorize()).value;
  await owner.publish(token, snapshot);

  const read = storage.getItem;
  const write = storage.setItem;
  const savedNames = [];
  let restore;
  storage.getItem = (key) => {
    const raw = read(key);
    if (key === storageKey && !restore) {
      // The other tab starts a restore between this tab's revision read and write.
      restore = saveRoadmap({ ...snapshot, name: 'Restored backup' }, openRevision, true);
    }
    return raw;
  };
  storage.setItem = (key, value) => {
    if (key === storageKey) savedNames.push(deserializeRoadmap(value).name);
    write(key, value);
  };

  await saveRoadmap({ ...snapshot, name: 'Autosave in progress' }, openRevision);
  assert.ok(restore);
  const restoredRevision = await restore;
  assert.notEqual(restoredRevision, openRevision);
  assert.deepEqual(savedNames, ['Autosave in progress', 'Restored backup']);
  assert.equal(deserializeRoadmap(values.get(storageKey)).name, 'Restored backup');
  assert.deepEqual(publicationStore(storage, restoredRevision).read(), {});
  assert.throws(() => store.read(), /Workspace replaced/);
});

test('AC-05: a stale editor cannot save across or after restore or adopt a new publication', async (t) => {
  const { storage, remote, service } = fixture();
  editorStorage(t, storage);
  const staleEditor = loadRoadmap();
  const oldOwner = service();
  const oldToken = (await oldOwner.authorize()).value;
  const previous = (await oldOwner.publish(oldToken, snapshot)).value;

  const restore = saveRoadmap({ ...snapshot, name: 'Restored backup' }, staleEditor.revision, true);
  const pendingEdit = saveRoadmap({ ...snapshot, name: 'Queued stale edit' }, staleEditor.revision);
  await assert.rejects(pendingEdit, WorkspaceReplacedError);
  const restoredRevision = await restore;
  assert.equal(loadRoadmap().revision, restoredRevision);
  assert.deepEqual(publicationStore(storage, restoredRevision).read(), {});

  // The stale tab stays bound to its load revision, even if its owner module
  // is initialized after the restored workspace establishes an association.
  publicationStore(storage, restoredRevision).write({
    publication: { ...previous, fileId: 'new-publication' },
  });
  const lateStore = publicationStore(storage, staleEditor.revision);
  assert.throws(() => lateStore.read(), /Workspace replaced/);
  assert.throws(() => lateStore.write({ publication: previous }), /Workspace replaced/);
  await assert.rejects(saveRoadmap({ ...snapshot, name: 'Later stale edit' }, staleEditor.revision), WorkspaceReplacedError);
  assert.equal((await oldOwner.update(oldToken, previous, snapshot)).ok, false);
  assert.equal(remote.uploads.length, 1);
  assert.equal(loadRoadmap().snapshot.name, 'Restored backup');
  assert.equal(publicationStore(storage, restoredRevision).read().publication.fileId, 'new-publication');
});
