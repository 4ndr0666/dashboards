#!/usr/bin/env python3
"""Validate delivery contents and the active T2 convergence evidence chain."""
from __future__ import annotations
import csv
import hashlib
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
CONTRACT = ROOT / 'contracts/acceptance-contract.json'
LEDGER = ROOT / '.4ndr0/round-3/convergence-ledger.json'
CONTROLLER = ROOT / 'governance/4ndr0neering-v8.3.0/scripts/4ndr0_converge.py'

REQUIRED = [
    'index.html', 'README.md', 'styles/threeglass.css', 'data/canonical-bundle.json',
    'src/app.mjs', 'src/store.mjs', 'src/model.mjs', 'src/hdl.mjs', 'src/sync.mjs',
    'src/variation.mjs', 'src/production.mjs', 'src/migration.mjs', 'src/persistence.mjs', 'src/util.mjs',
    'src/variation-worker.mjs',
    'contracts/acceptance-contract.json', 'contracts/acceptance-contract-v1.0.json', 'contracts/performance-workload.json',
    'reports/repository-baseline-declaration.md', 'reports/repository-baseline.json', 'reports/repository-discovery.json',
    'reports/git-history-inventory.csv', 'reports/html-source-inventory.csv', 'reports/iteration-inventory.csv',
    'reports/repository-resource-inventory.csv', 'reports/original-functional-inventory.csv',
    'reports/proposed-functional-inventory.csv', 'reports/functional-traceability.csv',
    'reports/canonical-data-reconciliation.csv', 'reports/authority-decisions.csv',
    'reports/architecture.puml', 'reports/alignment-evidence.json', 'reports/browser-runtime-evidence.json',
    'reports/performance-evidence.json', 'reports/data-schema-evidence.json', 'reports/threeglass-evidence.json',
    'reports/engineering-governance-evidence.json', 'reports/browser-origin-restriction.json',
    'reports/engineering-refinement-decisions.md', 'reports/acceptance-status.json', 'reports/application-test-evidence.json',
    'tests/compiler.test.mjs', 'tests/variation.test.mjs', 'tests/model.test.mjs', 'tests/migration.test.mjs',
    'tests/persistence.test.mjs', 'tests/production.test.mjs', 'tests/store.test.mjs', 'tests/sync.test.mjs',
    'tests/runtime.test.mjs', 'tests/browser_embedded_smoke.py', 'tests/verify_application_runtime.py',
    'tests/verify_data_schema.py', 'tests/verify_3lg.py', 'tests/verify_package.py',
    'tools/benchmark.mjs', 'tools/workload.mjs', 'governance/4ndr0neering-v8.3.0/SKILL.md',
    'governance/4ndr0neering-v8.3.0/scripts/4ndr0_converge.py',
]


def sha(raw: bytes) -> str:
    return hashlib.sha256(raw).hexdigest()


def load_csv(path: Path) -> list[dict]:
    with path.open(encoding='utf-8', newline='') as handle:
        return list(csv.DictReader(handle))


def main() -> int:
    missing = [path for path in REQUIRED if not (ROOT / path).is_file()]
    failures: list[str] = []
    if missing:
        failures.append(f'missing required files: {missing}')

    contract = json.loads(CONTRACT.read_text(encoding='utf-8'))
    ledger = json.loads(LEDGER.read_text(encoding='utf-8')) if LEDGER.is_file() else {}
    criteria = contract.get('criteria', [])
    criterion_ids = {item.get('id') for item in criteria}
    if contract.get('version') != '1.0' or contract.get('acceptance_revision') != '1.1':
        failures.append('active acceptance contract schema/revision is not 1.0 / 1.1')
    if not criteria or len(criterion_ids) != len(criteria):
        failures.append('acceptance criteria are empty or contain duplicate identifiers')
    if len(criteria) != 13 or not all(item.get('mandatory') is True for item in criteria):
        failures.append('T2 acceptance contract mandatory criterion set changed unexpectedly')
    expected_sha = sha(CONTRACT.read_bytes())
    if ledger.get('contract_sha256') != expected_sha:
        failures.append('round-3 convergence ledger is not pinned to the active acceptance contract')
    states = ledger.get('states', {})
    if set(states) != criterion_ids:
        failures.append('round-3 ledger states do not match the active criterion identifiers')
    valid_states = {'PENDING', 'VERIFIED', 'UNVERIFIED', 'BLOCKED', 'DEFECT'}
    if any(state not in valid_states for state in states.values()):
        failures.append('round-3 ledger contains an invalid evidence state')

    # This gate runs last. All prior mandatory gates must have passed; the delivery
    # criterion itself may still be PENDING until the controller records this pass.
    delivery_id = 'evidence_derived_traceability_and_delivery'
    prerequisites = {key: value for key, value in states.items() if key != delivery_id}
    pending_prerequisites = {key: value for key, value in prerequisites.items() if value != 'VERIFIED'}
    if pending_prerequisites:
        failures.append(f'mandatory prerequisites remain unresolved: {pending_prerequisites}')
    # Prior DEFECT/UNVERIFIED attempts remain in the hash-chained history and
    # may be mitigated and rerun; only the current event determines its state.

    trace = load_csv(ROOT / 'reports/functional-traceability.csv') if (ROOT / 'reports/functional-traceability.csv').exists() else []
    data = load_csv(ROOT / 'reports/canonical-data-reconciliation.csv') if (ROOT / 'reports/canonical-data-reconciliation.csv').exists() else []
    if len(trace) < 15000:
        failures.append(f'functional traceability inventory unexpectedly small: {len(trace)} rows')
    if len(data) < 2000:
        failures.append(f'canonical data reconciliation inventory unexpectedly small: {len(data)} rows')

    browser = json.loads((ROOT / 'reports/browser-runtime-evidence.json').read_text()) if (ROOT / 'reports/browser-runtime-evidence.json').is_file() else {}
    if browser.get('status') != 'PASS':
        failures.append('embedded Chromium runtime evidence is not PASS')
    checks = {item.get('label'): item.get('exit_code') for item in browser.get('checks', [])}
    if checks.get('node-service-runtime') != 0 or checks.get('chromium-interaction-runtime') != 0:
        failures.append('runtime evidence lacks successful Node and Chromium checks')

    performance = json.loads((ROOT / 'reports/performance-evidence.json').read_text()) if (ROOT / 'reports/performance-evidence.json').is_file() else {}
    if performance.get('status') != 'VERIFIED':
        failures.append('workload-specific performance evidence is not VERIFIED')
    schema = json.loads((ROOT / 'reports/data-schema-evidence.json').read_text()) if (ROOT / 'reports/data-schema-evidence.json').is_file() else {}
    if schema.get('status') != 'PASS' or schema.get('catalog_count') != 1467 or schema.get('preset_count') != 335:
        failures.append('canonical data/schema evidence does not match the reconciled inventory')
    threeglass = json.loads((ROOT / 'reports/threeglass-evidence.json').read_text()) if (ROOT / 'reports/threeglass-evidence.json').is_file() else {}
    if threeglass.get('status') != 'PASS' or len(threeglass.get('checks', {})) < 19:
        failures.append('3LG conformance evidence is incomplete')
    alignment = json.loads((ROOT / 'reports/alignment-evidence.json').read_text()) if (ROOT / 'reports/alignment-evidence.json').is_file() else {}
    if alignment.get('status') != 'VERIFIED' or alignment.get('defect_count') != 0:
        failures.append('bidirectional module alignment evidence is not VERIFIED')

    # The convergence controller holds an exclusive flock while running this
    # final delivery command. Do not spawn a second controller process here:
    # it would block on the parent's lock. Verify the exact same chain contract
    # in-process (canonical event bytes, sequential hashes, evidence file hashes,
    # and reconstructed state equality) to avoid nested-lock deadlock.
    try:
        if not CONTROLLER.is_file() or not LEDGER.is_file():
            raise ValueError('controller or ledger missing')
        # The controller records the original absolute project root. The app ZIP
        # is intentionally relocatable, so verify the same event/evidence chain
        # against this extraction root without mutating the stored ledger.
        ledger_root_recorded = ledger.get('project_root', '')
        ledger_root_matches = Path(ledger_root_recorded).resolve() == ROOT.resolve()
        reconstructed = {item['id']: 'PENDING' for item in criteria}
        previous = '0' * 64
        events = ledger.get('events', [])
        for index, event in enumerate(events):
            if event.get('seq') != index + 1 or event.get('previous_hash') != previous:
                raise ValueError(f'event sequence/hash predecessor mismatch at {index + 1}')
            unsigned = {key: value for key, value in event.items() if key != 'event_hash'}
            expected_event_hash = sha(json.dumps(unsigned, sort_keys=True, ensure_ascii=False, separators=(',', ':')).encode())
            if event.get('event_hash') != expected_event_hash:
                raise ValueError(f'event digest mismatch at {index + 1}')
            criterion_id = event.get('criterion_id')
            state = event.get('status')
            if criterion_id not in reconstructed or state not in valid_states:
                raise ValueError(f'unrecognized event criterion/state at {index + 1}')
            evidence_path = (ROOT / event.get('evidence_path', '')).resolve()
            if not evidence_path.is_relative_to(ROOT.resolve()) or not evidence_path.is_file():
                raise ValueError(f'evidence path missing or escapes project root at {index + 1}')
            if sha(evidence_path.read_bytes()) != event.get('evidence_sha256'):
                raise ValueError(f'evidence digest mismatch at {index + 1}')
            reconstructed[criterion_id] = state
            previous = expected_event_hash
        if reconstructed != states:
            raise ValueError('reconstructed states differ from convergence ledger')
    except (ValueError, OSError, KeyError, TypeError) as exc:
        failures.append('round-3 convergence hash chain is invalid: ' + str(exc))

    governance = json.loads((ROOT / 'reports/engineering-governance-evidence.json').read_text()) if (ROOT / 'reports/engineering-governance-evidence.json').is_file() else {}
    if governance.get('status') != 'PASS' or governance.get('verified_test_count') != 40:
        failures.append('engineering governance evidence is incomplete')
    app_tests = json.loads((ROOT / 'reports/application-test-evidence.json').read_text()) if (ROOT / 'reports/application-test-evidence.json').is_file() else {}
    if app_tests.get('status') != 'PASS' or app_tests.get('tests') != 41 or app_tests.get('passed') != 41 or app_tests.get('failed') != 0:
        failures.append('complete application Node test evidence is not 41/41 PASS')
    origin = json.loads((ROOT / 'reports/browser-origin-restriction.json').read_text()) if (ROOT / 'reports/browser-origin-restriction.json').is_file() else {}
    if origin.get('status') != 'BLOCKED_BY_HOST_POLICY' or 'ERR_BLOCKED_BY_ADMINISTRATOR' not in origin.get('stderr', ''):
        failures.append('normal-origin browser restriction is not accurately recorded')
    acceptance = json.loads((ROOT / 'reports/acceptance-status.json').read_text()) if (ROOT / 'reports/acceptance-status.json').is_file() else {}
    if acceptance.get('status') != 'CERTIFIED' or acceptance.get('acceptance_tier') != 'T2' or acceptance.get('mandatory_verified') != 13 or acceptance.get('mandatory_total') != 13:
        failures.append('evidence-derived T2 acceptance status is not 13/13 CERTIFIED')
    if acceptance.get('contract_sha256') != expected_sha or acceptance.get('ledger_event_chain') != 'VALID':
        failures.append('acceptance status contract pin or ledger chain is inconsistent')

    verified = sum(value == 'VERIFIED' for value in states.values())
    output = {
        'status': 'PASS' if not failures else 'FAIL',
        'acceptance_revision': contract.get('acceptance_revision'),
        'acceptance_contract_sha256': expected_sha,
        'missing_files': missing,
        'functional_traceability_rows': len(trace),
        'canonical_data_rows': len(data),
        'mandatory_criteria': len(criteria),
        'verified_criteria_before_delivery_gate': verified,
        'pending_criteria': sum(value == 'PENDING' for value in states.values()),
        'ledger_events': len(ledger.get('events', [])),
        'ledger_root_rebased_in_memory': bool(ledger) and not ledger_root_matches,
        'performance_status': performance.get('status'),
        'browser_runtime_status': browser.get('status'),
        'alignment_status': alignment.get('status'),
        'failures': failures,
    }
    print(json.dumps(output, indent=2))
    return 0 if not failures else 1


if __name__ == '__main__':
    raise SystemExit(main())
