import test from 'node:test';
import assert from 'node:assert/strict';
import { mergeWorkspaceSnapshot, hasUnionMergeChanges, compareLamport, nextLamport } from '../src/sync.mjs';

const workspace = (patch = {}) => ({
  id:'sync-workspace', revision:3, updatedAt:'2026-12-06T00:00:00.000Z', project:{ name:'draft' },
  production:{ shotQueue:[], campaigns:[], composites:[] },
  vault:{
    savedCompositions:[], savedProfiles:[], legacySaved:[], remixHistory:[], favorites:[]
  }, ...patch
});

test('workspace sync applies remote LWW state while unioning saved artifacts and favorites', () => {
  const local = workspace({ project:{ name:'local stale draft' }, production:{shotQueue:[{id:'local-shot',status:'frozen'}],campaigns:[{id:'local-campaign'}],composites:[]}, vault:{
    savedCompositions:[{id:'saved-local',name:'local save'},{id:'same',name:'local version'}],
    savedProfiles:[{id:'profile-local'}], legacySaved:[{id:'legacy-local'}], remixHistory:[{id:'remix-local'}],
    favorites:[{kind:'catalog',id:'camera-local'}]
  }});
  const remote = workspace({ revision:5, project:{ name:'new remote draft' }, production:{ shotQueue:[{id:'remote-shot',status:'frozen'}], campaigns:[{id:'remote-campaign'}], composites:[] }, vault:{
    savedCompositions:[{id:'saved-remote',name:'remote save'},{id:'same',name:'remote version'}],
    savedProfiles:[{id:'profile-remote'}], legacySaved:[{id:'legacy-remote'}], remixHistory:[{id:'remix-remote'}],
    favorites:[{kind:'catalog',id:'camera-remote'}]
  }});
  assert.equal(hasUnionMergeChanges(local,remote), true);
  const merged = mergeWorkspaceSnapshot(local,remote);
  assert.equal(merged.project.name,'new remote draft');
  assert.deepEqual(new Set(merged.production.shotQueue.map(x=>x.id)),new Set(['local-shot','remote-shot']));
  assert.deepEqual(new Set(merged.production.campaigns.map(x=>x.id)),new Set(['local-campaign','remote-campaign']));
  assert.deepEqual(new Set(merged.vault.savedCompositions.map(x=>x.id)),new Set(['saved-local','saved-remote','same']));
  assert.equal(merged.vault.savedCompositions.find(x=>x.id==='same').name,'remote version');
  assert.deepEqual(new Set(merged.vault.savedProfiles.map(x=>x.id)),new Set(['profile-local','profile-remote']));
  assert.deepEqual(new Set(merged.vault.legacySaved.map(x=>x.id)),new Set(['legacy-local','legacy-remote']));
  assert.deepEqual(new Set(merged.vault.remixHistory.map(x=>x.id)),new Set(['remix-local','remix-remote']));
  assert.deepEqual(new Set(merged.vault.favorites.map(x=>x.id)),new Set(['camera-local','camera-remote']));
  assert.equal(merged.revision,6);
  const anonymous = mergeWorkspaceSnapshot(workspace({vault:{savedCompositions:[{name:'anonymous'}]}}),workspace({vault:{savedCompositions:[]}}));
  assert.equal(anonymous.vault.savedCompositions.length,1);
});

test('workspace synchronization with no local set additions is idempotent', () => {
  const remote = workspace({revision:7,vault:{savedCompositions:[{id:'saved-1'}],savedProfiles:[],legacySaved:[],remixHistory:[],favorites:[{kind:'preset',id:'p1'}]}});
  const local = structuredClone(remote);
  assert.equal(hasUnionMergeChanges(local,remote),false);
  assert.deepEqual(mergeWorkspaceSnapshot(local,remote).vault,remote.vault);
});

test('Lamport ordering is deterministic and advances beyond local, remote and wall clocks', () => {
  assert.equal(compareLamport({clock:5,actor:'a'},{clock:6,actor:'b'}),-1);
  assert.equal(compareLamport({clock:6,actor:'a'},{clock:6,actor:'b'}),-1);
  assert.equal(nextLamport(10,15,12),16);
  assert.throws(()=>mergeWorkspaceSnapshot(workspace({id:'a'}),workspace({id:'b'})),/different workspace identities/);
});
