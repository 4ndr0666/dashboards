import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { CanonicalStore } from '../src/store.mjs';
import { createWorkspace, validateWorkspace } from '../src/model.mjs';
import { PersistenceAdapter, exportWorkspacePackage, importWorkspacePackage, backupAll } from '../src/persistence.mjs';
const store = new CanonicalStore(JSON.parse(fs.readFileSync(new URL('../data/canonical-bundle.json', import.meta.url), 'utf8')));
const make = () => createWorkspace(store, { id:'persistence-test', name:'Persistence Test' });
function mockStorage() {
  const map = new Map();
  return { get length(){return map.size;}, getItem(k){return map.has(k)?map.get(k):null;}, setItem(k,v){map.set(k,String(v));}, removeItem(k){map.delete(k);}, key(i){return [...map.keys()][i] ?? null;}, clear(){map.clear();} };
}

test('portable workspace package round-trips without browser storage', () => {
  const w = make(); const pkg = exportWorkspacePackage(w, store, { attachment:{source:'test'} });
  const imported = importWorkspacePackage(store, JSON.parse(JSON.stringify(pkg)));
  assert.equal(imported.workspace.id, w.id);
  assert.deepEqual(imported.workspace, w);
  assert.deepEqual(imported.additional, { attachment:{source:'test'} });
  assert.equal(validateWorkspace(imported.workspace, store).valid, true);
});

test('IndexedDB failure falls back to explicit namespaced localStorage records', async () => {
  const oldIDB = globalThis.indexedDB, oldLS = globalThis.localStorage;
  globalThis.indexedDB = undefined; globalThis.localStorage = mockStorage();
  try {
    const adapter = new PersistenceAdapter({ localPrefix:'test.workspace.' });
    const w = make();
    const saved = await adapter.save(w);
    assert.equal(saved.backend, 'localStorage');
    const loaded = await adapter.load(w.id);
    assert.equal(loaded.workspace.id, w.id);
    assert.equal(loaded.backend, 'localStorage');
    const listed = await adapter.list();
    assert.equal(listed.records.length, 1);
    const archive = await backupAll(adapter);
    assert.equal(archive.format, '4ndr0prompts.workspace-archive');
    assert.equal(archive.records.length, 1);
    await adapter.remove(w.id);
    assert.equal((await adapter.list()).records.length, 0);
  } finally {
    if (oldIDB === undefined) delete globalThis.indexedDB; else globalThis.indexedDB = oldIDB;
    if (oldLS === undefined) delete globalThis.localStorage; else globalThis.localStorage = oldLS;
  }
});

test('unsupported import fields remain in the raw migration record', () => {
  const payload = { format:'legacy-custom', futureField:{nested:[1,2]}, project:{name:'Legacy'} };
  const result = importWorkspacePackage(store, payload);
  assert.equal(result.status, 'MIGRATED_WITH_PROVENANCE');
  assert.deepEqual(result.importRecord.rawPayload, payload);
  assert.deepEqual(result.importRecord.rawPayload.futureField, {nested:[1,2]});
});
