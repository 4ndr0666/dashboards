import { assert, isRecord, textOf } from './util.mjs';

export const AXIS_GROUPS = Object.freeze({
  environment: ['setting', 'direction'],
  optics: ['camera', 'shotScale', 'composition'],
  illumination: ['lighting', 'palette'],
  surface: ['material', 'gear', 'finish']
});

const REQUIRED_BUNDLE_KEYS = ['BASE_DATA', 'PROMPTLIB_DATA', 'PROMPT_ARC_REGISTRY', 'REFRACT_DATA', 'LEGACY_STRUCTURED_REGISTRIES'];

export class CanonicalStore {
  constructor(bundle) {
    assert(isRecord(bundle), 'Canonical bundle must be an object.');
    for (const key of REQUIRED_BUNDLE_KEYS) assert(key in bundle, `Canonical bundle is missing ${key}.`);
    const base = bundle.BASE_DATA;
    assert(base?.schema === 'cyanlens-v4', `Unsupported catalog schema: ${base?.schema}`);
    assert(isRecord(base.catalogs) && Array.isArray(base.presets), 'BASE_DATA catalogs or presets are malformed.');
    this.bundle = bundle;
    this.base = base;
    this.promptlib = bundle.PROMPTLIB_DATA;
    this.arc = bundle.PROMPT_ARC_REGISTRY;
    this.refract = bundle.REFRACT_DATA;
    this.registries = bundle.LEGACY_STRUCTURED_REGISTRIES;
    this.catalogIndex = new Map();
    this.presetIndex = new Map();
    this.tagIndex = new Map();
    this.searchCorpus = [];
    this.resourceIndex = new Map();
    this._indexCatalogs();
    this._indexPresets();
    this._indexAncillary();
    this._buildSearchIndex();
  }

  _indexCatalogs() {
    for (const [axis, records] of Object.entries(this.base.catalogs)) {
      assert(Array.isArray(records), `Catalog ${axis} must be an array.`);
      const map = new Map();
      for (const record of records) {
        assert(record?.id, `Catalog ${axis} contains a record without an ID.`);
        assert(!map.has(record.id), `Duplicate ${axis} record ID: ${record.id}`);
        map.set(record.id, record);
        this.searchCorpus.push({
          kind: 'catalog', axis, id: record.id, label: record.label || record.name || record.id,
          body: [record.label, record.text, record.description, record.family, ...(record.scopes || []), ...(record.tags || [])].filter(Boolean).join(' '),
          record
        });
      }
      this.catalogIndex.set(axis, map);
    }
  }

  _indexPresets() {
    for (const preset of this.base.presets) {
      assert(preset?.id, 'Preset without stable ID.');
      assert(!this.presetIndex.has(preset.id), `Duplicate preset ID: ${preset.id}`);
      this.presetIndex.set(preset.id, preset);
      this.searchCorpus.push({
        kind: 'preset', id: preset.id, label: preset.title || preset.id,
        body: [preset.title, preset.subject, preset.anchor, preset.tags?.join(' '), preset.originalPrompt, preset.category, preset.source].filter(Boolean).join(' '),
        record: preset
      });
    }
  }

  _indexAncillary() {
    const add = (kind, id, label, value, source = null, domain = null) => {
      this.searchCorpus.push({ kind, id, label: String(label || id), body: textOf(value) || JSON.stringify(value), source, domain, record:value });
    };
    for (const [index, snippet] of (this.base.snippets || []).entries()) {
      const id = snippet.id || snippet.title || snippet.name || snippet.label || `snippet-${index + 1}`;
      add('snippet', id, snippet.label || snippet.title || snippet.name || id, snippet);
    }
    for (const [tagId, tag] of Object.entries(this.base.promptTags || {})) {
      const value = typeof tag === 'string' ? tag : (tag.label || tag.name || tag.title || tagId);
      this.tagIndex.set(tagId, tag); add('tag', tagId, value, tag);
    }
    for (const collection of this.getCollections()) add('collection', collection.id || collection.name, collection.name || collection.title || collection.id, collection, 'cyanlens-v4');
    for (const [domain, values] of Object.entries(this.promptlib || {})) {
      if (Array.isArray(values)) values.forEach((value, index) => add('promptlib', `${domain}:${index}`, textOf(value).slice(0, 100), value, 'global', domain));
    }
    const nested = this.base.promptlib || {};
    for (const [domain, values] of Object.entries(nested.enriched || {})) {
      const rows = this._flattenValues(values);
      rows.forEach((value, index) => add('promptlib', `${domain}:${index}`, textOf(value).slice(0, 100), value, 'enriched', domain));
    }
    for (const [domain, values] of Object.entries(nested.flatIndices || {})) {
      const rows = this._flattenValues(values);
      rows.forEach((value, index) => add('promptlib', `${domain}:${index}`, textOf(value).slice(0, 100), value, 'flat-index', domain));
    }
    for (const [domain, values] of Object.entries(nested.completions || {})) add('promptlib-completion', domain, values.title || domain, values, 'nested-completion', domain);
    for (const [domain, ontology] of Object.entries(this.base.opticsOntology || {})) add('optics-ontology', domain, ontology.title || ontology.label || domain, ontology, 'BASE_DATA.opticsOntology', domain);
    for (const [id, item] of Object.entries(this.arc.completions || {})) add('arc', id, item.title || id, item, 'PROMPT_ARC_REGISTRY');
    for (const [id, item] of Object.entries(this.arc.layoutPresets || {})) add('arc-layout', id, item.title || item.name || id, item, 'PROMPT_ARC_REGISTRY.layoutPresets');
    for (const [id, item] of Object.entries(this.refract.archetypes || {})) add('refract-archetype', id, item.title || item.name || id, item, 'REFRACT_DATA.archetypes');
    for (const [id, item] of Object.entries(this.refract.masterPrompts || {})) add('refract-master', id, item.title || item.name || id, item, 'REFRACT_DATA.masterPrompts');
    for (const [id, item] of Object.entries(this.refract.movementRecipes || {})) add('refract-movement', id, item.title || item.name || id, item, 'REFRACT_DATA.movementRecipes');
    for (const [id, item] of Object.entries(this.refract.accentNotes || {})) add('refract-accent', id, item.title || item.name || id, item, 'REFRACT_DATA.accentNotes');
    for (const [id, item] of Object.entries(this.refract.recipes || {})) add('refract-recipe', item.id || id, item.title || item.name || id, item, 'REFRACT_DATA.recipes');
    for (const [id, item] of Object.entries(this.refract.layouts || {})) add('refract-layout', id, item.title || item.name || id, item, 'REFRACT_DATA.layouts');
    for (const [id, item] of Object.entries(this.registries || {})) add('registry', id, item.title || item.name || id, item, 'LEGACY_STRUCTURED_REGISTRIES');
    const dynamic = this.bundle.LEGACY_DYNAMIC_OR_FUNCTIONAL_REGISTRY_NOT_NORMALIZED?.items || {};
    for (const [id, item] of Object.entries(dynamic)) add('registry-source', id, id, item, 'source-native');
  }

  _buildSearchIndex() {
    this.kindIndex = new Map();
    this.axisIndex = new Map();
    this.trigramIndex = new Map();
    this.searchCorpus.forEach((item, index) => {
      item.searchText = `${item.label || ''} ${item.body || ''} ${item.id || ''}`.toLowerCase();
      this.resourceIndex.set(JSON.stringify([item.kind, item.axis || null, item.id]), item);
      if (!this.kindIndex.has(item.kind)) this.kindIndex.set(item.kind, new Set());
      this.kindIndex.get(item.kind).add(index);
      if (item.axis) {
        if (!this.axisIndex.has(item.axis)) this.axisIndex.set(item.axis, new Set());
        this.axisIndex.get(item.axis).add(index);
      }
      const seen = new Set();
      for (let i = 0; i <= item.searchText.length - 3; i++) seen.add(item.searchText.slice(i, i + 3));
      for (const gram of seen) {
        if (!this.trigramIndex.has(gram)) this.trigramIndex.set(gram, new Set());
        this.trigramIndex.get(gram).add(index);
      }
    });
  }

  _flattenValues(value, out = []) {
    if (Array.isArray(value)) {
      for (const item of value) this._flattenValues(item, out);
    } else if (isRecord(value)) {
      if (['label', 'text', 'prompt', 'description', 'title', 'name'].some(k => typeof value[k] === 'string')) out.push(value);
      else for (const child of Object.values(value)) this._flattenValues(child, out);
    } else if (typeof value === 'string' && value.trim()) out.push(value);
    return out;
  }

  getSearchEntry(reference) {
    if (!reference || typeof reference !== 'object' || !reference.kind || !reference.id) return null;
    return this.resourceIndex.get(JSON.stringify([reference.kind, reference.axis || null, reference.id])) || null;
  }

  getCatalog(axis) { return this.base.catalogs[axis] || []; }
  getItem(axis, id) { return this.catalogIndex.get(axis)?.get(id) || null; }
  getPreset(id) { return this.presetIndex.get(id) || null; }
  getSnippet(id) {
    return (this.base.snippets || []).find((item, index) => (item.id || item.title || item.name || item.label || `snippet-${index + 1}`) === id) || null;
  }
  getTag(id) { return this.base.promptTags?.[id] ?? null; }
  getGroup(group) { return AXIS_GROUPS[group] || []; }
  getAllAxes() { return Object.keys(this.base.catalogs); }
  getRegistry(name) { return this.registries[name] ?? null; }
  getPromptLibrary(name, source = 'global') {
    if (source === 'enriched') return this.base.promptlib?.enriched?.[name] ?? null;
    if (source === 'flat-index') return this.base.promptlib?.flatIndices?.[name] ?? null;
    if (source === 'nested-completion') return this.base.promptlib?.completions?.[name] ?? null;
    return this.promptlib[name] ?? null;
  }
  getOpticsOntology(name = null) { return name ? this.base.opticsOntology?.[name] ?? null : this.base.opticsOntology ?? {}; }
  getCollections() { const value = this.base.promptCollections || {}; return Array.isArray(value) ? value : Object.entries(value).map(([id, record]) => ({ id, ...record })); }
  getPresetLineageGroups() {
    const grouped = new Map();
    for (const preset of this.base.presets) {
      const key = preset.legacyCollectionId || 'unassigned';
      if (!grouped.has(key)) grouped.set(key, []);
      grouped.get(key).push(preset);
    }
    return [...grouped.entries()].map(([legacyCollectionId, presets]) => ({ legacyCollectionId, presets }));
  }

  search(query, options = {}) {
    const tokens = String(query || '').toLowerCase().trim().split(/\s+/).filter(Boolean);
    const kinds = options.kinds ? new Set(options.kinds) : null;
    const axis = options.axis || null;
    const limit = Math.max(1, Math.min(500, Number(options.limit) || 100));
    // Seed from the narrowest applicable posting list, then verify exact
    // substring semantics. This avoids allocating an intermediate Set for
    // every trigram while retaining the legacy AND/substring behavior.
    let candidates = null;
    if (kinds?.size) {
      candidates = new Set();
      for (const kind of kinds) for (const index of this.kindIndex.get(kind) || []) candidates.add(index);
    }
    if (axis) {
      const axisRows = this.axisIndex.get(axis) || new Set();
      candidates = candidates ? new Set([...candidates].filter(index => axisRows.has(index))) : axisRows;
    }
    for (const token of tokens.filter(value => value.length >= 3)) {
      let narrowest = null;
      for (let i = 0; i <= token.length - 3; i++) {
        const posting = this.trigramIndex.get(token.slice(i, i + 3));
        if (!posting) return [];
        if (!narrowest || posting.size < narrowest.size) narrowest = posting;
        if (narrowest.size === 0) return [];
      }
      const seed = narrowest || candidates || this.searchCorpus.map((_, index) => index);
      const matches = [];
      for (const index of seed) {
        if (candidates && !candidates.has(index)) continue;
        if (this.searchCorpus[index].searchText.includes(token)) matches.push(index);
      }
      candidates = new Set(matches);
      if (!candidates.size) return [];
    }
    const indexes = candidates ? [...candidates].sort((a,b)=>a-b) : this.searchCorpus.map((_,index)=>index);
    const result = [];
    for (const index of indexes) {
      const item = this.searchCorpus[index];
      if (tokens.length && !tokens.every(token => item.searchText.includes(token))) continue;
      result.push(item);
      if (result.length >= limit) break;
    }
    return result;
  }

  related(record, limit = 12) {
    if (!record) return [];
    const tokens = new Set([...(record.scopes || []), ...(record.tags || []), record.family].filter(Boolean).map(x => String(x).toLowerCase()));
    if (!tokens.size) return [];
    return this.searchCorpus.filter(item => item.record !== record && [...tokens].some(t => `${item.body} ${item.label}`.toLowerCase().includes(t))).slice(0, limit);
  }

  stats() {
    const catalogCounts = Object.fromEntries(Object.entries(this.base.catalogs).map(([k, v]) => [k, v.length]));
    return {
      schema: this.base.schema,
      catalogs: Object.values(catalogCounts).reduce((a, b) => a + b, 0),
      catalogCounts,
      presets: this.base.presets.length,
      modifiers: (this.base.modifiers || []).length,
      snippets: (this.base.snippets || []).length,
      tags: Object.keys(this.base.promptTags || {}).length,
      collections: Array.isArray(this.base.promptCollections) ? this.base.promptCollections.length : Object.keys(this.base.promptCollections || {}).length,
      opticsDomains: Object.keys(this.base.opticsOntology || {}).length,
      enrichedDomains: Object.keys(this.base.promptlib?.enriched || {}).length,
      enrichedFlatIndices: Object.keys(this.base.promptlib?.flatIndices || {}).length,
      globalPromptlibPools: Object.keys(this.promptlib || {}).length,
      arcCompletions: Object.keys(this.arc.completions || {}).length,
      refractRecipes: Array.isArray(this.refract.recipes) ? this.refract.recipes.length : Object.keys(this.refract.recipes || {}).length,
      refractLayouts: Object.keys(this.refract.layouts || {}).length,
      searchableResources: this.searchCorpus.length,
      indexedTrigrams: this.trigramIndex.size,
      structuredRegistries: Object.keys(this.registries || {}).length
    };
  }
}

export async function loadCanonicalStore(url = './data/canonical-bundle.json') {
  const response = await fetch(url, { cache: 'no-store' });
  if (!response.ok) throw new Error(`Could not load canonical bundle (${response.status}).`);
  const bundle = await response.json();
  return new CanonicalStore(bundle);
}
