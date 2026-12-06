# 4ndr0prompts — Unified Composition Workbench

**Status:** T2 architectural candidate · not production-certified  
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

Cross-tab notifications use `BroadcastChannel`. A clean tab may load a newer valid revision. When the local workspace is dirty, a remote revision raises a conflict and does not overwrite local edits. **This is conflict-aware synchronization, not a CRDT replacement.** The old CRDT behavior remains a documented unresolved compatibility item.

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
node tools/benchmark.mjs
```

The included browser E2E scenario is `tests/browser_smoke.py`; it requires Python Playwright and a Chromium runtime. In the authoring environment Chromium navigation to the local server was blocked by the environment policy, so browser mouse/keyboard E2E remains **UNVERIFIED**. This is not represented as a passing application test.

`tools/benchmark.mjs` invokes the supplied @4ndr0neering v8.3 performance controller using a paired, deterministic workload. The legacy side uses a linear catalog scan; the candidate side uses the trigrams/kind index. Both run the same compilation and seeded variation operations and must produce identical workload fingerprints. The measurement is host/workload-specific; it is not a universal performance guarantee.

The immutable T2 acceptance contract is `contracts/acceptance-contract.json`. Its SHA-256 is pinned in `.4ndr0/convergence-ledger.json`. Unverified or blocked gates cannot be promoted to verified; do not edit the contract to make a failed gate pass. The full supplied engineering skill, including its scripts, references, schemas and tests, is preserved under `governance/4ndr0neering-v8.3.0/`.

## Current known limitations / non-equivalences

1. Browser E2E has not passed in this environment. Service tests and static wiring checks are not substitutes.
2. The application provides conflict detection, not a semantic CRDT merge equivalent to the former implementation.
3. The HDL editor provides tagged parsing, schema validation and deterministic compilation. The old rich AST editor/cursor telemetry UI is not yet reproduced one-for-one; source declarations are covered in the traceability register rather than claimed equivalent.
4. The former Worker batch-job orchestration has been replaced by a dedicated candidate-generation worker. Browser worker lifecycle is not yet E2E-verified.
5. The local legacy-store scanner can only enumerate data in the browser profile where the new application is running. Historical formats not present in that profile remain preserved in the source and audit records, not magically restored as live user data.
6. Dynamic/function-bearing source registries are preserved source-native and exposed as such; no unsupported executable semantics are fabricated from static extraction.
7. The app has not been certified T2/T3. Review `.4ndr0/convergence-ledger.json` and `reports/acceptance-status.json` before any release decision.

## Source snapshot

This deliverable was built from the user-provided repository ZIP, including its `.git` directory. The archive's worktree included one local commit ahead of `origin/main`, a mode-only change to the 12.7 verification harness, and the untracked `4ndr0prompts_v13.html` candidate. Git history additionally contained a reachable unified-13.0 introduction/removal and one unreachable preliminary 12.7 commit. The two historical-only HTML artifacts are identified in the inventory and are not silently omitted.
