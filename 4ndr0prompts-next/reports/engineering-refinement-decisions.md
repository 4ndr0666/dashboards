# Engineering refinement and alternative-selection record

## Scope and evidence standard

This record documents the alternatives evaluated during repository baseline selection and implementation refinement. Probabilities are engineering estimates for delivery success under the extracted repository and execution constraints; they are not measured statistical probabilities. A selected alternative is not a substitute for executed tests. Evidence paths are listed where behavior was exercised.

## Initial architecture alternatives

### Decision A — what constitutes the preservation baseline?

| Alternative | Selection factors | Expected result / execution difficulty | Estimated success |
|---|---|---|---:|
| Treat 12.7 as the complete baseline | Smallest migration surface; existing convergence contract; fastest delivery | Low difficulty, but would incorrectly trust a release-local 12.6 parity test and miss historical source/data deltas | 0.55 |
| Treat untracked 3LG v13 candidate as authoritative | Newer architecture; 3LG design integration; smaller modular surface | Medium difficulty, but schema and feature inspection found an invalid compiler default and missing/unused historical capabilities | 0.48 |
| Composite repository baseline by domain | Source lineage; record-level integrity; executable-behavior evidence | High discovery effort, but retains canonical data and assigns capability authority by evidence rather than release label | 0.84 |

**Selected:** composite baseline. Source comparison established shared catalog/preset/registry data in the 12.6/12.7 generation, schema-conformant seven-block HDL as the strongest formal source, REFRACT as an independent creative reference, and v13 as a design prototype. Evidence: `reports/repository-baseline-declaration.md`, `reports/iteration-inventory.csv`, `reports/canonical-data-reconciliation.csv`, `reports/authority-decisions.csv`.

### Decision B — application architecture

| Alternative | Selection factors | Expected result / execution difficulty | Estimated success |
|---|---|---|---:|
| Continue the monolithic HTML generation pattern | Lowest migration friction; source familiarity; simple distribution | Low initial difficulty, high coupling and regression risk; UI and business data remain entangled | 0.52 |
| Copy REFRACT's tab/panel structure | Reusable creative guide; independent variation board; storyboard patterns | Medium difficulty, but user explicitly rejected copying its navigation and the repository has additional technical/data domains | 0.63 |
| Build an independent modular composition workbench | Clear domain boundaries; progressive discovery; structured outputs and portable persistence | Higher initial engineering effort, but strongest maintainability and capability convergence | 0.82 |

**Selected:** independent modular workbench. Evidence: `reports/architecture.puml`, `src/` module boundaries, `tests/runtime.test.mjs`, `tests/browser_embedded_smoke.py`.

### Decision C — underlying composition representation

| Alternative | Selection factors | Expected result / execution difficulty | Estimated success |
|---|---|---|---:|
| Directly concatenate selected text fragments | Simplicity; low startup cost; easy prompt preview | Low difficulty, but technical metadata and multiple output formats diverge | 0.50 |
| Use per-format independent models | Per-target flexibility; familiar serialization; limited shared schema work | High maintenance cost and inconsistent saved states / compatibility semantics | 0.57 |
| Use one structured CompositionIR and target compilers | Single source of truth; reversible selections/overrides; output parity | Higher design cost, strongest consistency across natural, Flow, HDL, REFRACT, Markdown and workspace JSON | 0.86 |

**Selected:** one CompositionIR with deterministic target compilers. Evidence: `src/model.mjs`, `src/hdl.mjs`, `tests/compiler.test.mjs`.

## Three refinement rounds

### Refinement round 1 — canonical data consumption

| Candidate | Three selection factors | Result | Estimated success |
|---|---|---|---:|
| Keep only the global 34-pool PROMPTLIB_DATA | Fast initialization; simple search; exact compatibility | Rejected: enriched nested promptlib domains and optics/technical registries would remain inaccessible | 0.58 |
| Flatten all source registries into generic text rows | Single search model; easier UI; broad discoverability | Rejected: function-bearing / dynamic declarations would be misrepresented as data and metadata would be lost | 0.43 |
| Index typed source domains and retain dynamic declarations source-native | Preserves record type; keeps provenance; supports exact inspection | Selected; deterministic key/index and no fake records | 0.83 |

Executed refinement: canonical store indexes all catalog, promptlib, ARC, REFRACT, technical registry and source-native declarations. Records without IDs receive deterministic search references. Evidence: `tests/store.test.mjs` (including exact search identity), `tests/verify_data_schema.py`, `reports/data-schema-evidence.json`.

### Refinement round 2 — deterministic variation and inheritance

| Candidate | Three selection factors | Result | Estimated success |
|---|---|---|---:|
| Apply random values directly to active workspace | Lowest interaction latency; fewer objects; simple event wiring | Rejected: violates preview-before-apply and makes undo/reproducibility fragile | 0.40 |
| Generate candidates but ignore inherited locks / compatibility failures | More candidate throughput; simpler algorithm; less configuration code | Rejected: could modify protected anchors and silently weaken constraints | 0.35 |
| Generate seeded, non-mutating candidates; revalidate stale revision and effective locks on apply | Reproducibility; invariants; undoable commit | Selected | 0.87 |

Executed refinement: candidate previews remain non-mutating, apply rejects stale revisions, all-locked and empty-pool cases fail closed, profile inheritance is deterministic and cycle-checked, preset application preserves technical metadata. Evidence: `tests/variation.test.mjs`, `tests/model.test.mjs`, `tests/browser_embedded_smoke.py`.

### Refinement round 3 — authoring and synchronization compatibility

| Candidate | Three selection factors | Result | Estimated success |
|---|---|---|---:|
| Keep only text parsing and schema validation | Smallest editor; low maintenance; schema correctness | Rejected as insufficient for former AST authoring/cursor workflows | 0.60 |
| Reimplement the full historical UI verbatim | Familiar telemetry; exact controls; direct code reuse | Rejected: conflicts with independent architecture and carries coupled UI state | 0.56 |
| Restore AST block/parameter spans, cursor telemetry, strict JSON format, schema-checked prune; model sync as Lamport LWW + explicit set-union semantics | Authoring usability; deterministic validation; documented sync semantics | Selected; the old UI is not copied | 0.84 |

Executed refinement: source-spanned HDL AST navigation, cursor telemetry, strict JSON formatting, and schema-checked pruning were restored. Cross-tab synchronization applies a newer remote snapshot to mutable draft state, unions stable-ID saved artifacts/favorites/campaigns/shots/composites, and preserves dirty local edits through explicit conflict. Evidence: `tests/compiler.test.mjs`, `tests/sync.test.mjs`, `tests/browser_embedded_smoke.py`.

## Three substantive implementation / testing cycles

1. **Baseline and compiler cycle:** source extraction, canonical data bundle, formal seven-block HDL schema, initial CompositionIR and multiple target compilers. Verified using data/schema audit and compiler/migration tests.
2. **Configuration and production cycle:** parent-child profile inheritance, inherited locks, preset technical metadata, deterministic seeded candidates, history undo, frozen queue objects, six REFRACT composite layouts, migration and portable packages. Verified using model/variation/production/migration/persistence tests and the Chromium scenario.
3. **Interaction and compatibility cycle:** corrected exact-record inspector identity, fixed mobile content-addressed overflow, added HDL AST navigation and source spans, restored LWW/set-union synchronization semantics, added the mobile/AST browser checks and re-pinned workload fingerprints. Verified using the complete Node suite, embedded Chromium interaction test, 3LG audit, schema audit and paired performance workload.

## Known evidence boundaries

- The embedded Chromium test executes the actual production ES modules, CSS, and canonical data but uses an `about:blank` adapter because the host blocks normal local HTTP/file navigation. It does not claim production-origin IndexedDB/BroadcastChannel/Worker E2E.
- The restored synchronization semantics are Lamport-ordered last-writer-wins workspace snapshots plus set-union behavior, not a general multi-master CRDT. Dirty local edits are not merged automatically.
- Static inventory and symbol mapping exceed the number of behavior-level tests. A mapping row is not itself proof of one-to-one equivalence; statuses remain bounded accordingly.
- No T3 or unconditional repository-wide CERTIFIED claim is made solely from this T2 work.
