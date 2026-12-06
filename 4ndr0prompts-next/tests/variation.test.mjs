import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { CanonicalStore } from '../src/store.mjs';
import { createWorkspace, setLock } from '../src/model.mjs';
import { VariationEngine } from '../src/variation.mjs';
import { stableStringify } from '../src/util.mjs';
const store = new CanonicalStore(JSON.parse(fs.readFileSync(new URL('../data/canonical-bundle.json', import.meta.url), 'utf8')));
const engine = new VariationEngine(store);
const make = () => createWorkspace(store, { id:'variation-project', now:'2026-12-06T00:00:00Z' });

test('seeded candidate generation is reproducible and does not mutate source workspace', () => {
  const w = make(); const before = stableStringify(w);
  const options = { seed:'repeatable-seed', count:4, axes:'optics' };
  const a = engine.generate(w, options); const b = engine.generate(w, options);
  assert.equal(a.status, 'READY'); assert.equal(b.status, 'READY');
  assert.deepEqual(a.candidates.map(x=>x.parts), b.candidates.map(x=>x.parts));
  assert.deepEqual(a.candidates.map(x=>x.id), b.candidates.map(x=>x.id));
  assert.equal(stableStringify(w), before);
});

test('empty include/exclude result fails closed and never falls back to raw catalog', () => {
  const w = make(); const allIds = store.getCatalog('camera').map(x=>x.id);
  const result = engine.generate(w, { seed:'empty', count:3, axes:['camera'], exclude:{camera:allIds} });
  assert.equal(result.status, 'BLOCKED'); assert.equal(result.generated, 0);
  assert.match(result.diagnostics.join(' '), /no eligible records/i);
});

test('all-locked generation returns stable unchanged workspace', () => {
  let w = make(); for (const axis of store.getAllAxes()) w = setLock(w, axis, true);
  const before = stableStringify(w);
  const result = engine.generate(w, { seed:'locked', axes:'all', count:10 });
  assert.equal(result.status, 'STABLE_ALL_LOCKED'); assert.equal(result.generated, 1);
  assert.equal(stableStringify(w), before);
});

test('candidate apply rejects stale workspace revisions and preserves locks', () => {
  const w = make(); const result = engine.generate(w, { seed:'candidate', count:2, axes:['camera'] });
  assert.ok(result.candidates.length);
  const next = engine.apply(w, result.candidates[0]);
  assert.equal(next.revision, w.revision + 1);
  assert.throws(() => engine.apply({ ...w, revision:w.revision + 5 }, result.candidates[0]), /stale/i);
});

test('weights excluding every eligible row blocks rather than manufacturing a candidate', () => {
  const w = make(); const result = engine.generate(w, { seed:'zero-weight', axes:['camera'], count:1, weights:{camera:Object.fromEntries(store.getCatalog('camera').map(x=>[x.id,0]))} });
  assert.equal(result.status, 'BLOCKED'); assert.equal(result.generated, 0);
});

test('unsupported constraints and invalid axes fail closed', () => {
  const w = make();
  const unsupported = engine.generate(w, { seed:'unsupported', axes:['camera'], count:1, constraints:[{kind:'silently-ignore'}] });
  assert.equal(unsupported.status, 'BLOCKED');
  const invalidAxis = engine.generate(w, { seed:'invalid-axis', axes:['not-a-domain'], count:1 });
  assert.equal(invalidAxis.status, 'BLOCKED');
});

test('inherited profile locks prevent candidate variation', () => {
  const w = make();
  const lockedProfile = structuredClone(w);
  lockedProfile.profiles[0].locks = { camera:true };
  const result = engine.generate(lockedProfile, { seed:'profile-lock', axes:['camera'], count:1 });
  assert.equal(result.status, 'STABLE_ALL_LOCKED');
  assert.equal(result.candidates[0].parts.camera, null);
});
