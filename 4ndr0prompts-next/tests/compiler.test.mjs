import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { CanonicalStore } from '../src/store.mjs';
import { createWorkspace, setSelection, setProjectInvariant } from '../src/model.mjs';
import { PromptCompiler, assertHdlV8, parseHdlText, serializeHdlV8 } from '../src/hdl.mjs';
const bundle = JSON.parse(fs.readFileSync(new URL('../data/canonical-bundle.json', import.meta.url), 'utf8'));
const store = new CanonicalStore(bundle);
const compiler = new PromptCompiler(store);
const workspace = () => createWorkspace(store, { id:'test-project', now:'2026-12-06T00:00:00.000Z' });

test('canonical default HDL v8 validates with all seven root blocks', () => {
  const w = workspace();
  const result = compiler.validateOutput(w);
  assert.equal(result.valid, true);
  assert.equal(result.blocks, 7);
  assert.equal(result.schemaId, 'urn:4ndr0prompts:hdl:v8');
  assert.deepEqual(Object.keys(compiler.buildHdlV8(w)), store.registries.HDL_V8_JSON_SCHEMA.required);
});

test('composition IR compiles to natural, Flow, HDL JSON/text, REFRACT and Markdown', () => {
  let w = workspace();
  const first = store.getAllAxes().map(axis => [axis, store.getCatalog(axis)[0]]);
  for (const [axis, row] of first) w = setSelection(store, w, axis, row.id);
  w = setProjectInvariant(w, 'subjectAnchor', 'Reference subject with exact identity continuity', false);
  w = setProjectInvariant(w, 'wardrobeAnchor', 'Deep navy tailored suit', false);
  const formats = ['natural','flow','hdl-json','hdl-text','refract','markdown','workspace-json'];
  for (const format of formats) {
    const out = compiler.compile(w, format);
    assert.ok(out !== null && out !== undefined, `${format} produced no output`);
  }
  assert.match(compiler.compile(w, 'natural'), /Reference subject/);
  const flow = compiler.compile(w, 'flow');
  assert.equal(flow.format, '4ndr0prompts.flow-manifest');
  const hdl = compiler.compile(w, 'hdl-json');
  assert.doesNotThrow(() => assertHdlV8(hdl, store));
  const text = compiler.compile(w, 'hdl-text');
  const parsed = parseHdlText(text);
  assert.doesNotThrow(() => assertHdlV8(parsed.document, store));
  assert.deepEqual(parsed.document, hdl);
  assert.match(compiler.compile(w, 'markdown'), /Composition selections/);
});

test('HDL compiler retains nested canonical required fields when applying user components', () => {
  let w = workspace();
  w = setSelection(store, w, 'camera', store.getCatalog('camera')[0].id);
  w = setSelection(store, w, 'lighting', store.getCatalog('lighting')[0].id);
  const output = compiler.buildHdlV8(w);
  const errors = store.registries.HDL_V8_JSON_SCHEMA.required.flatMap(block => {
    const required = store.registries.HDL_V8_JSON_SCHEMA.properties[block].required || [];
    return required.filter(field => !Object.hasOwn(output[block], field)).map(field => `${block}.${field}`);
  });
  assert.deepEqual(errors, []);
  assert.doesNotThrow(() => assertHdlV8(output, store));
});

test('tagged HDL serialization and parse preserve source document values', () => {
  const w = workspace();
  const hdl = compiler.buildHdlV8(w);
  const serialized = serializeHdlV8(hdl, store);
  assert.deepEqual(parseHdlText(serialized).document, hdl);
});
