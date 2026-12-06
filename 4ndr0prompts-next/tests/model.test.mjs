import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { CanonicalStore } from '../src/store.mjs';
import { createWorkspace, createChildProfile, switchProfile, resolveProfile, setSelection, applyPreset, setProjectInvariant, LockedFieldConflict, ProfileCycleError, validateWorkspace } from '../src/model.mjs';
const store = new CanonicalStore(JSON.parse(fs.readFileSync(new URL('../data/canonical-bundle.json', import.meta.url), 'utf8')));
const make = () => createWorkspace(store, { id:'model-project', now:'2026-12-06T00:00:00Z' });

test('parent-child profile inheritance has deterministic override precedence', () => {
  const root = make();
  let result = createChildProfile(root, { name:'Editorial', values:{quality:'high',nested:{a:1,b:1}}, overrides:{format:'image'} });
  result = createChildProfile(result.workspace, { name:'Editorial / Motion', parentId:result.profile.id, values:{nested:{b:2,c:3}}, overrides:{format:'video'} });
  const effective = resolveProfile(result.workspace.profiles, result.profile.id);
  assert.deepEqual(effective.values, { quality:'high', nested:{a:1,b:2,c:3} });
  assert.equal(effective.overrides.format, 'video');
  assert.deepEqual(effective.lineage, ['profile-default', result.workspace.profiles[1].id, result.profile.id]);
});

test('profile cycles are rejected during resolution', () => {
  const w = make();
  const profiles = structuredClone(w.profiles);
  profiles[0].parentId = profiles[0].id;
  assert.throws(() => resolveProfile(profiles, profiles[0].id), ProfileCycleError);
});

test('applying preset transfers catalog selections and meaningful technical metadata', () => {
  const w = make();
  const preset = store.base.presets.find(p => p.photometry && p.spatial && p.materialPhysics && p.compositionMatrix && p.textRecon && p.parts);
  assert.ok(preset);
  const next = applyPreset(store, w, preset);
  for (const [axis, id] of Object.entries(preset.parts)) assert.equal(next.composition.selections[axis].recordId, id);
  for (const key of ['photometry','spatial','materialPhysics','compositionMatrix','textRecon']) assert.deepEqual(next.composition.technical[key], preset[key], `${key} metadata not transferred`);
  assert.equal(next.project.subjectAnchor, preset.anchor || '');
  assert.equal(next.project.wardrobeAnchor, preset.wardrobe || '');
  assert.equal(next.project.aspectRatio, preset.ratio || '16:9');
  assert.equal(next.provenance.activePreset.presetId, preset.id);
});

test('continuity locks protect the intended project fields during preset application', () => {
  const w = make();
  const preset = store.base.presets.find(p => p.anchor && p.ratio);
  assert.ok(preset);
  const locked = structuredClone(w);
  locked.project.continuityLocks.subject = true;
  locked.project.subjectAnchor = 'Do not alter this reference';
  assert.throws(() => applyPreset(store, locked, preset), LockedFieldConflict);
  assert.throws(() => setProjectInvariant(locked, 'subjectAnchor', 'Different subject'), LockedFieldConflict);
});

test('historical collection identities are provenance only and not fabricated parent links', () => {
  const w = make();
  const lineage = store.getPresetLineageGroups();
  assert.equal(lineage.length, 5);
  assert.ok(store.base.presets.every(p => !p.parentId));
  assert.equal(validateWorkspace(w, store).valid, true);
});

test('profile configuration overlays compile and inherited locks cannot be bypassed by selection or preset actions', async () => {
  const root = make();
  let result = createChildProfile(root, {
    name:'Vertical editorial',
    overrides:{ project:{ aspectRatio:'9:16' }, output:{ format:'flow' } },
    locks:{ camera:true, project:{ subjectAnchor:true } }
  });
  result = createChildProfile(result.workspace, { name:'Vertical editorial / locked', parentId:result.profile.id, overrides:{ project:{ subjectType:'product' } } });
  const active = switchProfile(result.workspace, result.profile.id === result.workspace.activeProfileId ? result.profile.id : result.workspace.profiles.at(-1).id);
  const effective = (await import('../src/model.mjs')).effectiveConfiguration(active);
  assert.equal(effective.project.aspectRatio, '9:16');
  assert.equal(effective.project.continuityLocks.subject, true);
  assert.equal(effective.output.format, 'flow');
  const nextCamera = store.getCatalog('camera').find(row => row.id !== active.composition.selections.camera.recordId);
  assert.throws(() => setSelection(store, active, 'camera', nextCamera.id), /locked/i);
  assert.throws(() => setProjectInvariant(active, 'subjectAnchor', 'new identity'), /locked/i);
  const preset = store.base.presets.find(p => p.parts?.camera && p.parts.camera !== active.composition.selections.camera.recordId);
  if (preset) assert.throws(() => applyPreset(store, active, preset), /locked/i);
});
