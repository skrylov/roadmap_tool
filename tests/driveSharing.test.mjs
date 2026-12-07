import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { createServer } from 'vite';

const vite = await createServer({ server: { middlewareMode: true, ws: false }, appType: 'custom' });
after(() => vite.close());
const { driveProvider, DriveAccessError, DriveNetworkError } = await vite.ssrLoadModule('/src/driveProvider.ts');
const { createSharingMock, mockSharedUrl } = await vite.ssrLoadModule('/src/driveSharing/mock.ts');
const { ownerSharing } = await vite.ssrLoadModule('/src/driveSharing/owner.ts');
const { recipientSharing } = await vite.ssrLoadModule('/src/driveSharing/recipient.ts');
const { withPublicDriveRetrieval } = await vite.ssrLoadModule('/src/driveSharing/recipientProvider.ts');
const { readBackup } = await vite.ssrLoadModule('/src/backup.ts');

const snapshot = Object.freeze({ name: 'Synthetic roadmap', items: [], markers: [],
  includeWeekends: false, boardMode: 'Detailed', view: 'Board' });
const fileId = 'lastrm-mock-roadmap';
const noDelay = async () => {};
const makeOwner = (scenario = 'not-connected', delay = noDelay) => {
  const { service, account, publication } = createSharingMock(`?owner=${scenario}`, delay);
  return { service, controller: ownerSharing(service, { account, publication }) };
};
const makeRecipient = (scenario) => createSharingMock(`?recipient=${scenario}`, noDelay).service;

test('AC-02–04 and AC-07: explicit connection, publication and same-file update reject duplicate submissions', async (t) => {
  const { service, controller } = makeOwner();
  const authorize = t.mock.method(service, 'authorize');
  const publish = t.mock.method(service, 'publish');
  const update = t.mock.method(service, 'update');
  let action = controller.submit(snapshot);
  assert.equal(controller.snapshot().pending, 'Connecting…');
  await Promise.all([action, controller.submit(snapshot)]);
  assert.equal(authorize.mock.callCount(), 1);
  assert.equal(publish.mock.callCount(), 0);
  assert.equal(controller.snapshot().account.email, 'example@gmail.com');

  action = controller.submit(snapshot);
  assert.equal(controller.snapshot().pending, 'Publishing…');
  await Promise.all([action, controller.submit(snapshot)]);
  assert.equal(publish.mock.callCount(), 1);
  const previous = controller.snapshot().publication;
  assert.equal(previous.publisher.email, 'example@gmail.com');
  assert.ok(Number.isFinite(previous.publishedAt));
  const copied = mockSharedUrl('http://localhost:5173', previous.fileId);
  assert.equal(new URL(copied).hash, '#id=lastrm-mock-roadmap');

  action = controller.submit({ ...snapshot, name: 'Updated synthetic roadmap' });
  assert.equal(controller.snapshot().pending, 'Updating…');
  assert.equal(controller.snapshot().publication, previous);
  await Promise.all([action, controller.submit(snapshot)]);
  assert.equal(update.mock.callCount(), 1);
  const next = controller.snapshot().publication;
  assert.equal(next.fileId, previous.fileId);
  assert.ok(next.publishedAt > previous.publishedAt);
  assert.equal(controller.snapshot().feedback, 'Published roadmap updated.');
  const reader = recipientSharing(service, next.fileId);
  assert.equal((await reader.start()).screen, 'authenticate');
  assert.equal((await reader.connect()).initial.name, 'Updated synthetic roadmap');
});

test('AC-06: cancellation, identity failure, publication failure and uncertainty preserve state', async () => {
  for (const [scenario, message] of [
    ['auth-cancelled', /cancelled/], ['auth-failed', /connect/], ['identity-failed', /identify/],
    ['publish-failed', /publish/], ['publish-uncertain', /confirm whether/],
  ]) {
    const { controller } = makeOwner(scenario);
    await controller.submit(snapshot);
    if (controller.snapshot().account) await controller.submit(snapshot);
    assert.match(controller.snapshot().error, message, scenario);
    assert.equal(controller.snapshot().publication, undefined);
    if (scenario === 'publish-uncertain') {
      assert.equal(controller.snapshot().uncertain, true);
      const state = controller.snapshot();
      await controller.submit(snapshot);
      assert.equal(controller.snapshot(), state);
    }
  }
});

test('AC-04 and AC-06: restored publication reconnects on explicit update and retains details on failure', async (t) => {
  for (const [scenario, error] of [
    ['restored', undefined], ['wrong-account', /example@gmail.com/], ['update-failed', /local roadmap is unchanged/],
    ['inaccessible', /file still exists/], ['deleted', /file still exists/],
  ]) {
    const { controller, service } = makeOwner(scenario);
    const authorize = t.mock.method(service, 'authorize');
    const publish = t.mock.method(service, 'publish');
    const original = controller.snapshot().publication;
    assert.equal(controller.snapshot().account, undefined);
    assert.equal(authorize.mock.callCount(), 0);
    await controller.submit(snapshot);
    assert.equal(authorize.mock.callCount(), 1);
    assert.equal(publish.mock.callCount(), 0);
    assert.equal(controller.snapshot().publication.fileId, original.fileId);
    const result = await service.retrieve(original.fileId, { accountId: 'mock-reader' });
    const opened = await readBackup(result.value);
    if (error) {
      assert.match(controller.snapshot().error, error);
      assert.equal(controller.snapshot().feedback, undefined);
      assert.equal(controller.snapshot().publication, original);
      assert.equal(opened.name, 'Shared example roadmap');
    } else {
      assert.ok(controller.snapshot().publication.publishedAt > original.publishedAt);
      assert.equal(opened.name, snapshot.name);
    }
  }
});

test('AC-06: cancelling reconnect during explicit Update retains the original publication', async (t) => {
  const { controller, service } = makeOwner('reconnect-cancelled');
  const authorize = t.mock.method(service, 'authorize');
  const update = t.mock.method(service, 'update');
  const publish = t.mock.method(service, 'publish');
  const original = controller.snapshot().publication;
  assert.equal(controller.snapshot().account, undefined);
  assert.equal(authorize.mock.callCount(), 0);
  const attempt = controller.submit(snapshot);
  assert.equal(controller.snapshot().pending, 'Updating…');
  assert.equal(controller.snapshot().publication, original);
  await attempt;
  assert.equal(authorize.mock.callCount(), 1);
  assert.equal(update.mock.callCount(), 0);
  assert.equal(publish.mock.callCount(), 0);
  assert.equal(controller.snapshot().pending, undefined);
  assert.equal(controller.snapshot().feedback, undefined);
  assert.equal(controller.snapshot().publication, original);
  assert.match(controller.snapshot().error, /connection cancelled/);
});

test('AC-08 and AC-09: public retrieval never authorizes, restricted retrieval tries direct before Picker', async (t) => {
  const service = makeRecipient('per-file');
  const authorize = t.mock.method(service, 'authorize');
  const retrieve = t.mock.method(service, 'retrieve');
  const picker = t.mock.method(service, 'authorizeFile');
  const session = recipientSharing(service, fileId);
  assert.equal((await session.start()).screen, 'authenticate');
  assert.equal(authorize.mock.callCount(), 0);
  assert.deepEqual(retrieve.mock.calls[0].arguments, [fileId, undefined]);
  const connecting = session.connect();
  assert.equal(await session.connect(), undefined);
  assert.equal((await connecting).screen, 'picker');
  assert.equal(authorize.mock.callCount(), 1);
  assert.deepEqual(retrieve.mock.calls[1].arguments, [fileId, { accountId: 'mock-reader' }]);
  assert.equal(picker.mock.callCount(), 0);
  assert.deepEqual(await session.select('cancel'), { screen: 'picker', cancelled: true });
  assert.equal(retrieve.mock.callCount(), 2);
  const opened = await session.select('select');
  assert.equal(opened.screen, 'roadmap');
  assert.equal(opened.initial.name, 'Shared example roadmap');
  assert.equal(retrieve.mock.callCount(), 3);
  for (const scenario of ['public', 'restricted']) {
    const direct = recipientSharing(makeRecipient(scenario), fileId);
    const initial = await direct.start();
    assert.equal((scenario === 'public' ? initial : await direct.connect()).screen, 'roadmap');
  }
});

test('AC-10: malformed data, recipient errors and network errors remain distinct', async () => {
  for (const [scenario, screen] of [
    ['denied', 'denied'], ['unavailable', 'unavailable'], ['network', 'network'],
    ['auth-cancelled', 'authenticate'], ['auth-failed', 'authenticate'], ['identity-failed', 'authenticate'],
  ]) {
    const session = recipientSharing(makeRecipient(scenario), fileId);
    assert.equal((await session.start()).screen, 'authenticate');
    assert.equal((await session.connect()).screen, screen);
    if (screen === 'network' || screen === 'unavailable') {
      assert.equal(await session.connect(), undefined);
      assert.equal((await session.retry()).screen, screen);
    } else {
      assert.equal((await session.connect()).screen, screen);
    }
  }
  assert.equal((await recipientSharing(makeRecipient('initial-network'), fileId).start()).screen, 'network');
  assert.equal((await recipientSharing(makeRecipient('invalid-data'), fileId).start()).screen, 'invalid');
  const retry = recipientSharing(makeRecipient('wrong-account'), fileId);
  assert.equal((await retry.start()).screen, 'authenticate');
  assert.equal((await retry.connect()).screen, 'denied');
  assert.equal((await retry.connect()).screen, 'roadmap');
});

test('AC-08 and AC-10: only the endpoint access failure signals potential restricted access', async (t) => {
  let response = () => Response.json({ error: 'Roadmap could not be accessed.' }, { status: 404 });
  const fetch = t.mock.method(globalThis, 'fetch', () => Promise.resolve(response()));
  await assert.rejects(driveProvider('#id=', true)('drive'), /Invalid Drive reference/);
  assert.equal(fetch.mock.callCount(), 0);
  const provider = driveProvider('#id=valid-file', true);
  await assert.rejects(provider('drive'), DriveAccessError);
  for (const [status, message] of [[404, 'Drive retrieval unavailable.'], [422, 'Roadmap data is invalid.']]) {
    response = () => Response.json({ error: message }, { status });
    await assert.rejects(provider('drive'), (error) => !(error instanceof DriveAccessError));
  }
  response = () => Response.json({}, { status: 504 });
  await assert.rejects(provider('drive'), DriveNetworkError);
});

test('AC-10: retrying an initial network error reads again without authorizing', async (t) => {
  const service = makeRecipient('initial-network');
  const authorize = t.mock.method(service, 'authorize');
  const retrieve = t.mock.method(service, 'retrieve');
  const session = recipientSharing(service, fileId);
  assert.equal((await session.start()).screen, 'network');
  const retry = session.retry();
  assert.equal(await session.retry(), undefined);
  assert.equal((await retry).screen, 'network');
  assert.equal(authorize.mock.callCount(), 0);
  assert.deepEqual(retrieve.mock.calls.map(({ arguments: args }) => args), [[fileId, undefined], [fileId, undefined]]);
});

test('AC-10: retrying a network error after sign-in preserves authorization', async (t) => {
  const service = makeRecipient('network');
  const authorize = t.mock.method(service, 'authorize');
  const retrieve = t.mock.method(service, 'retrieve');
  const session = recipientSharing(service, fileId);
  assert.equal((await session.start()).screen, 'authenticate');
  assert.equal((await session.connect()).screen, 'network');
  assert.equal((await session.retry()).screen, 'network');
  assert.equal(authorize.mock.callCount(), 1);
  assert.equal(retrieve.mock.callCount(), 3);
  assert.equal(retrieve.mock.calls[2].arguments[1], retrieve.mock.calls[1].arguments[1]);
});

test('AC-10: a classified initial endpoint failure retries the provider and can open a valid roadmap', async (t) => {
  const path = '/api/drive';
  const endpointId = 'synthetic-endpoint-id';
  let requests = 0;
  t.mock.method(globalThis, 'fetch', (url, options) => {
    assert.equal(url, path);
    assert.deepEqual(JSON.parse(options.body), { id: endpointId });
    const response = ++requests === 1 ? Response.json({}, { status: 504 })
      : Response.json({ version: 1, ...snapshot });
    return Promise.resolve(response);
  });
  const service = withPublicDriveRetrieval(makeRecipient('restricted'), driveProvider(`#id=${endpointId}`, true));
  const authorize = t.mock.method(service, 'authorize');
  const session = recipientSharing(service, endpointId);
  assert.equal((await session.start()).screen, 'network');
  assert.equal(requests, 1);
  assert.equal((await session.retry()).initial.name, snapshot.name);
  assert.equal(requests, 2);
  assert.equal(authorize.mock.callCount(), 0);
});
