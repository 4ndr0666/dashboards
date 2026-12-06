import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { CanonicalStore } from '../src/store.mjs';
import { createWorkspace, setSelection, applyPreset, validateWorkspace } from '../src/model.mjs';
import { PromptCompiler } from '../src/hdl.mjs';
import { VariationEngine } from '../src/variation.mjs';
import { createCampaign, createShot, freezeShot, createComposite, validateProduction } from '../src/production.mjs';
import { mergeWorkspaceSnapshot, hasUnionMergeChanges, compareLamport, nextLamport } from '../src/sync.mjs';
import { parseHdlAst, cursorAtHdlAst, pruneHdlDocument, formatHdlJson, assertHdlV8 } from '../src/hdl.mjs';
const bundle = JSON.parse(fs.readFileSync(new URL('../data/canonical-bundle.json', import.meta.url), 'utf8'));
const store = new CanonicalStore(bundle);

test('application service runtime initializes from local canonical bundle and completes core user workflows', () => {
  const compiler = new PromptCompiler(store), variation = new VariationEngine(store);
  let workspace = createWorkspace(store, { id:'runtime-integration' });
  assert.equal(validateWorkspace(workspace, store).valid, true);
  workspace = setSelection(store, workspace, 'camera', store.getCatalog('camera')[0].id);
  const preset = store.base.presets.find(p=>p.parts && Object.keys(p.parts).length>0);
  workspace = applyPreset(store, workspace, preset);
  assert.equal(compiler.validateOutput(workspace).valid, true);
  const output = compiler.compile(workspace, 'natural'); assert.match(output, /Subject and continuity/);
  const candidateSet = variation.generate(workspace, { seed:'runtime-test', count:2, axes:'illumination' });
  assert.ok(['READY','PARTIAL'].includes(candidateSet.status));
  if (candidateSet.candidates[0]?.changedAxes?.length) workspace = variation.apply(workspace, candidateSet.candidates[0]);
  const campaign = createCampaign(workspace, { title:'Runtime campaign' }); workspace = campaign.workspace;
  const shot = createShot(workspace, { campaignId:campaign.campaign.id, prompt:compiler.compile(workspace,'natural') });
  workspace = freezeShot(shot.workspace, shot.shot.id, compiler.compile(workspace,'natural')).workspace;
  workspace = createComposite(workspace, store, {layout:'quad'}).workspace;
  assert.equal(validateProduction(workspace, store).valid, true);
});

test('runtime composes the restored HDL AST and Lamport synchronization services', () => {
  const compiler = new PromptCompiler(store);
  const workspace = createWorkspace(store, { id:'runtime-ast-sync' });
  const document = compiler.buildHdlV8(workspace);
  const source = compiler.compile(workspace, 'hdl-text');
  const ast = parseHdlAst(source);
  assert.equal(ast.blocks.length, 7);
  assert.ok(ast.blocks.every(block => block.parameters.length > 0));
  assert.equal(cursorAtHdlAst(ast, ast.blocks[0].parameters[0].startOffset).block, ast.blocks[0].name);
  assert.doesNotThrow(() => assertHdlV8(pruneHdlDocument(document), store));
  assert.deepEqual(JSON.parse(formatHdlJson(document)), document);

  const remote = structuredClone(workspace);
  remote.revision += 1;
  remote.vault.savedCompositions.push({ id:'remote-save', name:'Remote save' });
  const local = structuredClone(workspace);
  local.vault.savedCompositions.push({ id:'local-save', name:'Local save' });
  assert.equal(hasUnionMergeChanges(local, remote), true);
  const merged = mergeWorkspaceSnapshot(local, remote);
  assert.equal(merged.vault.savedCompositions.length, 2);
  assert.equal(compareLamport({clock:4,actor:'a'},{clock:5,actor:'b'}), -1);
  assert.equal(nextLamport(10, 12, 11), 13);
});

test('browser markup contains a wired control surface, all views and required keyboard semantics', () => {
  const html=fs.readFileSync(new URL('../index.html', import.meta.url),'utf8');
  const app=fs.readFileSync(new URL('../src/app.mjs', import.meta.url),'utf8');
  for (const view of ['compose','discover','variation','production','vault']) assert.match(html,new RegExp(`id="view-${view}"`));
  for (const action of ['undo','redo','export','copy-output','create-profile','generate-variations','create-campaign','add-shot','create-composite','save-composition','import']) assert.match(html,new RegExp(`data-action="${action}"`));
  for (const action of ['undo','redo','export','copy-output','create-profile','save-profile-config','save-technical','load-hdl-output','validate-hdl-source','inspect-hdl-ast','format-hdl-json','prune-hdl-empty','jump-hdl-span','apply-hdl-source','generate-variations','apply-candidate','compare-candidate','create-campaign','add-shot','freeze-shot','remove-shot','move-shot-up','restore-shot','duplicate-shot','create-composite','freeze-composite','set-active-composite','save-composition','load-saved','delete-saved','import','apply-preset','select-record','append-snippet','scan-legacy-storage','migrate-legacy-storage']) assert.match(app,new RegExp(`case '${action}'`));
  assert.match(html,/aria-live="polite"/); assert.match(html,/aria-label=/);
  assert.match(app,/addEventListener\('keydown'/);
  assert.match(app,/target\.id === 'library-search'/);
  assert.match(app,/store\.getSearchEntry\(ref\)/);
  assert.match(app,/mergeWorkspaceSnapshot\(workspace, remote\)/);
  assert.match(app,/compareLamport\(incomingStamp, localStamp\)/);
});


test('every statically advertised action has an application dispatcher case', () => {
  const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const app = fs.readFileSync(new URL('../src/app.mjs', import.meta.url), 'utf8');
  const advertised = new Set([...html.matchAll(/data-action=\"([^\"]+)\"/g), ...app.matchAll(/data-action=\"([^\"]+)\"/g)].map(match => match[1]));
  const handled = new Set([...app.matchAll(/case '([^']+)'/g)].map(match => match[1]));
  const missing = [...advertised].filter(action => !handled.has(action));
  assert.deepEqual(missing, []);
});
