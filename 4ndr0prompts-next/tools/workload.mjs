#!/usr/bin/env node
/** Paired benchmark workload. `baseline` emulates catalog-wide linear search;
 * `candidate` uses the new trigram/kind indexes. All other operations are identical.
 * Output is a deterministic correctness fingerprint, never timing data.
 */
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import { CanonicalStore } from '../src/store.mjs';
import { PromptCompiler } from '../src/hdl.mjs';
import { createWorkspace } from '../src/model.mjs';
import { VariationEngine } from '../src/variation.mjs';
import { stableStringify } from '../src/util.mjs';

const mode = process.argv.find(x=>x.startsWith('--mode='))?.split('=')[1]
  || process.argv[process.argv.indexOf('--mode') + 1] || 'candidate';
if (!['baseline','candidate'].includes(mode)) throw new Error('Mode must be baseline or candidate.');
const bundle = JSON.parse(fs.readFileSync(new URL('../data/canonical-bundle.json', import.meta.url), 'utf8'));
const store = new CanonicalStore(bundle);
const compiler = new PromptCompiler(store);
const variation = new VariationEngine(store);
const workspace = createWorkspace(store, { id:'benchmark-workspace', now:'2026-01-01T00:00:00.000Z' });
workspace.project.id = 'benchmark-project-context';

function linearSearch(query, limit=500) {
  const tokens = String(query).toLowerCase().trim().split(/\s+/).filter(Boolean);
  const rows=[];
  for (const item of store.searchCorpus) {
    if (item.kind !== 'catalog') continue;
    if (!tokens.every(token=>item.searchText.includes(token))) continue;
    rows.push(item);
    if (rows.length>=limit) break;
  }
  return rows;
}
const queries=['cinematic lighting','anamorphic lens','softbox diffusion','natural window light','film grain texture','optical aberration','warm tungsten','shallow depth','volumetric fog lighting','diffusion material texture'];
const searchResults=[];
// Sustained-search profile: 16 passes keeps the query phase large enough
// to distinguish index lookup from process startup and one-time bundle loading.
const searchPasses = 16;
for (let pass=0;pass<searchPasses;pass++) {
  for (const query of queries) {
    const rows=mode==='baseline' ? linearSearch(query) : store.search(query,{kinds:['catalog'],limit:500});
    searchResults.push({query,ids:rows.map(x=>`${x.axis}:${x.id}`)});
  }
}
const outputs={
  natural:compiler.compile(workspace,'natural'),
  flow:compiler.compile(workspace,'flow'),
  hdlText:compiler.compile(workspace,'hdl-text'),
  hdlJson:compiler.compile(workspace,'hdl-json')
};
const candidateSet=variation.generate(workspace,{seed:'4ndr0-workload-v1',count:4,axes:'all'});
const payload={
  searchResults,
  outputDigests:Object.fromEntries(Object.entries(outputs).map(([key,value])=>[key,createHash('sha256').update(typeof value==='string'?value:stableStringify(value)).digest('hex')])),
  variation:{status:candidateSet.status,seed:candidateSet.seed,ids:candidateSet.candidates.map(x=>x.id),parts:candidateSet.candidates.map(x=>x.parts)},
  invariants:{catalogs:store.stats().catalogs,presets:store.stats().presets,refCount:bundle.BASE_DATA.presets.reduce((n,p)=>n+Object.keys(p.parts||{}).length,0)}
};
const result=stableStringify(payload);
process.stdout.write(JSON.stringify({workload:'canonical-store-search-compile-variation-v2',searchPasses,resultSha256:createHash('sha256').update(result).digest('hex'),resultBytes:result.length,searchMatches:searchResults.reduce((n,x)=>n+x.ids.length,0),variationCount:candidateSet.candidates.length})+'\n');
