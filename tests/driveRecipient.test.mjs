import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';

const vite = await createServer({ server: { middlewareMode: true, ws: false }, appType: 'custom' });
after(() => vite.close());
const { googleDriveRecipient } = await vite.ssrLoadModule('/src/driveSharing/realRecipient.tsx');
const { RecipientActions } = await vite.ssrLoadModule('/src/driveSharing/RecipientSharing.tsx');
const { recipientSharing } = await vite.ssrLoadModule('/src/driveSharing/recipient.ts');
const { selectGoogleFile } = await vite.ssrLoadModule('/src/driveSharing/googlePicker.ts');

const config = { clientId: 'test-client', projectNumber: '1', pickerKey: 'test-picker' };
const reference = { id: 'target-file', resourcekey: 'target-key' };
const snapshot = { version: 1, name: 'Synthetic roadmap', items: [], markers: [],
  includeWeekends: false, boardMode: 'Detailed', view: 'Board' };
const token = (value) => ({ value, expiresAt: Date.now() + 60_000 });
const success = (value) => ({ ok: true, value });
const error = (status, reason) => Response.json({ error: { code: status, errors: [{ domain: 'global', reason }] } }, { status });

test('AC-02?06: exact-file grants, fresh tokens, account ACL and revocation in a synthetic Drive model', async () => {
  let shared = true;
  let granted = false;
  let account = 'recipient';
  let revoked = false;
  let pickerCalls = 0;
  let requests = 0;
  const auth = { async request() { return success(token(`${account}-${++requests}`)); } };
  const fetchDrive = async (url, options) => {
    assert.equal(url, 'https://www.googleapis.com/drive/v3/files/target-file?alt=media&supportsAllDrives=true');
    assert.equal(options.headers.get('X-Goog-Drive-Resource-Keys'), 'target-file/target-key');
    assert.equal(options.headers.get('Authorization'), `Bearer ${account}-${requests}`);
    assert.equal(options.method, undefined);
    assert.equal(options.credentials, 'omit');
    assert.equal(options.cache, 'no-store');
    assert.equal(options.redirect, 'error');
    if (revoked) return error(401);
    if (!shared || account !== 'recipient') return error(404, 'notFound');
    return granted ? Response.json(snapshot) : error(403, 'appNotAuthorizedToFile');
  };
  const select = async (_config, id) => {
    pickerCalls++;
    assert.equal(id, reference.id);
    if (!shared || account !== 'recipient') return { ok: false, reason: 'denied' };
    granted = true;
    return success(undefined);
  };
  const visit = () => {
    const { signal } = new AbortController();
    const service = googleDriveRecipient(config, reference, signal, auth, fetchDrive, select);
    return { service, controller: recipientSharing(service, reference.id, signal, { screen: 'authenticate' }) };
  };
  const first = visit();
  assert.equal((await first.controller.start()).screen, 'authenticate');
  assert.equal(requests, 0);
  assert.equal((await first.controller.connect()).screen, 'picker');
  assert.equal(pickerCalls, 0);
  assert.equal((await first.controller.select('select')).initial.name, snapshot.name);
  assert.equal((await visit().controller.connect()).screen, 'roadmap');
  assert.equal(requests, 2);
  assert.equal(pickerCalls, 1);

  const unrelated = visit();
  const authorization = (await unrelated.service.authorize('recipient')).value;
  assert.deepEqual(await unrelated.service.retrieve('unrelated-file', authorization), { ok: false, reason: 'denied' });
  assert.deepEqual(await unrelated.service.authorizeFile(authorization, 'unrelated-file', 'select'), { ok: false, reason: 'denied' });
  assert.equal(pickerCalls, 1);

  shared = false;
  const removed = visit().controller;
  assert.equal((await removed.connect()).screen, 'picker');
  assert.equal((await removed.select('select')).screen, 'denied');
  shared = true;
  assert.equal((await visit().controller.connect()).screen, 'roadmap');

  account = 'unrelated';
  const wrongAccount = visit().controller;
  assert.equal((await wrongAccount.connect()).screen, 'picker');
  assert.equal((await wrongAccount.select('select')).screen, 'denied');
  account = 'recipient';
  revoked = true;
  assert.match((await visit().controller.connect()).feedback, /expired/);
  revoked = false;
  assert.equal((await visit().controller.connect()).screen, 'roadmap');
});

test('AC-03 and AC-09: distinguishes expiry, service, network and invalid content', async () => {
  const cases = [
    [async () => Response.json({ invalid: true }), 'invalid'],
    [async () => new Response(new Uint8Array(10 * 1024 * 1024 + 1)), 'invalid'],
    [async () => error(403, 'rateLimitExceeded'), 'service'],
    [async () => error(503), 'service'],
    [async () => error(403, 'insufficientFilePermissions'), 'denied'],
    [async () => error(410), 'unavailable'],
    [async () => { throw new TypeError('fetch failure'); }, 'network'],
  ];
  for (const [fetchDrive, screen] of cases) {
    const { signal } = new AbortController();
    const service = googleDriveRecipient(config, reference, signal, { async request() { return success(token('synthetic')); } }, fetchDrive);
    const controller = recipientSharing(service, reference.id, signal, { screen: 'authenticate' });
    assert.equal((await controller.connect()).screen, screen);
  }
  const { signal } = new AbortController();
  const service = googleDriveRecipient(config, reference, signal, {
    async request() { return success({ value: 'expired', expiresAt: 0 }); },
  }, () => assert.fail('Expired tokens must not reach Drive'));
  assert.match((await recipientSharing(service, reference.id, signal, { screen: 'authenticate' }).connect()).feedback, /expired/);
});

test('AC-04 and AC-09: signed-in 404 requires a documented Drive notFound envelope for Picker', async (t) => {
  const cases = [
    ['broken body', () => {
      let first = true;
      return new Response(new ReadableStream({
        pull(stream) {
          if (first) {
            first = false;
            stream.enqueue(new TextEncoder().encode('{"error":'));
          } else {
            stream.error(new TypeError('synthetic connection reset'));
          }
        },
      }), { status: 404 });
    }, 'network'],
    ['invalid JSON', () => new Response('{', { status: 404 }), 'service'],
    ['empty response', () => new Response(null, { status: 404 }), 'service'],
    ['missing reason', () => Response.json({ error: { code: 404 } }, { status: 404 }), 'service'],
    ['invalid reason shape', () => error(404, { reason: 'notFound' }), 'service'],
    ['missing domain', () => Response.json({ error: { errors: [{ reason: 'notFound' }] } }, { status: 404 }), 'service'],
    ['quota error', () => Response.json({ error: { errors: [
      { domain: 'usageLimits', reason: 'rateLimitExceeded' },
    ] } }, { status: 404 }), 'service'],
    ['wrong HTTP status for reason', () => error(404, 'appNotAuthorizedToFile'), 'service'],
    ['documented notFound', () => error(404, 'notFound'), 'picker'],
  ];
  for (const [label, response, screen] of cases) {
    const navigation = new AbortController();
    const pick = t.mock.fn(async (_config, id) => {
      assert.equal(id, reference.id);
      return success(undefined);
    });
    const service = googleDriveRecipient(config, reference, navigation.signal, {
      async request() { return success(token('synthetic')); },
    }, async () => response(), pick);
    const controller = recipientSharing(service, reference.id, navigation.signal, { screen: 'authenticate' });
    assert.equal((await controller.connect()).screen, screen, label);
    assert.equal(pick.mock.callCount(), 0, label);
    if (screen === 'picker') assert.equal((await controller.select('select')).screen, 'denied', label);
    assert.equal(pick.mock.callCount(), screen === 'picker' ? 1 : 0, label);
  }
});

test('AC-09: network and service buttons retry the same session, while a denied account can switch', async (t) => {
  const cases = [
    [() => { throw new TypeError('synthetic connection reset'); }, 'network'],
    [() => error(503), 'service'],
    [() => error(410), 'unavailable'],
    [() => error(403, 'insufficientFilePermissions'), 'denied'],
  ];
  for (const [failure, screen] of cases) {
    const authorize = t.mock.fn(async () => success(token('synthetic')));
    const fetchDrive = t.mock.fn(async () => failure());
    const { signal } = new AbortController();
    const service = googleDriveRecipient(config, reference, signal, { request: authorize }, fetchDrive);
    const controller = recipientSharing(service, reference.id, signal, { screen: 'authenticate' });
    assert.equal((await controller.connect()).screen, screen);
    fetchDrive.mock.mockImplementation(async () => Response.json(snapshot));
    const actions = RecipientActions({
      screen, disabled: false, onSelect: () => assert.fail('Unexpected Picker action'),
      onRetry: controller.retry, onConnect: controller.connect,
    });
    const markup = renderToStaticMarkup(actions);
    assert.equal((markup.match(/<button\b/g) ?? []).length, 1);
    if (screen === 'denied') {
      assert.match(markup, /Try another Google account/);
    } else {
      assert.match(markup, /Try again/);
      assert.doesNotMatch(markup, /Google account|Continue with Google/);
      assert.equal(await controller.connect(), undefined);
    }
    assert.equal(authorize.mock.callCount(), 1);
    assert.equal((await actions.props.onClick()).initial.name, snapshot.name);
    assert.equal(fetchDrive.mock.callCount(), 2);
    assert.equal(authorize.mock.callCount(), screen === 'denied' ? 2 : 1);
  }
});

test('AC-07: late authorization, retrieval and selection cannot progress an aborted route', async () => {
  for (const stage of ['authorization', 'retrieval', 'selection']) {
    const navigation = new AbortController();
    let release;
    const pending = new Promise((resolve) => { release = resolve; });
    let markRequested;
    const requested = new Promise((resolve) => { markRequested = resolve; });
    let requests = 0;
    const service = googleDriveRecipient(config, reference, navigation.signal, {
      async request() { return stage === 'authorization' ? pending : success(token('synthetic')); },
    }, async () => {
      requests++;
      markRequested();
      return stage === 'retrieval' ? pending : error(404, 'notFound');
    }, async () => pending);
    const controller = recipientSharing(service, reference.id, navigation.signal, { screen: 'authenticate' });
    let work;
    if (stage === 'selection') {
      assert.equal((await controller.connect()).screen, 'picker');
      work = controller.select('select');
    } else {
      work = controller.connect();
      if (stage === 'retrieval') await requested;
    }
    navigation.abort();
    release(stage === 'retrieval' ? Response.json(snapshot) : success(token('synthetic')));
    assert.equal(await work, undefined);
    assert.equal(requests, stage === 'authorization' ? 0 : 1);
    assert.equal(await controller.retry(), undefined);
  }
});

function pickerFixture() {
  const state = { disposed: 0, visible: false, views: 0 };
  class DocsView {
    setMode() { return this; }
    setIncludeFolders(include) { assert.equal(include, false); return this; }
    setFileIds(value) { state.ids = value; return this; }
  }
  class PickerBuilder {
    setDeveloperKey(key) { assert.equal(key, config.pickerKey); return this; }
    setAppId(id) { assert.equal(id, config.projectNumber); return this; }
    setOAuthToken(value) { assert.equal(value, 'synthetic'); return this; }
    setOrigin(origin) { assert.equal(origin, 'http://localhost:5173'); return this; }
    setMaxItems(count) { assert.equal(count, 1); return this; }
    addView(view) { assert.ok(view instanceof DocsView); state.views++; return this; }
    setCallback(next) { state.callback = next; return this; }
    build() {
      return {
        setVisible(value) { state.visible = value; },
        dispose() { state.disposed++; },
      };
    }
  }
  const api = { DocsView, DocsViewMode: { LIST: 'list' }, ViewId: { DOCS: 'docs' },
    Action: { PICKED: 'picked', CANCEL: 'cancel', ERROR: 'error' }, PickerBuilder };
  return { api, state };
}

test('AC-04 and AC-09: slow Picker stays open without a readiness event and disposes on completion', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const { api, state } = pickerFixture();
  Object.defineProperty(globalThis, 'window', { configurable: true, value: {
    google: { picker: api },
  } });
  Object.defineProperty(globalThis, 'location', { configurable: true, value: new URL('http://localhost:5173') });
  t.after(() => { delete globalThis.window; delete globalThis.location; });

  for (const [data, reason] of [
    [{ action: 'picked', docs: [{ id: 'other' }] }, 'denied'],
    [{ action: 'picked', docs: [{ id: reference.id }, { id: 'other' }] }, 'denied'],
    [{ action: 'picked', docs: [{ id: reference.id }] }, undefined],
    [{ action: 'cancel' }, 'cancelled'],
    [{ action: 'error' }, 'picker-failed'],
    [null, 'cancelled'],
  ]) {
    const navigation = new AbortController();
    const selection = selectGoogleFile(config, reference.id, token('synthetic'), navigation.signal);
    await Promise.resolve();
    t.mock.timers.tick(25_000);
    assert.equal(state.visible, true);
    assert.equal(state.ids, reference.id);
    if (data) state.callback(data);
    else navigation.abort();
    assert.equal((await selection).reason, reason);
    assert.equal(state.visible, false);
  }

  const { signal } = new AbortController();
  const expiring = selectGoogleFile(config, reference.id, token('synthetic'), signal);
  await Promise.resolve();
  t.mock.timers.tick(59_999);
  assert.equal(state.visible, true);
  t.mock.timers.tick(1);
  assert.deepEqual(await expiring, { ok: false, reason: 'expired' });
  assert.equal(state.visible, false);
  assert.equal(state.views, 7);
  assert.equal(state.disposed, state.views);
});

test('AC-04 and AC-09: a new route waits for the shared SDK callback through partial namespace publication', async (t) => {
  const { api, state } = pickerFixture();
  const load = t.mock.fn();
  const google = {};
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { google, gapi: { load } } });
  Object.defineProperty(globalThis, 'document', { configurable: true, value: {
    createElement() { return { remove() {} }; },
  } });
  Object.defineProperty(globalThis, 'location', { configurable: true, value: new URL('http://localhost:5173') });
  t.after(() => { delete globalThis.window; delete globalThis.document; delete globalThis.location; });

  const oldRoute = new AbortController();
  const older = selectGoogleFile(config, 'old-file', token('synthetic'), oldRoute.signal);
  assert.equal(load.mock.callCount(), 1);
  const [, loader] = load.mock.calls[0].arguments;
  google.picker = { DocsView: api.DocsView };
  oldRoute.abort();

  const newRoute = new AbortController();
  let result;
  const newer = selectGoogleFile(config, reference.id, token('synthetic'), newRoute.signal)
    .then((value) => { result = value; return value; });
  google.picker = api;
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(result, undefined);
  assert.equal(state.visible, false);
  assert.equal(load.mock.callCount(), 1);

  loader.callback();
  assert.deepEqual(await older, { ok: false, reason: 'cancelled' });
  assert.equal(state.visible, true);
  assert.equal(state.views, 1);
  assert.equal(state.ids, reference.id);
  state.callback({ action: api.Action.PICKED, docs: [{ id: reference.id }] });
  assert.deepEqual(await newer, success(undefined));
  assert.equal(state.visible, false);
  assert.equal(state.disposed, 1);
});

test('AC-09: Picker SDK readiness still has a bounded timeout before the dialog opens', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const remove = t.mock.fn();
  const load = t.mock.fn();
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { gapi: { load } } });
  Object.defineProperty(globalThis, 'document', { configurable: true, value: {
    createElement() { return { remove }; },
  } });
  t.after(() => { delete globalThis.window; delete globalThis.document; });

  const { signal } = new AbortController();
  const selection = selectGoogleFile(config, reference.id, token('synthetic'), signal);
  assert.equal(load.mock.callCount(), 1);
  t.mock.timers.tick(14_999);
  assert.equal(remove.mock.callCount(), 0);
  t.mock.timers.tick(1);
  assert.deepEqual(await selection, { ok: false, reason: 'picker-failed' });
  assert.equal(remove.mock.callCount(), 1);
});
