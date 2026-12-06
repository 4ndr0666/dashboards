import os,sys,json,subprocess,tempfile
from pathlib import Path
skill=Path(__file__).resolve().parents[1]
s=skill/'scripts'
def run(*c,cwd=None):
 p=subprocess.run(c,text=True,stdout=subprocess.PIPE,stderr=subprocess.PIPE,cwd=cwd,timeout=60)
 return p
with tempfile.TemporaryDirectory() as td:
 repo=Path(td)/'repo';repo.mkdir()
 for a in [('git','init','-q'),('git','config','user.email','test@example.invalid'),('git','config','user.name','Test')]:assert run(*a,cwd=repo).returncode==0
 (repo/'.gitignore').write_text('contract.json\n.4ndr0/\n')
 (repo/'app.py').write_text('def calc(x):\n return x+1\n')
 assert run('git','add','.',cwd=repo).returncode==0
 assert run('git','commit','-qm','base',cwd=repo).returncode==0
 base=run('git','rev-parse','HEAD',cwd=repo).stdout.strip()
 (repo/'app.py').write_text('def calc(x):\n return x+1 if x>0 else x+1\n')
 assert run('git','commit','-qam','candidate',cwd=repo).returncode==0
 cand=run('git','rev-parse','HEAD',cwd=repo).stdout.strip()
 hm=run(sys.executable,str(s/'4ndr0_hash.py'),'--root',str(repo),'--baseline-rev',base,'--candidate-rev',cand,'--baseline-manifest-out',str(Path(td)/'b.json'),'--candidate-manifest-out',str(Path(td)/'c.json'),'--comparison-out',str(Path(td)/'cmp.json'))
 print('hash',hm.returncode,hm.stderr[:200])
 comp=json.loads((Path(td)/'cmp.json').read_text())
 (Path(td)/'alignment.json').write_text(json.dumps({'declarations':[],'observations':[],'scope_files':['app.py'],'zero_dependency_rationale':'Single pure calculation without external providers, consumers or calls'}))
 evidence={'protocol_version':'8.2.0','tier':'T0','delivery_mode':'CERTIFIED_RELEASE',
 'baseline_commit':base,'candidate_commit':cand,'units':{'baseline_manifest':str(Path(td)/'b.json'),'candidate_manifest':str(Path(td)/'c.json'),'comparison_artifact':str(Path(td)/'cmp.json')},'comparison':comp['comparison'],
 'semantic_reviews':[{'unit_id':'app.py::calc','classification':'CHANGED','verdict':'PRESERVED_SUPERSET','rationale':'pure function retains result','evidence':'app.py:def calc'}],
 'alignment':{'alignment_file':str(Path(td)/'alignment.json')},
 'acceptance_criteria':[{'id':'AC1','target':'calc','description':'functional anchor','check_type':'symbol_present','path':'app.py','symbols':['def calc(x)']}],
 'integration_closure':[{'surface':'entry_points','status':'CLOSED','evidence':'app.py:def calc'},{'surface':'tests','status':'CLOSED','evidence':'app.py:return x+1'}],
 'manifest_targets':[{'target':'calc','status':'VERIFIED','evidence':'app.py:def calc'}]}
 ev=Path(td)/'evidence.json';ev.write_text(json.dumps(evidence))
 arg=[sys.executable,str(s/'4ndr0_validate.py'),'--root',str(repo),'--evidence',str(ev),'--output',str(Path(td)/'validation.json')]
 p=run(*arg)
 assert p.returncode==1, p.stdout+p.stderr
 assert 'v8.2 requires --convergence-contract' in Path(td,'validation.json').read_text()
 (repo/'contract.json').write_text(json.dumps({'version':'1.0','criteria':[{'id':'calc_gate','description':'function regression','mandatory':True,'gate':'functional','owner':'engineer','command':[sys.executable,'-B','-c','import app;assert app.calc(2)==3']}]}))
 contract=repo/'contract.json';ledger=repo/'.4ndr0/ledger.json'
 ci=run(sys.executable,str(s/'4ndr0_converge.py'),'init','--root',str(repo),'--contract',str(contract),'--ledger',str(ledger))
 assert ci.returncode==0, ci.stdout+ci.stderr
 cr=run(sys.executable,str(s/'4ndr0_converge.py'),'run','--root',str(repo),'--contract',str(contract),'--ledger',str(ledger),'--all')
 assert cr.returncode==0, cr.stdout+cr.stderr
 p=run(*arg,'--convergence-contract',str(contract),'--convergence-ledger',str(ledger))
 assert p.returncode==0, p.stdout+p.stderr+Path(td,'validation.json').read_text()
 report=json.loads(Path(td,'validation.json').read_text())
 assert report['task_complete'] and report['status']=='CERTIFIED' and report['defect_count']==0
 print('v8.2 integrated strict mandatory gate: missing ledger rejected; real executed ledger accepted')
