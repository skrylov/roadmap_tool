import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { createServer } from 'vite';

const vite = await createServer({ server: { middlewareMode: true, ws: false }, appType: 'custom' });
after(() => vite.close());
const { loadSharedRoadmap, sharedRoadmapId } = await vite.ssrLoadModule('/src/sharedRoadmap.ts');
const { serializeRoadmap } = await vite.ssrLoadModule('/src/persistence.ts');

const snapshot = {
  name: 'Shared plan', items: [], markers: [], includeWeekends: false, boardMode: 'Detailed', view: 'Board',
};

test('recognizes only shared paths and keeps malformed shared URLs out of the editor', () => {
  assert.equal(sharedRoadmapId('/'), undefined);
  assert.equal(sharedRoadmapId('/shared-plan'), undefined);
  assert.equal(sharedRoadmapId('/shared/a-B_1/'), 'a-B_1');
  for (const path of ['/shared', '/shared/', '/shared/a/b', '/shared/%2F']) {
    assert.equal(sharedRoadmapId(path), null);
  }
});

test('each shared load asks the provider for a fresh backup without touching localStorage', async (t) => {
  const storage = t.mock.fn(() => { throw new Error('Storage must be isolated'); });
  const window = { get localStorage() { return storage(); } };
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'window');
  Object.defineProperty(globalThis, 'window', { value: window, configurable: true });
  try {
    let count = 0;
    const provider = async (id) => {
      assert.equal(id, 'file_1');
      return new Blob([serializeRoadmap({ ...snapshot, name: 'Revision ' + ++count })]);
    };
    assert.deepEqual(await loadSharedRoadmap('file_1', provider), { initial: { ...snapshot, name: 'Revision 1' } });
    assert.deepEqual(await loadSharedRoadmap('file_1', provider), { initial: { ...snapshot, name: 'Revision 2' } });
    assert.equal(storage.mock.callCount(), 0);
  } finally {
    if (previous) Object.defineProperty(globalThis, 'window', previous);
    else delete globalThis.window;
  }
});

test('rejects failed requests, missing providers and malformed backups', async () => {
  await assert.rejects(loadSharedRoadmap('file_1', async () => { throw new Error('Forbidden'); }), /Forbidden/);
  await assert.rejects(loadSharedRoadmap('file_1'), /unavailable/);
  await assert.rejects(loadSharedRoadmap(null, async () => assert.fail('Invalid ID reached provider')), /unavailable/);
  await assert.rejects(loadSharedRoadmap('file_1', async () => new Blob(['{'])), /not valid JSON/);
  await assert.rejects(loadSharedRoadmap('file_1', async () => new Blob(['{"version":1,"items":null}'])), /not a valid last_rm backup/);
});
