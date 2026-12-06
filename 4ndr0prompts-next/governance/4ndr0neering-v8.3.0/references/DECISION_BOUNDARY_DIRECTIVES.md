# 4ndr0neering Decision-Boundary Directives (DB-2026.1)

**Status:** Original engineering directive integrating TypeSafe System One (Decision Model, e.g. Jev) craft into the 4ndr0neering convergence protocol. Applies whenever a codebase replaces brittle heuristics or untyped LLM prompt-and-parse steps with calibrated, typed probabilistic judgments, or uses System One models for advisory triage.

## Core Architectural Law: Judgments from System One, Decisions in Code

- **Deterministic code owns the decision.** Arithmetic, date math, exact lookups, business policy, thresholds, routing, and error handling live in visible, testable code modeled as an explicit **truth table**.
- **System One supplies atomic, calibrated judgments.** Use typed primitives (`Choice`, `Noul`, `Score`, `Box`) only for inputs that genuinely require understanding language, images, or unstructured context. If deterministic code alone can make the decision reliably, do not add a model call.
- **Probabilistic judgment is never deterministic proof.** System One outputs cannot substitute for unit tests, SHA-256 hashes, paired benchmarks (`4ndr0_perf.py`), or AST/symbol verification. When used for advisory engineering triage (e.g. cross-language risk screening), results remain `HINTS_ONLY` / `UNVERIFIED` until confirmed deterministically.

## 12 Normative Directives (`DB-001`–`DB-012`)

| ID | Normative requirement | Detection and verification |
|---|---|---|
| DB-001 | **MUST** separate judgment from action: ask System One for atomic observable judgments, and encode all branching/escalation logic in a deterministic truth table in code. | `4ndr0_decision.py validate` verifies explicit truth-table rules; reject action-level questions ("What should the agent do next?"). |
| DB-002 | **MUST** centralize all question wording, option names, criteria, and thresholds in one canonical, SHA-256-fingerprinted module (DRY single source of truth). | `questions_module` path + `sha256` verified on disk by `4ndr0_decision.py validate`; tracked by `4ndr0_hash.py`. |
| DB-003 | **MUST** pass the **human test** on request state: supply only relevant, named JSON fields (names over raw IDs, full thread context, known facts stated explicitly); omit irrelevant fields and empty-list noise. | Code review + logged request payloads; never serialize nested JSON strings inside string fields. |
| DB-004 | **MUST** ask one concrete, observable judgment per question; split compound `"or"`/`"and"` conditions and multi-rule checklists into separate atomic questions. | `4ndr0_decision.py validate` flags compound `"or"` and LLM-style preamble yellow flags. |
| DB-005 | **MUST** pair every `Choice` and `Box` with a companion `Noul` null-guard in the same request (unless the domain is provably exhaustive), because `Choice` always picks an option and `Box` always returns a location. | `4ndr0_decision.py validate` requires `null_guard_noul_id` or explicit `exhaustive_domain_rationale`. |
| DB-006 | **MUST** use descriptive semantic option names (e.g. `refund_request`, `shipping_delay`) rather than positional labels (`A`, `option_1`, `left`), and describe `Noul` `false` criteria and `Score` levels as concrete standalone situations. | `4ndr0_decision.py validate` rejects positional option names as `DEFECT` and flags lazy `"not ..."` negations. |
| DB-007 | **MUST** define explicit `Noul` decision bands (`0 < low < high < 1`, starting default `0.3` / `0.7`) and assign a truth-table outcome to the indeterminate middle band (`uncertain`), rather than coercing `0.5` into yes/no. | `4ndr0_decision.py validate` checks threshold ordering and middle-band coverage; `eval-table` enforces band routing. |
| DB-008 | **MUST NOT** use raw `confidence` as the decision gate (`confidence` measures distribution concentration, not correctness); inspect calibrated probabilities, top options, and full `Score` level distributions (watching for bimodal peaks hidden by a middle position). | `4ndr0_decision.py validate` rejects `confidence`-gated rules as `DEFECT`; `eval-table` flags bimodal `Score` distributions. |
| DB-009 | **MUST** fail closed on API/network/timeout errors (`on_api_error` in `raise`, `escalate`, `block`): never coerce a failed call into `"no"`, `false`, or a silent fallback answer; keep API keys server-side and log exact request payloads for replay. | `4ndr0_decision.py validate` rejects fail-open error policies; `eval-table` verifies fail-closed error propagation. |
| DB-010 | **SHOULD** bundle questions sharing the same state into one request and use **speculative fan-out** (asking conditional follow-up questions in parallel and letting code ignore unneeded answers) to minimize latency and cost. | Group shared-state questions under the same `request_group`; split into a second request only when state must be fetched/built from an earlier answer or when a field measurably misleads another question. |
| DB-011 | **MUST NOT** commit **prompt gymnastics**: no criteria naming specific test items, no per-failure caveat clauses, no thresholds over-fitted to a handful of cases, no unit tests asserting exact probabilities, and no silent code overrides of answers. | Fix wrong answers in strict diagnostic order: (1) actual payload sent, (2) state human test, (3) options/candidates completeness, (4) question decomposition, (5) wording, (6) model jaggedness docs. |
| DB-012 | **MUST** obtain explicit user permission, budget, and data-privacy disclosure before sending live test requests using `TYPESAFE_API_KEY`; in sandboxed or air-gapped environments without live API access, run offline contract/fixture validation and record live API behavior as `UNVERIFIED` (never fabricate live pass). | Live probing logs exact request/response payloads on representative, hard, and negative cases; offline mode runs `4ndr0_decision.py eval-table` against recorded fixtures. |

## Standard Cookbooks Mapping

When designing a System One integration, start from the matching canonical pattern:
1. **Route & Fill Arguments:** Identify user intent and argument bindings in one request; deterministic handler executes in code (`intent-routing`, `function_calling`).
2. **Select Instead of Generate:** Deterministic code extracts candidate spans/values; System One selects the intended candidate; code normalizes/copies (`value extraction`, `date extraction`, `structure recovery`).
3. **Find & Judge Evidence:** Retrieve candidates deterministically; score relevance per item (`line-by-line search`, `re-ranking`, `classifying RAG passages`).
4. **Turn Answers into Data:** Score orthogonal dimensions once; compute weighted scores or features in code (`composite scoring`, `feature discovery`).
5. **Verify & Escalate:** Check claims or extracted fields against source evidence; route failed or middle-band cases to a human or reasoning model (`citation checks`, `extraction cascades`).

## Live Documentation (Source of Truth for API/SDK Syntax)

When network access is available, consult the live TypeSafe docs rather than guessing version-dependent SDK or schema details:
- Index: `https://docs.typesafe.ai/llms.txt` (append `.md` to paths; resolve relative links against `https://docs.typesafe.ai`)
- Schemas & API: `https://api.typesafe.ai/openapi.json`, `https://docs.typesafe.ai/go/api.md`, `https://docs.typesafe.ai/go/python-sdk.md`, `https://docs.typesafe.ai/go/js-sdk.md`
- Primitives & Jaggedness: `https://docs.typesafe.ai/go/primitives.md`, `https://docs.typesafe.ai/go/advanced.md`, `https://docs.typesafe.ai/go/models.md`, `https://docs.typesafe.ai/go/jaggedness.md`
- Architecture & Cookbooks: `https://docs.typesafe.ai/go/how-to-build.md`, `https://docs.typesafe.ai/go/patterns.md`, `https://docs.typesafe.ai/go/cookbooks.md`
