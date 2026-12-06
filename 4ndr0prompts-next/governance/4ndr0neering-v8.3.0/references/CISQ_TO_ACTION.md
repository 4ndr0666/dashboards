# Public CISQ weakness families → original PF mitigation candidates

The machine-readable crosswalk `CISQ_PUBLIC_CWE_CROSSWALK.json` maps 18 publicly listed CISQ performance CWE identifiers (15 parents and three children) to this skill's **original** PF-001–PF-018 prescriptions. These are not copied ISO standard clauses or certified CWE rules.

| CWE | Investigation / proposed conditional mitigation |
|---|---|
| 404, 401, 772, 775 | PF-010/PF-018: bound resource lifetimes and evaluate memory/handle pressure with actual profiles |
| 424 | PF-016: reconcile access-path authority without removing security checks |
| 1042 | PF-017: simplify shared state ownership if safe; never force a singleton on principle |
| 1043 | PF-009: profile aggregation size and cache locality; test compact/columnar layouts |
| 1046 | PF-010: measure immutable concatenation overhead and trial buffered building |
| 1049 | PF-011: inspect query count and plans, batching/indexing where semantically safe |
| 1050 | PF-006/PF-012: remove invariant work or expensive operations from loops if measured |
| 1057 | PF-016: preserve designated data management and security controls |
| 1060 | PF-011: reduce inefficient server round trips and transaction amplification |
| 1067 | PF-012: test indexed lookup against repeated sequential search for real data sizes |
| 1072 | PF-013: consider pooling only after measuring setup costs and contention |
| 1073 | PF-011: trace invokable data accesses and consolidate repeated work |
| 1089 | PF-011: evaluate excessive indexes against actual read/write patterns |
| 1091 | PF-010: enforce explicit cleanup and check retention effects |
| 1094 | PF-011: analyze range scans and representative query plans |

The bundled Python AST scanner only emits **advisory hints** about nested loops and selected resource calls in loops. It does not detect all 18 CWEs or establish ISO/IEC 5055 conformity. For another language, use suitable external tools and record their coverage; absent tool support is `UNVERIFIED`, not green.

A mitigation decision must include a source location, measured or plausibly characterized workload, hypothesized bottleneck, candidate change, correctness result, measured before/after resource costs, and rollback evidence. If no improvement is established, retain the simple correct baseline.

References: https://www.it-cisq.org/coding-rules/ and https://www.it-cisq.org/standards/code-quality-standards/ .
