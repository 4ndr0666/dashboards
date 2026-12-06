#!/usr/bin/env python3
"""Adversarial gates for original 4ndr0neering v8.2 performance/convergence modules."""
from __future__ import annotations
import hashlib, importlib.util, json, subprocess, sys, tempfile, unittest
from pathlib import Path

ROOT=Path(__file__).resolve().parents[1]
PERF=ROOT/'scripts/4ndr0_perf.py'
CONVERGE=ROOT/'scripts/4ndr0_converge.py'
PY=sys.executable

def cmd(script:Path,*arguments:str,cwd:Path|None=None):
    return subprocess.run([PY,str(script),*arguments],cwd=cwd,stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True,timeout=50)
def sha(path:Path):return hashlib.sha256(path.read_bytes()).hexdigest()
def module(path:Path,name:str):
    spec=importlib.util.spec_from_file_location(name,path);mod=importlib.util.module_from_spec(spec);spec.loader.exec_module(mod);return mod

class PerformanceProtocolTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):cls.perf=module(PERF,'perf_v82')
    def test_01_public_cisq_reference_exact_cardinality(self):
        d=json.loads((ROOT/'references/CISQ_PUBLIC_CWE_CROSSWALK.json').read_text())
        self.assertFalse(d['iso_conformity_claim']);self.assertEqual(len(d['rules']),18)
        self.assertEqual(sum(x['kind']=='parent' for x in d['rules']),15)
        self.assertEqual(sum(x['kind']=='child' for x in d['rules']),3)
        self.assertEqual(len({x['cwe'] for x in d['rules']}),18)
    def test_02_clear_regression_is_defect(self):
        r=self.perf.evaluate_measurements([10]*15,[20]*15,5)
        self.assertEqual(r['status'],'DEFECT');self.assertGreater(r['paired_bootstrap_ci95'][0],1.05)
    def test_03_clear_improvement_is_verified(self):
        r=self.perf.evaluate_measurements([20]*15,[10]*15,0)
        self.assertEqual(r['status'],'VERIFIED');self.assertLess(r['paired_bootstrap_ci95'][1],1)
    def test_04_ambiguous_measurements_are_not_passing(self):
        r=self.perf.evaluate_measurements([10]*16,[9,11]*8,0)
        self.assertEqual(r['status'],'UNVERIFIED_NOISE')
    def test_05_absolute_budget_overrides_speedup(self):
        r=self.perf.evaluate_measurements([20]*10,[10]*10,5,5)
        self.assertEqual(r['status'],'DEFECT');self.assertTrue(r['absolute_budget_exceeded'])
    def test_06_short_or_invalid_samples_rejected(self):
        with self.assertRaises(ValueError):self.perf.evaluate_measurements([1]*3,[2]*3,5)
        with self.assertRaises(ValueError):self.perf.evaluate_measurements([1]*10,[float('nan')]*10,5)
    def mkbenchmark(self,root:Path, mismatch=False, tamper=False):
        b=root/'base.sh';c=root/'cand.sh'
        b.write_text('sleep 0.05\nprintf "SAME\\n"\n')
        c.write_text('sleep 0.001\nprintf "DIFFERENT\\n"\n' if mismatch else 'sleep 0.001\nprintf "SAME\\n"\n')
        spec={'version':'1.0','workload_id':'case','baseline_command':['sh','base.sh'],'candidate_command':['sh','cand.sh'],
            'samples':9,'warmups':2,'timeout_seconds':5,'max_regression_pct':8,
            'fingerprints':{'baseline':[{'path':'base.sh','sha256':'0'*64 if tamper else sha(b)}],
                            'candidate':[{'path':'cand.sh','sha256':sha(c)}]}}
        (root/'spec.json').write_text(json.dumps(spec))
    def test_07_real_commands_timed_and_source_pinned(self):
        with tempfile.TemporaryDirectory() as td:
            root=Path(td);self.mkbenchmark(root)
            res=cmd(PERF,'run','--root',td,'--contract',str(root/'spec.json'),'--output',str(root/'report.json'))
            self.assertEqual(res.returncode,0,res.stdout+res.stderr)
            data=json.loads((root/'report.json').read_text());self.assertEqual(data['status'],'VERIFIED')
            self.assertEqual(len(data['measurements']),9)
            self.assertEqual(data['measurements'][0]['order'],['baseline','candidate'])
            self.assertEqual(data['measurements'][1]['order'],['candidate','baseline'])
    def test_08_output_mismatch_prevents_performance_pass(self):
        with tempfile.TemporaryDirectory() as td:
            root=Path(td);self.mkbenchmark(root,mismatch=True)
            res=cmd(PERF,'run','--root',td,'--contract',str(root/'spec.json'),'--output',str(root/'report.json'))
            self.assertEqual(res.returncode,1)
            self.assertEqual(json.loads((root/'report.json').read_text())['status'],'DEFECT')
    def test_09_fingerprint_mutation_rejected_before_execution(self):
        with tempfile.TemporaryDirectory() as td:
            root=Path(td);self.mkbenchmark(root,tamper=True)
            res=cmd(PERF,'run','--root',td,'--contract',str(root/'spec.json'),'--output',str(root/'report.json'))
            self.assertEqual(res.returncode,2);self.assertIn('fingerprint mismatch',res.stderr)
            self.assertFalse((root/'report.json').exists())
    def test_10_static_scanner_cannot_certify_performance(self):
        with tempfile.TemporaryDirectory() as td:
            root=Path(td);(root/'s.py').write_text('def f(db):\n for x in range(3):\n  for y in range(2):\n   db.execute("SELECT 1")\n')
            (root/'app.js').write_text('for(const x of items){ call(x) }')
            res=cmd(PERF,'scan','--root',td,'--output',str(root/'hints.json'))
            self.assertEqual(res.returncode,0)
            obj=json.loads((root/'hints.json').read_text())
            self.assertEqual(obj['status'],'HINTS_ONLY');self.assertGreaterEqual(len(obj['findings']),2)
            self.assertTrue(any('app.js' in x for x in obj['not_analyzed']))
    def test_11_equal_stdout_false_is_not_certification(self):
        with tempfile.TemporaryDirectory() as td:
            root=Path(td);self.mkbenchmark(root)
            sp=root/'spec.json';d=json.loads(sp.read_text());d['equal_stdout']=False;sp.write_text(json.dumps(d))
            res=cmd(PERF,'run','--root',td,'--contract',str(sp),'--output',str(root/'r.json'))
            self.assertEqual(res.returncode,1)
            self.assertEqual(json.loads((root/'r.json').read_text())['status'],'UNVERIFIED')

class ConvergenceProtocolTests(unittest.TestCase):
    def make(self,root:Path,criteria:list[dict]):
        p=root/'contract.json';p.write_text(json.dumps({'version':'1.0','criteria':criteria}));return p
    @staticmethod
    def criterion(id='functional',good=True,owner='engineer',gate='functional',mandatory=True):
        d={'id':id,'description':'measured acceptance '+id,'gate':gate,'mandatory':mandatory,'owner':owner}
        if owner!='user':d['command']=[PY,'-c',f'raise SystemExit({0 if good else 1})']
        return d
    def action(self,root:Path,which:str,*args):
        return cmd(CONVERGE,which,'--root',str(root),'--contract',str(root/'contract.json'),'--ledger',str(root/'ledger.json'),*args)
    def test_12_incomplete_is_nonzero(self):
        with tempfile.TemporaryDirectory() as td:
            root=Path(td);self.make(root,[self.criterion()])
            self.assertEqual(self.action(root,'init').returncode,0)
            r=self.action(root,'evaluate');self.assertEqual(r.returncode,1)
            self.assertEqual(json.loads(r.stdout)['status'],'INCOMPLETE')
    def test_13_verified_gate_releases(self):
        with tempfile.TemporaryDirectory() as td:
            root=Path(td);self.make(root,[self.criterion()]);self.action(root,'init')
            r=self.action(root,'run','--id','functional');self.assertEqual(r.returncode,0,r.stdout+r.stderr)
            self.assertEqual(json.loads(r.stdout)['status'],'CERTIFIED')
            self.assertEqual(self.action(root,'verify').returncode,0)
    def test_14_demonstrated_failure_does_not_release(self):
        with tempfile.TemporaryDirectory() as td:
            root=Path(td);self.make(root,[self.criterion(good=False)]);self.action(root,'init')
            r=self.action(root,'run','--id','functional');self.assertEqual(r.returncode,1)
            self.assertEqual(json.loads(r.stdout)['next_action'],'MITIGATE_AND_RETEST')
    def test_15_failure_can_be_mitigated_and_rerun_without_reset(self):
        with tempfile.TemporaryDirectory() as td:
            root=Path(td)
            f=root/'flag';criteria=[self.criterion()]
            criteria[0]['command']=[PY,'-c','from pathlib import Path;raise SystemExit(0 if Path("flag").exists() else 1)']
            self.make(root,criteria);self.action(root,'init')
            self.assertEqual(self.action(root,'run','--id','functional').returncode,1)
            f.write_text('approved after patch')
            self.assertEqual(self.action(root,'run','--id','functional').returncode,0)
            led=json.loads((root/'ledger.json').read_text())
            self.assertEqual(len(led['events']),2)
    def test_16_requirements_cannot_silently_change(self):
        with tempfile.TemporaryDirectory() as td:
            root=Path(td);p=self.make(root,[self.criterion()]);self.action(root,'init')
            doc=json.loads(p.read_text());doc['criteria'][0]['description']='altered without authorization';p.write_text(json.dumps(doc))
            r=self.action(root,'evaluate');self.assertEqual(r.returncode,2)
            self.assertIn('contract changed',r.stderr)
    def test_17_tampered_execution_evidence_detected(self):
        with tempfile.TemporaryDirectory() as td:
            root=Path(td);self.make(root,[self.criterion()]);self.action(root,'init')
            self.action(root,'run','--id','functional')
            f=next((root/'evidence').glob('*.json'));f.write_text('compromised')
            r=self.action(root,'evaluate');self.assertEqual(r.returncode,2)
            self.assertIn('evidence file missing/changed',r.stderr)
    def test_18_tampered_event_hash_detected(self):
        with tempfile.TemporaryDirectory() as td:
            root=Path(td);self.make(root,[self.criterion()]);self.action(root,'init')
            self.action(root,'run','--id','functional')
            f=root/'ledger.json';data=json.loads(f.read_text());data['events'][0]['status']='DEFECT';f.write_text(json.dumps(data))
            self.assertEqual(self.action(root,'evaluate').returncode,2)
    def test_19_user_authority_cannot_be_automatically_verified(self):
        with tempfile.TemporaryDirectory() as td:
            root=Path(td)
            c=self.criterion(id='authority',owner='user');self.make(root,[c]);self.action(root,'init')
            ev=root/'decision.txt';ev.write_text('The authority decision has not been granted; explicit user input required.')
            r=self.action(root,'block','--id','authority','--owner','user','--reason','Competing semantics require owner selection','--evidence',str(ev))
            self.assertEqual(r.returncode,1,r.stdout+r.stderr)
            self.assertEqual(json.loads(r.stdout)['status'],'AUTHORITY_CHECKPOINT')
    def test_20_user_auto_command_is_rejected(self):
        with tempfile.TemporaryDirectory() as td:
            root=Path(td);c=self.criterion(id='authority',owner='user');c['command']=[PY,'-c','pass'];self.make(root,[c])
            self.assertEqual(self.action(root,'init').returncode,2)
    def test_21_external_block_not_certified(self):
        with tempfile.TemporaryDirectory() as td:
            root=Path(td);self.make(root,[self.criterion(id='storage',owner='external',gate='persistence')]);self.action(root,'init')
            ev=root/'err.txt';ev.write_text('ERR_BLOCKED_BY_ADMINISTRATOR at HTTP navigation')
            r=self.action(root,'block','--id','storage','--owner','external','--reason','Managed browser blocks origin navigation','--evidence',str(ev))
            self.assertEqual(r.returncode,1)
            self.assertEqual(json.loads(r.stdout)['status'],'EXTERNAL_BLOCKED')
    def test_22_optional_pending_does_not_block_mandatory_release(self):
        with tempfile.TemporaryDirectory() as td:
            root=Path(td);self.make(root,[self.criterion(),self.criterion('extra',good=False,mandatory=False)])
            self.action(root,'init');r=self.action(root,'run','--id','functional')
            self.assertEqual(r.returncode,0)
            self.assertEqual(json.loads(r.stdout)['optional_outstanding'],['extra'])
    def test_23_duplicate_criterion_rejected(self):
        with tempfile.TemporaryDirectory() as td:
            root=Path(td);self.make(root,[self.criterion(),self.criterion()])
            self.assertEqual(self.action(root,'init').returncode,2)
    def test_24_missing_engineer_command_rejected(self):
        with tempfile.TemporaryDirectory() as td:
            root=Path(td);c=self.criterion();del c['command'];self.make(root,[c])
            self.assertEqual(self.action(root,'init').returncode,2)
    def test_25_ledger_reset_disallowed(self):
        with tempfile.TemporaryDirectory() as td:
            root=Path(td);self.make(root,[self.criterion()]);self.action(root,'init')
            self.assertEqual(self.action(root,'init').returncode,2)
    def test_26_wrong_block_owner_rejected(self):
        with tempfile.TemporaryDirectory() as td:
            root=Path(td);self.make(root,[self.criterion(id='storage',owner='external')]);self.action(root,'init')
            ev=root/'evidence.txt';ev.write_text('blocked')
            r=self.action(root,'block','--id','storage','--owner','user','--evidence',str(ev),'--reason','Cannot access browser over local origin')
            self.assertEqual(r.returncode,2)

if __name__=='__main__':unittest.main(verbosity=2)
