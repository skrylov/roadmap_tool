import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { createServer } from 'vite';

const vite = await createServer({ server: { middlewareMode: true, ws: false }, appType: 'custom' });
after(() => vite.close());
const { onRequest } = await vite.ssrLoadModule('/functions/api/drive.ts');
const { driveProvider, DriveAccessError, DriveNetworkError, DriveServiceError, DriveDataError, DriveUnavailableError } =
  await vite.ssrLoadModule('/src/driveProvider.ts');
const { withPublicDriveRetrieval } = await vite.ssrLoadModule('/src/driveSharing/recipientProvider.ts');
const { recipientSharing } = await vite.ssrLoadModule('/src/driveSharing/recipient.ts');
const { backupLimits } = await vite.ssrLoadModule('/src/backup.ts');

const origin = 'https://lastrm.app';
const endpoint = '/api/drive';
const env = { GOOGLE_DRIVE_API_KEY: 'test-server-only-key' };
const id = 'test_file-A';
const resourcekey = 'test-resource_B';
const backup = JSON.stringify({
  version: 1, name: 'Shared test', items: [], markers: [], includeWeekends: false, boardMode: 'Detailed', view: 'Board',
});

function post(body = JSON.stringify({ id }), {
  site = origin, path = endpoint, from = site, type = 'application/json', headers = {},
} = {}) {
  return new Request(site + path, {
    method: 'POST', body, duplex: 'half', headers: { Origin: from, 'Content-Type': type, ...headers },
  });
}

test('retrieves a valid file by fixed Drive URL without caching, with an optional resource key', async (t) => {
  const fetch = t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url, 'https://www.googleapis.com/drive/v3/files/test_file-A?alt=media');
    assert.equal(options.headers.get('X-Goog-Api-Key'), env.GOOGLE_DRIVE_API_KEY);
    assert.equal(options.cache, 'no-store');
    assert.equal(options.redirect, 'manual');
    return new Response(backup, { headers: { 'X-Private-Header': 'do not forward' } });
  });
  for (const key of [undefined, resourcekey]) {
    const response = await onRequest({ request: post(JSON.stringify({ id, resourcekey: key })), env });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('Cache-Control'), 'no-store');
    assert.equal(response.headers.get('X-Private-Header'), null);
    assert.equal(await response.text(), backup);
    assert.equal(fetch.mock.calls.at(-1).arguments[1].headers.get('X-Goog-Drive-Resource-Keys'), key ? id + '/' + key : null);
  }
  assert.equal(fetch.mock.callCount(), 2);
});

test('rejects Drive redirects without requesting the redirect destination', async (t) => {
  const destination = 'https://redirect.example/roadmap';
  let status = 302;
  const fetch = t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url, 'https://www.googleapis.com/drive/v3/files/test_file-A?alt=media');
    assert.equal(options.redirect, 'manual');
    return new Response(null, { status, headers: { Location: destination } });
  });
  for (status of [301, 302, 303, 304, 307, 308]) {
    const response = await onRequest({ request: post(JSON.stringify({ id, resourcekey })), env });
    assert.equal(response.status, 502);
    assert.equal(response.headers.get('Location'), null);
    assert.deepEqual(await response.json(), { error: 'Drive retrieval unavailable.' });
  }
  assert.equal(fetch.mock.callCount(), 6);
});

test('rejects incorrect hosts, methods, origins, URLs, body types, and malformed references before fetching', async (t) => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => assert.fail('Unexpected upstream request'));
  const get = await onRequest({ request: new Request(origin + endpoint), env });
  assert.equal(get.status, 405);
  assert.equal(get.headers.get('Allow'), 'POST');
  const cases = [
    [post(undefined, { site: 'https://last-rm.pages.dev' }), 404],
    [post(undefined, { site: 'https://preview.last-rm.pages.dev' }), 404],
    [post(undefined, { from: 'https://other.example' }), 403],
    [post(undefined, { path: endpoint + '?id=test' }), 400],
    [post(undefined, { type: 'text/plain' }), 415],
    ...['{', 'null', '["id"]', '{"id":"../foo"}', '{"id":"file","resourcekey":"x/y"}',
      '{"id":"file","url":"https://other.example"}'].map((body) => [post(body), 400]),
    [post(' '.repeat(1025)), 413],
    [post(undefined, { headers: { 'Content-Length': '1025' } }), 413],
  ];
  for (const [request, status] of cases) {
    assert.equal((await onRequest({ request, env })).status, status);
  }
  assert.equal((await onRequest({ request: post(), env: {} })).status, 503);
  assert.equal((await onRequest({ request: post(), env: { GOOGLE_DRIVE_API_KEY: 'misconfigured\nkey' } })).status, 503);
  assert.equal(fetch.mock.callCount(), 0);
});

test('bounds the Drive body even without Content-Length and sanitizes failures', async (t) => {
  let upstream = () => new Response(env.GOOGLE_DRIVE_API_KEY + resourcekey, { status: 403 });
  t.mock.method(globalThis, 'fetch', async () => upstream());
  const unclassified = await onRequest({ request: post(), env });
  assert.equal(unclassified.status, 502);
  assert.deepEqual(await unclassified.json(), { error: 'Drive retrieval unavailable.' });
  upstream = () => { throw new Error(env.GOOGLE_DRIVE_API_KEY); };
  const failure = await onRequest({ request: post(), env });
  assert.equal(failure.status, 502);
  assert.deepEqual(await failure.json(), { error: 'Drive network request failed.' });
  upstream = () => new Response('<html>not a backup</html>');
  assert.equal((await onRequest({ request: post(), env })).status, 422);
  upstream = () => new Response('', { headers: { 'Content-Length': String(backupLimits.bytes + 1) } });
  assert.equal((await onRequest({ request: post(), env })).status, 413);
  let canceled = false;
  upstream = () => new Response(new ReadableStream({
    pull(controller) { controller.enqueue(new Uint8Array(1024 * 1024)); },
    cancel() { canceled = true; },
  }));
  assert.equal((await onRequest({ request: post(), env })).status, 413);
  assert.equal(canceled, true);
});

test('times out while waiting for Drive headers or reading a stalled response', async (t) => {
  const timeout = AbortSignal.timeout.bind(AbortSignal);
  t.mock.method(AbortSignal, 'timeout', (ms) => timeout(ms === 12_000 ? 5 : ms));
  let upstream = (signal) => new Promise((_, reject) => {
    signal.addEventListener('abort', () => reject(signal.reason), { once: true });
  });
  t.mock.method(globalThis, 'fetch', async (_, { signal }) => upstream(signal));
  const keepAlive = setInterval(() => {}, 50);
  t.after(() => clearInterval(keepAlive));
  assert.equal((await onRequest({ request: post(), env })).status, 504);
  upstream = () => new Response(new ReadableStream({ pull() {} }));
  assert.equal((await onRequest({ request: post(), env })).status, 504);
});

test('the viewer posts identifiers only in the body and rejects an API fallback page', async (t) => {
  const fetch = t.mock.method(globalThis, 'fetch', async () =>
    new Response(backup, { headers: { 'Content-Type': 'application/json' } }),
  );
  const provider = driveProvider('#id=' + id + '&resourcekey=' + resourcekey);
  assert.equal(await (await provider('drive')).text(), backup);
  const [path, options] = fetch.mock.calls[0].arguments;
  assert.equal(path, endpoint);
  assert.deepEqual(JSON.parse(options.body), { id, resourcekey });
  assert.equal(options.credentials, 'omit');
  assert.equal(options.referrerPolicy, 'no-referrer');
  assert.equal(options.cache, 'no-store');
  for (const hash of ['#id=test&id=repeat', '#id=bad%2Fid', '#id=test&url=other']) {
    await assert.rejects(driveProvider(hash)('drive'), /Invalid Drive reference/);
  }
  assert.equal(fetch.mock.callCount(), 1);
  fetch.mock.mockImplementation(async () => new Response('<html>Static fallback</html>', {
    headers: { 'Content-Type': 'text/html' },
  }));
  await assert.rejects(provider('drive'), /unavailable/);
});

function resetResponse(status, payload) {
  let first = true;
  return new Response(new ReadableStream({
    pull(controller) {
      if (first) {
        first = false;
        controller.enqueue(new TextEncoder().encode(payload));
      } else {
        controller.error(new TypeError('synthetic connection reset'));
      }
    },
  }), { status, headers: { 'Content-Type': 'application/json' } });
}

test('AC-01 and AC-09: public handler and provider offer authorization only for recognized access failures', async (t) => {
  const upstreamError = (reason, status = 403, domain = 'global') =>
    Response.json({ error: { code: status, errors: [{ domain, reason }] } }, { status });
  const errorWithDetails = (legacy, detail) => Response.json({
    error: { code: 403, errors: [legacy], details: [detail] },
  }, { status: 403 });
  const errorInfo = { '@type': 'type.googleapis.com/google.rpc.ErrorInfo' };
  const restricted = { domain: 'global', reason: 'appNotAuthorizedToFile' };
  const quota = { domain: 'usageLimits', reason: 'rateLimitExceeded' };
  const cases = [
    ['restricted file', () => upstreamError('insufficientFilePermissions'), 404, DriveAccessError, 'authenticate'],
    ['documented file grant', () => upstreamError(restricted.reason), 404, DriveAccessError, 'authenticate'],
    ['possibly private file', () => upstreamError('notFound', 404), 404, DriveAccessError, 'authenticate'],
    ['missing reason', () => upstreamError(undefined), 502, DriveServiceError, 'service'],
    ['non-string reason', () => upstreamError({ reason: 'insufficientFilePermissions' }), 502, DriveServiceError, 'service'],
    ['malformed JSON', () => new Response('{', { status: 403 }), 502, DriveServiceError, 'service'],
    ['missing legacy domain', () => Response.json({
      error: { errors: [{ reason: restricted.reason }] },
    }, { status: 403 }), 502, DriveServiceError, 'service'],
    ['wrong legacy domain', () => upstreamError(restricted.reason, 403, 'usageLimits'), 502, DriveServiceError, 'service'],
    ['malformed ErrorInfo', () => errorWithDetails(restricted, {
      ...errorInfo, domain: 'drive.googleapis.com', reason: 'appNotAuthorizedToFile',
    }), 502, DriveServiceError, 'service'],
    ['ErrorInfo missing domain', () => errorWithDetails(restricted, {
      ...errorInfo, reason: 'APP_NOT_AUTHORIZED_TO_FILE',
    }), 502, DriveServiceError, 'service'],
    ['reported quota conflict', () => errorWithDetails(quota, {
      ...errorInfo, reason: 'appNotAuthorizedToFile',
    }), 502, DriveServiceError, 'service'],
    ['well-formed typed reason conflicts with legacy quota', () => errorWithDetails(quota, {
      ...errorInfo, domain: 'drive.googleapis.com', reason: 'APP_NOT_AUTHORIZED_TO_FILE',
    }), 502, DriveServiceError, 'service'],
    ['legacy grant conflicts with typed infrastructure error', () => errorWithDetails(restricted, {
      ...errorInfo, domain: 'googleapis.com', reason: 'API_KEY_SERVICE_BLOCKED',
    }), 502, DriveServiceError, 'service'],
    ['legacy grant conflicts with quota detail', () => errorWithDetails(restricted, {
      '@type': 'type.googleapis.com/google.rpc.QuotaFailure', violations: [{}],
    }), 502, DriveServiceError, 'service'],
    ['legacy grant conflicts with RPC status', () => Response.json({
      error: { code: 403, status: 'RESOURCE_EXHAUSTED', errors: [restricted] },
    }, { status: 403 }), 502, DriveServiceError, 'service'],
    ['unrelated 403', () => upstreamError(quota.reason, 403, quota.domain), 502, DriveServiceError, 'service'],
    ['generic 403', () => upstreamError('forbidden'), 502, DriveServiceError, 'service'],
    ['unclassified 404', () => new Response(null, { status: 404 }), 502, DriveServiceError, 'service'],
    ['known gone', () => new Response(null, { status: 410 }), 410, DriveUnavailableError, 'unavailable'],
    ['upstream rejection', () => { throw new TypeError('synthetic transport failure'); }, 502, DriveNetworkError, 'network'],
    ['reset after successful headers', () => resetResponse(200, backup), 502, DriveNetworkError, 'network'],
    ['reset after 403 headers', () => resetResponse(403, JSON.stringify({
      error: { code: 403, errors: [restricted] },
    })), 502, DriveNetworkError, 'network'],
    ['upstream HTTP 503', () => new Response(null, { status: 503 }), 502, DriveServiceError, 'service'],
    ['invalid backup', () => new Response('{}'), 422, DriveDataError, 'invalid'],
  ];
  let upstream;
  let endpointStatus;
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    if (url === endpoint) {
      const request = post(options.body);
      const response = await onRequest({ request, env });
      endpointStatus = response.status;
      return response;
    }
    assert.equal(url, 'https://www.googleapis.com/drive/v3/files/test_file-A?alt=media');
    return upstream();
  });
  const provider = driveProvider('#id=' + id, true);
  const service = withPublicDriveRetrieval({
    authorize() { assert.fail('OAuth must wait for an explicit action'); },
  }, provider);
  for (const [label, response, status, error, screen] of cases) {
    upstream = response;
    await assert.rejects(provider(id), error, label);
    assert.equal(endpointStatus, status, label);
    assert.equal((await recipientSharing(service, id).start()).screen, screen, label);
  }
});

test('AC-01 and AC-09: a Pages error envelope interrupted after headers enters network retry', async (t) => {
  const provider = driveProvider('#id=' + id, true);
  const authorize = t.mock.fn();
  const controller = recipientSharing(withPublicDriveRetrieval({ authorize }, provider), id);
  let respond;
  t.mock.method(globalThis, 'fetch', async (url) => {
    assert.equal(url, endpoint);
    return respond();
  });
  for (const [status, message] of [
    [404, 'Roadmap could not be accessed.'],
    [502, 'Drive retrieval unavailable.'],
  ]) {
    respond = () => resetResponse(status, JSON.stringify({ error: message }));
    await assert.rejects(provider(id), DriveNetworkError);
    assert.deepEqual(await controller.start(), { screen: 'network' });
    respond = () => new Response(backup, { headers: { 'Content-Type': 'application/json' } });
    assert.equal((await controller.retry()).initial.name, 'Shared test');
  }
  assert.equal(authorize.mock.callCount(), 0);
});
