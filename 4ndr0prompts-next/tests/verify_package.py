#!/usr/bin/env python3
"""Delivery completeness and traceability inventory validation."""
from pathlib import Path
import csv, json, sys
ROOT=Path(__file__).resolve().parents[1]
required=['index.html','README.md','src/app.mjs','src/store.mjs','src/model.mjs','src/hdl.mjs','src/variation.mjs','src/production.mjs','src/migration.mjs','src/persistence.mjs','styles/threeglass.css','data/canonical-bundle.json','contracts/acceptance-contract.json','reports/functional-traceability.csv','reports/canonical-data-reconciliation.csv','reports/architecture.puml','tests/compiler.test.mjs','tests/variation.test.mjs','tests/model.test.mjs','tests/migration.test.mjs','tests/persistence.test.mjs','tests/production.test.mjs','tests/runtime.test.mjs','tests/verify_data_schema.py','tests/verify_3lg.py','tools/benchmark.mjs','tools/workload.mjs','reports/architecture.puml','reports/html-source-inventory.csv','reports/iteration-inventory.csv','reports/original-functional-inventory.csv','reports/proposed-functional-inventory.csv','reports/functional-traceability.csv','reports/canonical-data-reconciliation.csv','reports/performance-evidence.json','contracts/performance-workload.json','governance/4ndr0neering-v8.3.0/SKILL.md']
missing=[x for x in required if not (ROOT/x).is_file()]
trace=list(csv.DictReader((ROOT/'reports/functional-traceability.csv').open())) if (ROOT/'reports/functional-traceability.csv').exists() else []
data=list(csv.DictReader((ROOT/'reports/canonical-data-reconciliation.csv').open())) if (ROOT/'reports/canonical-data-reconciliation.csv').exists() else []
ledger=json.loads((ROOT/'.4ndr0/convergence-ledger.json').read_text())
contract=json.loads((ROOT/'contracts/acceptance-contract.json').read_text())
fail=[]
if missing: fail.append(f'missing files: {missing}')
if not trace: fail.append('functional traceability table empty')
if not data: fail.append('canonical data reconciliation table empty')
if len(contract.get('criteria',[]))!=13: fail.append('T2 contract criteria count changed')
if len(ledger.get('states',{}))!=13: fail.append('convergence ledger state count changed')
if set(ledger.get('states',{}))!={c['id'] for c in contract.get('criteria',[])}: fail.append('convergence ledger states do not match immutable contract')
if ledger.get('contract_sha256')!='716c87298c656e6e16d236472f75e435fe2b8f2c1213c2354dda06affe817144': fail.append('acceptance contract hash changed')
status='PASS' if not fail else 'FAIL'
print(json.dumps({'status':status,'missing_files':missing,'functional_traceability_rows':len(trace),'canonical_data_rows':len(data),'mandatory_criteria':len(contract.get('criteria',[])),'ledger_status':ledger.get('status'),'failures':fail},indent=2))
if fail: sys.exit(1)
