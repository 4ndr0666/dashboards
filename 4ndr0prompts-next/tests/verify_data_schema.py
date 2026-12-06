#!/usr/bin/env python3
"""Source-grounded canonical data and schema integrity checks (stdlib + jsonschema)."""
from __future__ import annotations
import json, hashlib, sys
from pathlib import Path
from collections import Counter
from jsonschema import Draft202012Validator
ROOT = Path(__file__).resolve().parents[1]
BUNDLE = json.loads((ROOT / 'data/canonical-bundle.json').read_text(encoding='utf-8'))
BASE = BUNDLE['BASE_DATA']

def require(condition, message):
    if not condition: raise AssertionError(message)

def main():
    catalog_counts = {k: len(v) for k, v in BASE['catalogs'].items()}
    catalog_total = sum(catalog_counts.values())
    require(catalog_total == 1467, f'catalog count mismatch: {catalog_total}')
    ids = [row['id'] for rows in BASE['catalogs'].values() for row in rows]
    require(len(ids) == len(set(ids)), 'duplicate catalog record IDs')
    presets = BASE['presets']
    require(len(presets) == 335, f'preset count mismatch: {len(presets)}')
    preset_ids = [p['id'] for p in presets]
    require(len(preset_ids) == len(set(preset_ids)), 'duplicate preset IDs')
    resolved = sum(1 for p in presets for axis, rid in p.get('parts', {}).items() if rid in {x['id'] for x in BASE['catalogs'].get(axis, [])})
    total_refs = sum(len(p.get('parts', {})) for p in presets)
    require(total_refs == 3350 and resolved == 3350, f'preset part refs: {resolved}/{total_refs}')
    counts = {
        'modifiers': len(BASE.get('modifiers', [])), 'snippets': len(BASE.get('snippets', [])),
        'tags': len(BASE.get('promptTags', {})), 'collections': len(BASE.get('promptCollections', {})),
        'optics_domains': len(BASE.get('opticsOntology', {})), 'enriched_domains': len(BASE.get('promptlib', {}).get('enriched', {})),
        'flat_indices': len(BASE.get('promptlib', {}).get('flatIndices', {})), 'global_promptlib_pools': len(BUNDLE['PROMPTLIB_DATA']),
        'arc_completions': len(BUNDLE['PROMPT_ARC_REGISTRY'].get('completions', {})),
        'arc_layout_presets': len(BUNDLE['PROMPT_ARC_REGISTRY'].get('layoutPresets', {})),
        'refract_archetypes': len(BUNDLE['REFRACT_DATA'].get('archetypes', {})),
        'refract_recipes': len(BUNDLE['REFRACT_DATA'].get('recipes', [])),
        'refract_layouts': len(BUNDLE['REFRACT_DATA'].get('layouts', {})),
        'legacy_structured_registries': len(BUNDLE['LEGACY_STRUCTURED_REGISTRIES']),
        'dynamic_source_registries': len(BUNDLE['LEGACY_DYNAMIC_OR_FUNCTIONAL_REGISTRY_NOT_NORMALIZED'].get('items', {}))
    }
    expected = {'modifiers':5,'snippets':9,'tags':29,'collections':6,'optics_domains':10,'enriched_domains':28,'flat_indices':25,'global_promptlib_pools':34,'arc_completions':43,'arc_layout_presets':21,'refract_archetypes':6,'refract_recipes':10,'refract_layouts':6,'legacy_structured_registries':32,'dynamic_source_registries':12}
    for key, want in expected.items(): require(counts[key] == want, f'{key}: expected {want}, got {counts[key]}')
    schema = BUNDLE['LEGACY_STRUCTURED_REGISTRIES']['HDL_V8_JSON_SCHEMA']
    Draft202012Validator.check_schema(schema)
    validator = Draft202012Validator(schema)
    for name, doc in [('BASE_DATA.hdlDefault', BASE['hdlDefault']), ('PROMPTLIB_DATA.canonicalHdlReference', BUNDLE['PROMPTLIB_DATA']['canonicalHdlReference'])]:
        errors = list(validator.iter_errors(doc))
        require(not errors, f'{name} does not validate: {len(errors)} errors; {errors[:3]}')
    required = schema['required']
    require(len(required) == 7 and set(required) == set(BASE['hdlDefault']), 'canonical seven-block root mismatch')
    # Source-native dynamic registry declarations stay intact rather than being flattened into guessed JSON.
    dyn = BUNDLE['LEGACY_DYNAMIC_OR_FUNCTIONAL_REGISTRY_NOT_NORMALIZED']
    require(dyn.get('source_file') == '4ndr0prompts_12.6ARGON.html' and len(dyn.get('items', {})) == 12 and dyn.get('disposition'), 'dynamic registry provenance incomplete')
    # Legacy collection IDs remain distinct provenance; this check deliberately does not infer parent links.
    collection_ids = Counter(p.get('legacyCollectionId') for p in presets)
    require(len(collection_ids) == 5, f'expected five distinct legacy collection groups, got {len(collection_ids)}')
    require(all(not p.get('parentId') for p in presets), 'source presets unexpectedly contain inferred parent IDs')
    result = {'status':'PASS','schema':BASE['schema'],'catalog_count':catalog_total,'catalog_counts':catalog_counts,'preset_count':len(presets),'resolved_preset_parts':resolved,'counts':counts,'canonical_hdl_blocks':required,'schema_default_errors':0,'schema_reference_errors':0,'legacy_collection_groups':dict(collection_ids),'bundle_bytes':(ROOT/'data/canonical-bundle.json').stat().st_size,'bundle_sha256':hashlib.sha256((ROOT/'data/canonical-bundle.json').read_bytes()).hexdigest()}
    print(json.dumps(result, indent=2))
    return 0
if __name__ == '__main__':
    try: raise SystemExit(main())
    except Exception as exc:
        print(json.dumps({'status':'FAIL','error':str(exc)}, indent=2), file=sys.stderr); raise
