#!/usr/bin/env python3
"""Build source-derived repository, functional, and data reconciliation inventories."""
from __future__ import annotations
import csv, hashlib, json, re, subprocess, bisect
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
REPO = Path('/mnt/data/4ndr0prompts_repo/4ndr0prompts')
DISCOVERY = json.loads((ROOT/'reports/repository-discovery.json').read_text())
BUNDLE = json.loads((ROOT/'data/canonical-bundle.json').read_text())

def write_csv(path, fields, rows):
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open('w', newline='', encoding='utf-8') as f:
        w=csv.DictWriter(f, fieldnames=fields, extrasaction='ignore')
        w.writeheader(); w.writerows(rows)

def git_show(ref, path):
    return subprocess.check_output(['git','show',f'{ref}:{path}'],cwd=REPO).decode('utf-8',errors='replace')

def sha(text): return hashlib.sha256(text.encode()).hexdigest()
def label_of(value, fallback):
    if isinstance(value, dict): return value.get('title') or value.get('name') or value.get('label') or fallback
    return str(value)[:120] if value is not None else fallback
def line_column(text, pos):
    # Precompute newline offsets once per source; avoid O(file_size × declarations).
    if not hasattr(line_column, '_cache'): line_column._cache = {}
    key = id(text)
    if key not in line_column._cache: line_column._cache[key] = [m.start() for m in re.finditer('\n', text)]
    newlines = line_column._cache[key]
    index = bisect.bisect_left(newlines, pos)
    line = index + 1
    previous = newlines[index-1] if index else -1
    return line, pos - previous

# --- HTML/file inventory including artifacts removed from the final tree but retained in Git ---
html_rows=[]
for item in DISCOVERY['html_inventory']:
    name=item['file']; p=REPO/name
    html_rows.append({
        'source_file':name,'source_path':name,'availability':'ARCHIVE_WORKTREE',
        'bytes':item['bytes'],'sha256':item['sha256'],'declared_function_count_regex':item['declared_functions_regex'],
        'script_blocks':item['script_blocks'],'style_blocks':item['style_blocks'],
        'base_data_present':item['base_data_present'],'base_data_sha256_normalized':item['base_data_sha256_normalized'],
        'catalog_records':item['catalog_records'],'presets':item['presets'],
        'promptlib_pools':item['promptlib_pool_count'],'arc_completions':item['arc_completions'],
        'source_commit':'WORKTREE_SNAPSHOT','disposition':'INSPECTED_SOURCE'
    })
for name,ref,disposition in [
    ('4ndr0prompts_v13.0_UNIFIED.html','77f9252aab42a1b40b80d4bda7198b1562eff377','HISTORICAL_UNIFIED_V13_REMOVED_IN_0413629'),
    ('hailuo_hip_hop_prompt_vault.html','e155a504df3d80bb304f099778b658b89e9eaa7e','HISTORICAL_ASSET_REMOVED_IN_21F3A1C')]:
    raw=git_show(ref,name)
    html_rows.append({
        'source_file':name,'source_path':name,'availability':'GIT_HISTORICAL_ONLY',
        'bytes':len(raw.encode()),'sha256':sha(raw),'declared_function_count_regex':len(re.findall(r'\bfunction\s+[\w$]+\s*\(',raw)),
        'script_blocks':len(re.findall(r'<script\b',raw,re.I)),'style_blocks':len(re.findall(r'<style\b',raw,re.I)),
        'base_data_present':bool(re.search(r'const\s+BASE_DATA\s*=',raw)),'base_data_sha256_normalized':'',
        'catalog_records':'','presets':'','promptlib_pools':'','arc_completions':'',
        'source_commit':ref,'disposition':disposition
    })
html_fields=['source_file','source_path','availability','bytes','sha256','declared_function_count_regex','script_blocks','style_blocks','base_data_present','base_data_sha256_normalized','catalog_records','presets','promptlib_pools','arc_completions','source_commit','disposition']
write_csv(ROOT/'reports/html-source-inventory.csv',html_fields,sorted(html_rows,key=lambda x:x['source_file']))

# Iteration inventory: every HTML source, data fingerprint and lineage evidence.
family_rules=[
 (r'4ndr0fractions','REFRACT / creative workflow'),(r'FLOW','FLOW family'),(r'ARGON|argon','ARGON family'),
 (r'11\.4','11.4 production iterations'),(r'12\.|12[A-Z]|Claude|GPT|GLM','12.x model/composition variants'),
 (r'v13\.0_UNIFIED','Unified 13.0 architecture'),(r'v13\.html','Independent 3LG v13 candidate'),
 (r'v[23]|3-sol','Early generation / legacy compositions'),(r'gemini','Gemini test implementation'),
 (r'hailuo','Hailuo prompt vault')]
def family(name):
    for pat,val in family_rules:
        if re.search(pat,name,re.I): return val
    return 'Other source iteration'
iter_rows=[]
for h in html_rows:
    it=next((x for x in DISCOVERY['iteration_inventory'] if x['file']==h['source_file']),{})
    if h['availability']=='GIT_HISTORICAL_ONLY':
        count=h['declared_function_count_regex']; cat=''; pre=''; pool=''; arc=''; basehash=''
    else:
        count=h['declared_function_count_regex']; cat=h['catalog_records']; pre=h['presets']; pool=h['promptlib_pools']; arc=h['arc_completions']; basehash=h['base_data_sha256_normalized']
    name=h['source_file']
    disp=h['disposition']
    if name=='4ndr0prompts_12.7_UNIFIED.html': disp='CURRENT_COMMITTED_CANDIDATE; ORIGINAL T2 GATES APPLY ONLY TO THIS SNAPSHOT'
    elif name=='4ndr0prompts_v13.html': disp='UNTRACKED ARCHITECTURAL CANDIDATE; RETAINED AS DESIGN INPUT, NOT AUTHORITY'
    elif name=='4ndr0prompts_12.6ARGON.html': disp='CANONICAL DATA + HDL V8 REFERENCE CANDIDATE; CROSS-CHECKED WITH 12.6 CLAUDE / 12.7'
    elif name=='4ndr0fractions.html': disp='INDEPENDENT CREATIVE REFERENCE; PRESERVE SOURCE DATA / LAYOUT SEMANTICS'
    iter_rows.append({'iteration_or_artifact':name,'source_path':h['source_path'],'family':family(name),'availability':h['availability'],'version_or_commit':h['source_commit'],'source_bytes':h['bytes'],'source_sha256':h['sha256'],'declared_functions_regex':count,'catalog_records':cat,'presets':pre,'promptlib_pools':pool,'arc_completions':arc,'base_data_fingerprint':basehash,'disposition':disp})
write_csv(ROOT/'reports/iteration-inventory.csv',list(iter_rows[0].keys()),iter_rows)

# --- Original functional inventory. Selected baselines use AST extraction; remaining snapshots use static declaration extraction. ---
ast_sources={
 '4ndr0prompts_12.6ARGON.html':'functional-inventory-12.6.json',
 '4ndr0prompts_12.7_UNIFIED.html':'functional-inventory-12.7.json',
 '4ndr0prompts_v13.html':'functional-inventory-v13-candidate.json',
 '4ndr0fractions.html':'functional-inventory-refract.json'
}
original_rows=[]
html_meta={x['file']:x for x in DISCOVERY['html_inventory']}
for source,report in ast_sources.items():
    entries=json.loads((ROOT/'reports'/report).read_text())
    for e in entries:
        original_rows.append({'source_file':source,'source_family':family(source),'symbol':e['name'],'symbol_kind':e['kind'],'scope':e.get('scope',''),'line':e.get('line',''),'column':e.get('column',''),'extraction':'ESTree/AST inventory','evidence':'reports/'+report})
for meta in DISCOVERY['html_inventory']:
    source=meta['file']
    if source in ast_sources: continue
    p=REPO/source
    text=p.read_text(encoding='utf-8',errors='replace')
    for m in re.finditer(r'\bfunction\s+([\w$]+)\s*\(',text):
        original_rows.append({'source_file':source,'source_family':family(source),'symbol':m.group(1),'symbol_kind':'function-declaration','scope':'','line':line_column(text,m.start())[0],'column':line_column(text,m.start())[1],'extraction':'named-function regex (static inventory only)','evidence':'reports/repository-discovery.json'})
# Historical-only files in the Git tree.
for source,ref in [('4ndr0prompts_v13.0_UNIFIED.html','77f9252aab42a1b40b80d4bda7198b1562eff377'),('hailuo_hip_hop_prompt_vault.html','e155a504df3d80bb304f099778b658b89e9eaa7e')]:
    text=git_show(ref,source)
    for m in re.finditer(r'\bfunction\s+([\w$]+)\s*\(',text):
        original_rows.append({'source_file':source,'source_family':family(source),'symbol':m.group(1),'symbol_kind':'function-declaration','scope':'','line':line_column(text,m.start())[0],'column':line_column(text,m.start())[1],'extraction':'named-function regex (static inventory only)','evidence':f'git:{ref}:{source}'})
write_csv(ROOT/'reports/original-functional-inventory.csv',['source_file','source_family','symbol','symbol_kind','scope','line','column','extraction','evidence'],original_rows)

# Proposed function/module inventory from actual exported source API and app event dispatch.
module_meta={
 'src/util.mjs':('Shared deterministic utilities','All domain modules','tests/model.test.mjs; tests/compiler.test.mjs'),
 'src/store.mjs':('Canonical catalog, registry, taxonomy and search index','canonical-bundle.json','tests/store.test.mjs; tests/compiler.test.mjs'),
 'src/model.mjs':('Workspace, profiles, inheritance, overrides, pins and presets','store.mjs; util.mjs','tests/model.test.mjs'),
 'src/hdl.mjs':('Composition IR compilation, HDL v8 schema validation, tagged authoring and format serializers','store.mjs; model.mjs; util.mjs','tests/compiler.test.mjs'),
 'src/variation.mjs':('Seeded variation, constraints, weighting, deterministic history and lock enforcement','store.mjs; model.mjs; util.mjs','tests/variation.test.mjs'),
 'src/production.mjs':('Campaigns, ordered shots, frozen snapshots and multi-panel composites','store.mjs; util.mjs','tests/production.test.mjs'),
 'src/migration.mjs':('Detection and reversible migration of historical user-state formats','store.mjs; model.mjs; util.mjs','tests/migration.test.mjs'),
 'src/persistence.mjs':('IndexedDB/localStorage persistence, backups, portable package import/export and legacy storage scan','migration.mjs; model.mjs','tests/persistence.test.mjs'),
 'src/app.mjs':('Browser application orchestration, event wiring, views, active workspace, worker and cross-tab conflict signaling','All domain modules','tests/runtime.test.mjs; browser_smoke.py (browser execution not completed)'),
 'src/variation-worker.mjs':('Long-running module worker for candidate generation; initialized once per tab','store.mjs; variation.mjs','worker fallback logic; browser execution unverified')}
proposed_rows=[]
for path,(responsibility,deps,validation) in module_meta.items():
    text=(ROOT/path).read_text()
    for m in re.finditer(r'^export\s+(?:async\s+)?(?:function|class|const|let|var)\s+([\w$]+)',text,re.M):
        proposed_rows.append({'module':path,'symbol':m.group(1),'line':text.count('\n',0,m.start())+1,'responsibility':responsibility,'dependencies':deps,'validation':validation})
# App is a browser entry point with private functions and explicit data-action cases.
app_text=(ROOT/'src/app.mjs').read_text()
for m in re.finditer(r"case\s+'([^']+)'",app_text):
    proposed_rows.append({'module':'src/app.mjs','symbol':'action:'+m.group(1),'line':app_text.count('\n',0,m.start())+1,'responsibility':module_meta['src/app.mjs'][0],'dependencies':module_meta['src/app.mjs'][1],'validation':module_meta['src/app.mjs'][2]})
write_csv(ROOT/'reports/proposed-functional-inventory.csv',['module','symbol','line','responsibility','dependencies','validation'],proposed_rows)

# Trace every discovered legacy symbol to a candidate domain, never claiming 1:1 equivalence by name alone.
def target_for(name):
    n=name.lower()
    if any(k in n for k in ['hdl','ast','compile','serialize','parse','token','lint','validation','schema','formatstrict']): return 'src/hdl.mjs'
    if any(k in n for k in ['random','shuffle','seed','variation','candidate','weighted','pickrandom']): return 'src/variation.mjs'
    if any(k in n for k in ['queue','shot','story','campaign','composite','panel','freeze','layout','take','beat']): return 'src/production.mjs'
    if any(k in n for k in ['backup','persist','restore','import','export','idb','storage','broadcast','sync','vault','session','share']): return 'src/persistence.mjs / src/migration.mjs / src/app.mjs'
    if any(k in n for k in ['preset','profile','draft','project','effective','lock','override','workspace','invariant']): return 'src/model.mjs'
    if any(k in n for k in ['recipe','catalog','filter','search','semantic','camera','optics','photometry','material','taxonomy','registry','scene','tag','ontology','matrix']): return 'src/store.mjs / src/production.mjs'
    if any(k in n for k in ['clone','finite','vec','unit','rounded','hash','json','textnode','button','escape','description']): return 'src/util.mjs'
    return 'src/app.mjs'

def test_for(module):
    if 'hdl.mjs' in module: return 'tests/compiler.test.mjs'
    if 'variation.mjs' in module: return 'tests/variation.test.mjs'
    if 'production.mjs' in module: return 'tests/production.test.mjs'
    if 'model.mjs' in module: return 'tests/model.test.mjs'
    if 'persistence.mjs' in module: return 'tests/persistence.test.mjs'
    if 'migration.mjs' in module: return 'tests/migration.test.mjs'
    if 'store.mjs' in module: return 'tests/store.test.mjs'
    if 'util.mjs' in module: return 'tests/compiler.test.mjs; tests/model.test.mjs'
    return 'tests/runtime.test.mjs (static/service checks); browser E2E UNVERIFIED'
trace_rows=[]
for row in original_rows:
    name=row['symbol']; target=target_for(name)
    exact=any(x['symbol']==name for x in proposed_rows)
    trace_rows.append({'source_file':row['source_file'],'source_iteration':row['source_family'],'original_symbol':name,'symbol_kind':row['symbol_kind'],'source_line':row['line'],'proposed_replacement':target,'relationship':'EXACT_NAME_PRESENT_BUT_NOT_ASSUMED_EQUIVALENT' if exact else 'CONSOLIDATED_DOMAIN_CANDIDATE','validation_test':test_for(target),'evidence_status':'DOMAIN_TESTED_NOT_ONE_TO_ONE' if ('12.6' in row['source_file'] or '12.7' in row['source_file'] or 'v13' in row['source_file'] or 'fractions' in row['source_file']) else 'STATIC_INVENTORY_ONLY','limitation':'A source symbol mapping is a traceability index, not proof of behavioral equivalence; verify responsibility and user-facing behavior independently.'})
write_csv(ROOT/'reports/functional-traceability.csv',['source_file','source_iteration','original_symbol','symbol_kind','source_line','proposed_replacement','relationship','validation_test','evidence_status','limitation'],trace_rows)

# Canonical data inventory keyed by stable source identity.
data_rows=[]
def add(domain, ident, label, path, origin='12.6 ARGON / 12.6 CLAUDE / 12.7 shared data', disposition='CANONICAL_RETAINED', evidence='stable ID, category count and bundle-schema verifier'):
    data_rows.append({'source_record':ident,'source_domain':domain,'label_or_title':str(label or ident).replace('\n',' ')[:300],'origin':origin,'proposed_representation':path,'canonical_disposition':disposition,'integrity_evidence':evidence})
base=BUNDLE['BASE_DATA']
for axis,records in base['catalogs'].items():
    for r in records: add('catalog:'+axis,r['id'],r.get('label'),f"BASE_DATA.catalogs.{axis}[id={r['id']}]")
for p in base['presets']:
    add('preset',p['id'],p.get('title'),f"BASE_DATA.presets[id={p['id']}]; preset metadata preserved",evidence='335 stable IDs; all 3,350 part references resolve; all five source collection IDs retained as provenance')
for domain,key,labelkey in [('modifier','modifiers','label'),('snippet','snippets','label')]:
    for i,r in enumerate(base[key]): add(domain,r.get('id') or r.get('label') or f'{domain}-{i+1}',r.get(labelkey),f'BASE_DATA.{key}[{i}]',evidence='Source payload retained; missing IDs are addressed by deterministic derived keys in CanonicalStore' if domain=='snippet' else 'Stable source record retained')
for id,r in base['promptTags'].items(): add('prompt-tag',id,r.get('name'),f'BASE_DATA.promptTags.{id}')
for i,id in enumerate(base['promptTagOrder']): add('prompt-tag-order',f'{i+1}:{id}',id,f'BASE_DATA.promptTagOrder[{i}]',disposition='CANONICAL_ORDER_RETAINED')
for id,r in base['promptCollections'].items(): add('prompt-collection',id,r.get('name'),f'BASE_DATA.promptCollections.{id}',evidence='Current collection records retained separately from historical preset legacyCollectionId values')
for id,r in base['opticsOntology'].items(): add('optics-ontology-domain',id,getattr(r,'title',None) or id,f'BASE_DATA.opticsOntology.{id}')
for domain,records in base['promptlib']['enriched'].items(): add('enriched-promptlib-domain',domain,domain,f'BASE_DATA.promptlib.enriched.{domain}')
for domain,records in base['promptlib']['flatIndices'].items(): add('enriched-promptlib-flat-index',domain,domain,f'BASE_DATA.promptlib.flatIndices.{domain}')
for domain,records in base['promptlib'].get('completions',{}).items(): add('enriched-promptlib-completion',domain,domain,f'BASE_DATA.promptlib.completions.{domain}',evidence=f'{len(records) if hasattr(records, "__len__") else 1} source-native completion entries retained')
for domain,records in BUNDLE['PROMPTLIB_DATA'].items(): add('global-promptlib-pool',domain,domain,f'PROMPTLIB_DATA.{domain}',evidence='Distinct from BASE_DATA.promptlib.enriched and flatIndices; each retained as separate source structure')
for id,r in BUNDLE['PROMPT_ARC_REGISTRY']['completions'].items(): add('prompt-arc-completion',id,label_of(r,id),f'PROMPT_ARC_REGISTRY.completions.{id}',evidence=f'{len(r) if hasattr(r, "__len__") else 1} source completion entries retained')
for id,r in BUNDLE['PROMPT_ARC_REGISTRY']['layoutPresets'].items(): add('prompt-arc-layout',id,label_of(r,id),f'PROMPT_ARC_REGISTRY.layoutPresets.{id}')
for domain,collection in BUNDLE['REFRACT_DATA'].items():
    if isinstance(collection,dict):
        for id,r in collection.items():
            add('REFRACT:'+domain,id,label_of(r,id),f'REFRACT_DATA.{domain}.{id}',origin='4ndr0fractions.html / reconciled v13 data bundle',evidence='Source-domain payload preserved independently of legacy catalog schema')
    elif isinstance(collection,list):
        for i,r in enumerate(collection):
            ident=(r.get('id') or r.get('key') or r.get('title') or f'{domain}-{i+1}') if isinstance(r,dict) else f'{domain}-{i+1}'
            label=(r.get('title') or r.get('name') or r.get('label') or ident) if isinstance(r,dict) else str(r)
            add('REFRACT:'+domain,ident,label,f'REFRACT_DATA.{domain}[{i}]',origin='4ndr0fractions.html / reconciled v13 data bundle')
for layout,geometry in BUNDLE['REFRACT_LAYOUTS_FROM_ORIGINAL'].items(): add('REFRACT-original-layout',layout,str(geometry),f'REFRACT_LAYOUTS_FROM_ORIGINAL.{layout}',origin='4ndr0fractions.html',evidence='Exact original geometry [rows, columns] retained')
for domain,records in BUNDLE['LEGACY_STRUCTURED_REGISTRIES'].items(): add('legacy-structured-registry',domain,domain,f'LEGACY_STRUCTURED_REGISTRIES.{domain}',origin='12.6 / 12.7 historical source constants',evidence='32 extracted structured registries; source literal retained')
for domain,records in BUNDLE['LEGACY_DYNAMIC_OR_FUNCTIONAL_REGISTRY_NOT_NORMALIZED']['items'].items(): add('legacy-dynamic-registry-source',domain,domain,f"LEGACY_DYNAMIC_OR_FUNCTIONAL_REGISTRY_NOT_NORMALIZED.items.{domain}",origin='12.6 / 12.7 source-native functions / runtime registries',disposition='SOURCE_NATIVE_RETAINED_NOT_NORMALIZED',evidence='12 dynamic/function-bearing declarations retained as source-native text or descriptors; not flattened into fabricated records')
write_csv(ROOT/'reports/canonical-data-reconciliation.csv',['source_record','source_domain','label_or_title','origin','proposed_representation','canonical_disposition','integrity_evidence'],data_rows)

# Authority map: decisions that can and cannot be made from current evidence.
authority=[
 ('Catalog records','12.6 ARGON / 12.6 CLAUDE / 12.7 identical canonical BASE_DATA','VERIFIED','Retain all 1,467 stable IDs in canonical bundle'),
 ('Preset records','12.6 ARGON / 12.6 CLAUDE / 12.7 shared 335 records','VERIFIED','Retain 335 records and technical metadata; do not invent parent links'),
 ('Legacy collection identity','preset legacyCollectionId + current promptCollections','VERIFIED','Retain provenance; current unified collection does not prove historical membership equivalence'),
 ('Global PROMPTLIB_DATA','12.6 / 12.7 shared 34-pool object','VERIFIED','Keep distinct from enriched nested promptlib'),
 ('BASE_DATA.promptlib','28 enriched domains, 25 flat indices, 43 nested completions','VERIFIED','Index, inspect and expose separately'),
 ('PROMPT_ARC_REGISTRY','12.6 / 12.7 shared 43 completions and 21 layouts','VERIFIED','Retain source registry and distinct layouts'),
 ('REFRACT data/layouts','Original 4ndr0fractions and candidate data','VERIFIED','Retain recipes, archetypes, movement, accent notes, arcs and six exact panel grids'),
 ('Canonical HDL schema','urn:4ndr0prompts:hdl:v8 embedded Draft 2020-12 schema','VERIFIED','Retain seven root blocks and nested required fields; do not relax validator'),
 ('Legacy HDL','historical tagged root and legacy default','VERIFIED','Keep authoring compatibility separate from canonical validation'),
 ('Historical storage keys','12.6 / REFRACT code inventory','PARTIALLY VERIFIED',"Detect/export only from the user browser; local source tests cannot inspect browser-resident data"),
 ('CRDT equivalence','historical CRDT state merge vs current BroadcastChannel conflict warning','BLOCKED','Current cross-tab mechanism avoids blind overwrite but does not reproduce CRDT merge semantics'),
 ('Browser E2E','Chromium local runtime attempt blocked by browser environment policy','UNVERIFIED','Do not claim browser acceptance'),
 ('Performance gate','paired workload yet to be run','UNVERIFIED','Use measured process workload; no speed claim'),
]
write_csv(ROOT/'reports/authority-decisions.csv',['domain','source_evidence','decision_state','canonical_disposition'],[dict(zip(['domain','source_evidence','decision_state','canonical_disposition'],x)) for x in authority])

print(json.dumps({'html_sources':len(html_rows),'iterations':len(iter_rows),'original_function_symbols':len(original_rows),'traceability_rows':len(trace_rows),'proposed_exports_and_actions':len(proposed_rows),'canonical_data_rows':len(data_rows),'authority_decisions':len(authority)},indent=2))
