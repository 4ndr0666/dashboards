# 4ndr0prompts — Unified Composition Workbench

**Status:** T2 CERTIFIED · 13/13 mandatory criteria VERIFIED; not T3-certified  
**Design system:** 3lectric 6lass v1.0  
**Engineering governance:** @4ndr0neering v8.3.0  
**Data bundle:** `data/canonical-bundle.json` · `cyanlens-v4`

This is an independent application implementation based on repository-wide source inspection. It is not a visual revision of 12.7, a copy of REFRACT, or a claim that the most recent HTML file was the authoritative application. The replacement separates canonical information, project state, configuration inheritance, composition, compiled output, and production artifacts.

## Start locally

The application is static and local-first. It uses browser ES modules and `fetch`, so serve the directory over HTTP instead of opening `index.html` as a `file:` URL.

```bash
python3 -m http.server 8000
```

Open `http://127.0.0.1:8000/` in a current Chromium, Firefox or WebKit browser. No package installation, external font request, remote API, account or network-backed runtime is required. Persistent browser storage is local to that browser profile.

## Application structure

The workbench uses five contextual views:

- **Compose** — project context, continuity anchors, component selections, editable overrides, technical metadata and live compilation.
- **Discover** — a searchable canonical resource library and inspector spanning catalog records, presets, snippets, tags, collections, prompt libraries, optics ontology, ARC resources, REFRACT material and retained legacy registries.
- **Variations** — seeded candidate generation, inclusion/exclusion filters, weights, compatibility constraints, pins and group locks. Generation is preview-only; applying a candidate is a separate, revision-checked action.
- **Production** — campaigns and ordered editable shots, immutable frozen shot snapshots, and distinct multi-panel composites with per-panel instructions.
- **Vault** — saved compositions, profiles, favorites, storage recovery, portable packages and source provenance.

The project/profile context remains distinct from the composition. Profiles can inherit from explicit `parentId` references, with deterministic precedence and cycle detection. A historical `legacyCollectionId` is provenance, not a basis for inventing a parent/child relationship. Preset application preserves all supplied technical metadata (photometry, spatial, material physics, composition matrix, and text reconstruction) and project anchors subject to locks.

## Composition and outputs

`CompositionIR` is the editable state. `PromptCompiler` produces natural-language prompts, Google Flow/Veo manifests, canonical HDL v8 JSON, canonical HDL v8 tagged text, REFRACT prompts, Markdown briefs and portable workspace JSON. These formats are emitted from the same source composition; they are not independently maintained copies.

Canonical HDL validation uses the embedded Draft 2020-12 schema identified by `urn:4ndr0prompts:hdl:v8`. The seven required root blocks and nested required fields are retained. Legacy HDL is detected and parsed through a separate compatibility path. The validator is not weakened to accommodate an invalid compiler output.

## Canonical information retained

`data/canonical-bundle.json` retains distinct source domains rather than flattening them into a generic catalog:

- 1,467 catalog records across ten categories.
- 335 presets with all 3,350 part references resolved.
- Five modifiers, nine snippets, 29 prompt tags and six prompt collections.
- The optics ontology, 28 enriched prompt-library domains, 25 flat indices and 43 nested completions.
- The separate 34-pool `PROMPTLIB_DATA` registry.
- The 43-completion `PROMPT_ARC_REGISTRY` and its 21 layout presets.
- REFRACT recipes, archetypes, movement recipes, master prompts, accent notes, story arcs and all six source layout definitions.
- 32 statically extracted historical structured registries.
- Twelve dynamic/function-bearing source registries retained in source-native form rather than misrepresented as static records.
- Canonical and legacy HDL defaults, schema and source fingerprints.

Source and record inventories are in `reports/`. In particular, `canonical-data-reconciliation.csv` is the record-level disposition ledger; `iteration-inventory.csv` and `html-source-inventory.csv` cover the source artifacts; `original-functional-inventory.csv`, `proposed-functional-inventory.csv` and `functional-traceability.csv` expose the functional mapping and its limitations.

## Persistence and migration

The primary workspace store is IndexedDB (`4ndr0prompts_workspace`, object store `documents`) with a namespaced localStorage fallback (`4ndr0prompts.workspace.*`). The migration scanner looks for known historical localStorage and IndexedDB stores. It does not overwrite the source store during discovery. Recognized and unrecognized payloads are staged with source provenance; unknown fields remain in the raw migration record. Portable workspace packages can be exported and re-imported without access to the originating browser profile.

Cross-tab notifications use `BroadcastChannel` and Lamport ordering. Mutable workspace snapshots use deterministic last-writer-wins ordering; stable-ID unions preserve saved compositions, profiles, legacy saves, remix history, favorites, campaigns, shots and composites. A dirty local workspace raises an explicit conflict instead of being overwritten. **This is not a general multi-master CRDT:** concurrent edits to the same mutable object are surfaced as conflicts rather than field-merged.

## Architecture

See `reports/architecture.puml` for the implemented component model, the end-to-end workflow and the profile/preset precedence model. Main modules:

| Module | Responsibility |
|---|---|
| `src/store.mjs` | Canonical store, resource indexes, taxonomy and trigram substring search |
| `src/model.mjs` | Workspace, project context, profiles, inheritance, locks and preset application |
| `src/hdl.mjs` | Intermediate representation compilation, canonical HDL validation and serializers |
| `src/variation.mjs` | Deterministic constrained candidate generation and undo/redo history |
| `src/production.mjs` | Campaigns, shots, frozen snapshots and composites |
| `src/migration.mjs` | Historical source-format detection and loss-preserving migration |
| `src/persistence.mjs` | IndexedDB/localStorage persistence, backup, import/export and legacy-store scan |
| `src/app.mjs` | Browser views, controls, worker orchestration and conflict notification |
| `src/variation-worker.mjs` | Optional module worker for variation computation |
| `src/util.mjs` | Shared deterministic helpers |

## Quality checks

Run the following from the project root:

```bash
node --test tests/*.test.mjs
python3 -B tests/verify_data_schema.py
python3 -B tests/verify_3lg.py
python3 -B tests/verify_package.py
python3 -B tests/verify_application_runtime.py
python3 -B tests/browser_smoke.py  # normal origin; may be blocked by the host
python3 -B tests/browser_embedded_smoke.py  # embedded Chromium / module E2E
node tools/benchmark.mjs
```

Browser testing has two distinct paths. `tests/browser_smoke.py` attempts normal localhost navigation; in this authoring host Chromium navigation to local HTTP and `file:` URLs returns `ERR_BLOCKED_BY_ADMINISTRATOR`. `tests/browser_embedded_smoke.py` therefore loads the actual production HTML/CSS, ES modules and canonical bundle into Chromium's `about:blank` document, rewriting module URLs to data URLs and adapting only fetch/storage APIs that require a normal origin. It exercises mouse, keyboard, HDL AST operations, composition, discovery, variation, campaign/composite, vault and the 390 px layout. This is a passing embedded-module browser test, not a claim that production-origin IndexedDB, BroadcastChannel or Worker initialization was tested end-to-end. Run both explicitly to keep the distinction visible.

`tools/benchmark.mjs` invokes the supplied @4ndr0neering v8.3 performance controller using a paired, deterministic workload. The legacy side uses a linear catalog scan; the candidate side uses the trigrams/kind index. The v2 sustained-search profile executes 16 passes over ten representative catalog queries before the same compilation and seeded variation operations; both modes must produce identical workload fingerprints. The measurement is host/workload-specific; it is not a universal performance guarantee.

The active immutable T2 acceptance contract is revision 1.1 at `contracts/acceptance-contract.json`; the original 1.0 contract is retained at `contracts/acceptance-contract-v1.0.json`. Its hash is pinned in `.4ndr0/round-3/convergence-ledger.json`; earlier round ledgers and failed/noisy attempts remain preserved as historical evidence. The final round-3 state is `CERTIFIED` with 13/13 mandatory criteria verified. The package verifier checks the event sequence, event hashes, evidence-file hashes and reconstructed states against the current extraction root, so the app archive remains verifiable after relocation. The separate repository-root GUP ledger is supplied in the governance audit bundle. A new acceptance baseline gets a new versioned ledger; prior ledgers are never reset. Unverified or blocked gates cannot be promoted to verified. The full supplied engineering skill, including scripts, references, schemas and tests, is preserved under `governance/4ndr0neering-v8.3.0/`.

## Acceptance status

The active @4ndr0neering v8.3.0 T2 acceptance contract (revision 1.1) is **CERTIFIED: 13/13 mandatory criteria VERIFIED**. The round-3 ledger preserves an initial failed delivery attempt followed by a mitigated, verified delivery rerun; subsequent gate reruns append further hash-chained evidence rather than resetting history. The final assessment is `reports/convergence-assessment-r3.json`; the machine-readable evidence-derived summary is `reports/acceptance-status.json`. This is a T2 certification only, not T3.

The final paired performance run used 25 samples of the sustained-search v2 workload. Baseline/candidate medians were 515.82/515.34 ms (median ratio 0.999); paired geometric-mean ratio was 0.953 with a 95% bootstrap interval of 0.918–0.990. The result passes the declared workload-specific gate; it is not a general speed guarantee.

## Current known limitations / non-equivalences

1. Normal localhost and `file:` navigation are blocked by this authoring host. The embedded Chromium E2E scenario passes against actual application modules, but it uses an `about:blank` fetch/storage adapter. Production-origin IndexedDB, BroadcastChannel and Worker lifecycles still require a browser host that permits a normal application origin.
2. Cross-tab synchronization uses Lamport-ordered last-writer-wins snapshots for mutable workspace state, with stable-ID set unions for saved compositions, profiles, legacy saves, remix history, favorites, campaigns, shots and composites. Dirty local edits raise an explicit conflict. This is not a general multi-master CRDT and it does not auto-merge two concurrent edits to the same mutable object.
3. Canonical HDL v8 schema validation, tagged parsing, JSON parsing, AST block/parameter spans, cursor telemetry, strict JSON formatting and schema-checked pruning are implemented. Full historical lexer diagnostic parity and every legacy editor micro-interaction have not been proven one-for-one.
4. A dedicated variation worker is provided and falls back to deterministic main-thread generation when unavailable. Worker initialization and termination have not been E2E-tested on a normal production origin in this host.
5. The legacy storage scanner can enumerate only stores in the browser profile where the new application runs. Historical user data not present in that browser profile cannot be reconstructed from source code; old formats and their provenance remain in the repository and audit package.
6. Function-bearing/dynamic source registries remain source-native and discoverable. They are not converted into fictitious static records or executable behavior.
7. The functional traceability inventory is intentionally broader than the behavior-level test set. `STATIC_INVENTORY_ONLY` and `DOMAIN_TESTED_NOT_ONE_TO_ONE` rows are not proof of one-to-one behavioral equivalence. Review `reports/functional-traceability.csv` before asserting complete function parity.
8. The original 12.7 verification harness passes its static, wiring and superset gates. Its JSDOM runtime/persistence gate remains UNVERIFIED because `jsdom` is absent from the supplied ZIP and no dependency manifest/package installation is available in this offline authoring environment. The new app has its own passing Node and embedded-Chromium runtime tests; these do not substitute for the missing legacy JSDOM run.
9. The present work targets the T2 acceptance scope. T3 release gates and a general T3 CERTIFIED claim require their own evidence and have not been inferred from the T2 tests.

## Source snapshot

This deliverable was built from the user-provided repository ZIP, including its `.git` directory. The archive's worktree included one local commit ahead of `origin/main`, a mode-only change to the 12.7 verification harness, and the untracked `4ndr0prompts_v13.html` candidate. Git history additionally contained a reachable unified-13.0 introduction/removal and one unreachable preliminary 12.7 commit. The two historical-only HTML artifacts are identified in the inventory and are not silently omitted.
