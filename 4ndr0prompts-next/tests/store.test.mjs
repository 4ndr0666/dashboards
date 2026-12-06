import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { CanonicalStore } from '../src/store.mjs';
const bundle = JSON.parse(fs.readFileSync(new URL('../data/canonical-bundle.json', import.meta.url), 'utf8'));
const store = new CanonicalStore(bundle);

test('canonical store indexes every source domain without dropping ancillary prompt data', () => {
  const stats = store.stats();
  assert.equal(stats.catalogs, 1467);
  assert.equal(stats.presets, 335);
  assert.equal(stats.snippets, 9);
  assert.equal(stats.tags, 29);
  assert.equal(stats.collections, 6);
  assert.equal(stats.opticsDomains, 10);
  assert.equal(stats.enrichedDomains, 28);
  assert.equal(stats.enrichedFlatIndices, 25);
  assert.equal(stats.globalPromptlibPools, 34);
  assert.equal(stats.arcCompletions, 43);
  assert.equal(stats.refractRecipes, 10);
  assert.equal(stats.refractLayouts, 6);
  assert.ok(stats.searchableResources > 4000);
});

test('legacy snippets with label/text and no primary key remain independently addressable', () => {
  const snippet = bundle.BASE_DATA.snippets[0];
  const entry = store.search(snippet.label, { kinds:['snippet'], limit:10 }).find(x=>x.label===snippet.label);
  assert.ok(entry);
  assert.equal(entry.id, snippet.label);
  assert.equal(store.getSnippet(entry.id).text, snippet.text);
});

test('source-native dynamic registries remain discoverable but are not flattened as fake records', () => {
  const rows = store.search('', { kinds:['registry-source'], limit:100 });
  assert.equal(rows.length, 12);
  assert.ok(rows.some(x=>x.id==='BLOCKS'));
  assert.equal(store.getRegistry('BLOCKS'), null);
});

test('trigram search preserves legacy substring AND semantics and corpus ordering', () => {
  const query = 'camera';
  const naive = store.searchCorpus.filter(item => `${item.label || ''} ${item.body || ''} ${item.id || ''}`.toLowerCase().includes(query)).map(item => `${item.kind}:${item.id}`);
  const indexed = store.search(query, { limit:500 }).map(item => `${item.kind}:${item.id}`);
  assert.deepEqual(indexed, naive.slice(0, 500));
  const short = store.search('cam', { kinds:['catalog'], limit:500 }).map(item=>item.id);
  const naiveShort = store.searchCorpus.filter(item=>item.kind==='catalog' && item.searchText.includes('cam')).slice(0,500).map(item=>item.id);
  assert.deepEqual(short,naiveShort);
});


test('search result references resolve to the exact canonical record independent of subsequent query changes', () => {
  const first = store.search('camera', { limit:120 })[0];
  assert.ok(first);
  const resolved = store.getSearchEntry({ kind:first.kind, id:first.id, axis:first.axis || null });
  assert.strictEqual(resolved, first);
  assert.equal(store.getSearchEntry({ kind:'catalog', id:'missing-record', axis:'camera' }), null);
});
