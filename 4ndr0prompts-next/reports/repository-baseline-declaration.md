# Repository-wide baseline declaration

## Scope and retrieval boundary

Source was the user-supplied `4ndr0prompts.zip`, including its embedded `.git` directory. The audit inspects the extracted current working tree, reachable commit graph and one unreachable commit object. The archive has no tags and contains only the `main` branch plus its `origin/main` tracking ref. It is therefore not appropriate to characterize this as a multi-branch or tagged release history.

The current worktree also includes an untracked `4ndr0prompts_v13.html` and a file-mode-only change to `tests/verify_unified_dashboard.py`; both were included in source analysis. The unreachable v12.7 commit is included in the history inventory, not silently omitted.

## Iteration and source inventory

- `html-source-inventory.csv`: every HTML source represented in the current archive or historical Git-only commits (including withdrawn 13.0 and Hailuo source).
- `iteration-inventory.csv`: version/source lineage and static properties for those HTML artifacts. File version labels are descriptive, not authority declarations.
- `git-history-inventory.csv`: reachable and unreachable commit records, parents and author timestamps.
- `repository-resource-inventory.csv`: all non-Git files in the supplied current worktree with byte sizes and SHA-256.
- `original-functional-inventory.csv`: source-symbol/declaration inventory across snapshots. Rows are not unique application capabilities; the same code is repeated across generations.
- `functional-traceability.csv`: broad responsibility mapping from source declarations to proposed modules. It does not claim one-to-one behavioral equivalence.

## Authority decisions

1. **Catalog and preset data:** the shared data in 12.6 ARGON, 12.6 CLAUDE and 12.7 is the strongest current canonical candidate, totaling 1,467 catalog records, 335 presets and 3,350 resolvable preset-part references. v13 retains the same stable IDs and data with limited numeric representation normalization.
2. **Enriched data:** keep `BASE_DATA.promptlib` separate from the standalone 34-pool `PROMPTLIB_DATA`. The enriched object contributes 28 domains, 25 flat indexes and 43 nested completions.
3. **Prompt arcs:** preserve `PROMPT_ARC_REGISTRY` (43 completions and 21 layout presets) independently from the enriched prompt library.
4. **REFRACT:** preserve its own recipe/archetype/movement/master/notes/story-arc resources and six layout definitions. It is a separate creative-workflow source, not the application baseline.
5. **Technical registries:** 32 structured registries are extracted. Twelve function-bearing/dynamic registries remain source-native; normalizing executable declarations into fictitious static records would corrupt their semantics.
6. **HDL:** the Draft 2020-12 schema `urn:4ndr0prompts:hdl:v8` and the valid 12.6/12.7 canonical default are authoritative for the seven-block serialization contract. The v13-generated default failed this schema with 34 nested validation errors during the audit. Legacy authoring/serialization stays separate.
7. **Architecture:** the untracked v13 file is a design candidate, not a complete superseding application. It has 493 named functions and retains valuable IR/3LG concepts, but source review identified incomplete integration (including snippets, ontology/tags, preset technical metadata), no IndexedDB persistence or rich HDL AST editor parity, synchronous batch execution, and no CRDT-equivalent merge.
8. **REFRACT layout geometry:** preserve six concrete layout mappings, including exact panel count and grid dimensions.
9. **Historical storage:** source code reveals legacy localStorage and IndexedDB namespaces, but actual user data can only be discovered and migrated in the originating browser. The app can provide a read-only scanner/import staging, not prove that a user device contains recoverable data.

## Functional comparison boundary

Static symbol counts are inventories, not equivalence proofs. The source declarations repeated across snapshots are not unique capabilities. Behavioral preservation is therefore represented as domain tests and explicit remaining non-equivalences. In particular, the implementation has conflict-aware cross-tab signaling, not the original CRDT merge semantics; browser E2E is unverified in this environment; and the full historical HDL AST/editor UI is not a one-for-one replica. These remain open requirements, not dismissed or relabeled as preserved.

## Authoritative baseline conclusion

No whole-file iteration is declared authoritative. The baseline is composite: shared 12.6/12.7 canonical data and schema; independently preserved REFRACT source material; 32 static plus 12 source-native technical registries; historical storage/HDL compatibility paths; and per-capability behavior validated against source and tests. The v13 candidate contributes architectural ideas but cannot overrule the data, schema or functional history.
