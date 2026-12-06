import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { CanonicalStore } from '../src/store.mjs';
import { createWorkspace } from '../src/model.mjs';
import { createCampaign, createShot, editShot, freezeShot, thawToDraft, restoreFrozenShot, createComposite, editCompositePanel, freezeComposite, validateProduction, reorderShot } from '../src/production.mjs';
const store = new CanonicalStore(JSON.parse(fs.readFileSync(new URL('../data/canonical-bundle.json', import.meta.url), 'utf8')));
const make = () => createWorkspace(store, { id:'production-test' });

test('campaign and shot queue are distinct; frozen shots are immutable and restorable', () => {
  let w = make();
  const campaign = createCampaign(w, { title:'Campaign A', arc:'discovery' }); w = campaign.workspace;
  const shot = createShot(w, { campaignId:campaign.campaign.id, title:'Opening', prompt:'Wide opening shot' }); w = shot.workspace;
  assert.equal(w.production.campaigns[0].shotIds[0], shot.shot.id);
  const frozen = freezeShot(w, shot.shot.id, 'Compiled frozen prompt'); w = frozen.workspace;
  assert.equal(w.production.shotQueue[0].status, 'frozen');
  assert.throws(() => editShot(w, shot.shot.id, { prompt:'Mutate frozen' }), /immutable/i);
  const revision = thawToDraft(w, shot.shot.id); w = revision.workspace;
  assert.equal(revision.shot.status, 'draft'); assert.equal(revision.shot.prompt, 'Compiled frozen prompt');
  w = editShot(w, revision.shot.id, { prompt:'New draft content' });
  w = restoreFrozenShot(w, shot.shot.id);
  assert.ok(w.project.id);
  assert.equal(validateProduction(w, store).valid, true);
});

test('six source REFRACT layouts preserve actual panel counts and intended grid geometry', () => {
  const w = make(); const expected = {single:[1,1],diptych:[2,2],triptych:[3,3],quad:[4,2],six:[6,3],nine:[9,3]};
  for (const [layout, shape] of Object.entries(expected)) {
    const { workspace:next, composite } = createComposite(w, store, { layout });
    assert.equal(composite.panels.length, shape[0]);
    assert.equal(composite.columns, shape[1]);
    assert.equal(composite.rows, Math.ceil(shape[0] / shape[1]));
    assert.equal(validateProduction(next, store).valid, true);
  }
});

test('composite panel edits persist until immutable snapshot freeze', () => {
  let w = make(); const created = createComposite(w, store, { layout:'quad', title:'Product study' }); w = created.workspace;
  const compositeId = created.composite.id, panelId = created.composite.panels[0].id;
  w = editCompositePanel(w, compositeId, panelId, { instruction:'Top-left: material macro detail' });
  assert.equal(w.production.composites[0].panels[0].instruction, 'Top-left: material macro detail');
  w = freezeComposite(w, compositeId);
  assert.equal(w.production.composites[0].status, 'frozen');
  assert.throws(() => editCompositePanel(w, compositeId, panelId, { instruction:'changed' }), /immutable/i);
  assert.equal(validateProduction(w, store).valid, true);
});

test('shot order is deterministic and contiguous after reordering', () => {
  let w = make();
  for (let i=0;i<3;i++) w = createShot(w, { title:`Shot ${i+1}` }).workspace;
  const id = w.production.shotQueue[2].id;
  w = reorderShot(w, id, 0);
  assert.equal(w.production.shotQueue[0].id, id);
  assert.deepEqual(w.production.shotQueue.map(s=>s.order), [0,1,2]);
});
