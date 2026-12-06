import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { CanonicalStore } from '../src/store.mjs';
import { migrateLegacyPayload, detectLegacyFormat, LEGACY_LOCAL_KEYS } from '../src/migration.mjs';
const store = new CanonicalStore(JSON.parse(fs.readFileSync(new URL('../data/canonical-bundle.json', import.meta.url), 'utf8')));

test('legacy studio migration maps recognized fields and retains unknown source data', () => {
  const source = {
    format:'cyanlens-studio-v4', project:{name:'Legacy Campaign',anchor:'portrait reference',wardrobe:'red coat',ratio:'4:5',subject:'model'},
    parts:{camera:store.getCatalog('camera')[0].id,lighting:store.getCatalog('lighting')[0].id,unknownAxis:{id:'unmapped'}},
    photometry:{CAMERA_PERSPECTIVE:'legacy lens'}, savedRemixes:[{id:'r1',prompt:'retain me'}],
    shotQueue:[{id:'s1',prompt:'retain shot'}], mystery:{deep:[1,2,3]}
  };
  const result = migrateLegacyPayload(store, source, { sourceKey:'cyanlens-studio-v4', sourceFormat:'cyanlens-studio-v4' });
  assert.equal(result.status, 'MIGRATED_WITH_PROVENANCE');
  assert.equal(result.workspace.project.subjectAnchor, 'portrait reference');
  assert.equal(result.workspace.project.aspectRatio, '4:5');
  assert.equal(result.workspace.composition.selections.camera.recordId, source.parts.camera);
  assert.equal(result.workspace.composition.technical.photometry.CAMERA_PERSPECTIVE, 'legacy lens');
  assert.deepEqual(result.workspace.vault.legacySaved, source.savedRemixes);
  assert.deepEqual(result.workspace.production.legacyQueue, source.shotQueue);
  assert.deepEqual(result.importRecord.rawPayload, source);
  assert.ok(result.importRecord.unmappedPayload.unknownAxis);
  assert.deepEqual(result.importRecord.rawPayload.mystery, {deep:[1,2,3]});
});

test('REFRACT session detection and migration preserve beats/panels as original payload', () => {
  const refract = { profile:'Fine-art portrait', beats:[{title:'Opening',prompt:'Slow drift'}], panels:[{title:'Wide'}], take:{seed:27}, customUnknown:'preserve' };
  assert.equal(detectLegacyFormat(refract, 'refract-session-v4'), 'refract-session');
  const result = migrateLegacyPayload(store, refract, { sourceKey:'refract-session-v4' });
  assert.deepEqual(result.importRecord.rawPayload, refract);
  assert.deepEqual(result.workspace.composition.refract.legacySession, refract);
  assert.equal(result.workspace.composition.refract.legacyProfile, 'Fine-art portrait');
  assert.deepEqual(result.workspace.composition.refract.legacyPanels, refract.panels);
});

test('format detection covers canonical workspace, legacy HDL and opaque payloads', () => {
  assert.equal(detectLegacyFormat({schema:'4ndr0prompts.workspace'}), 'workspace-v1');
  assert.equal(detectLegacyFormat('!INIT_MEM_LOCK_PROTOCOL\nVALUE: true', 'hdl_forge_v1'), 'hdl-legacy');
  assert.equal(detectLegacyFormat('arbitrary data'), 'unknown');
  assert.ok(LEGACY_LOCAL_KEYS.includes('cyanlens-vault-v2'));
  assert.equal(new Set(LEGACY_LOCAL_KEYS).size, LEGACY_LOCAL_KEYS.length);
});
