"""End-to-end GUP 8.2 integration: actual Git manifests + authenticated acceptance controller."""
import subprocess,sys,unittest
from pathlib import Path
class ValidatorIntegration(unittest.TestCase):
 def test_new_version_rejects_missing_ledger_and_certifies_real_execution(self):
  probe=Path(__file__).with_name('validator_v82_probe.py')
  p=subprocess.run([sys.executable,str(probe)],capture_output=True,text=True,timeout=90)
  self.assertEqual(p.returncode,0,p.stdout+p.stderr)
  self.assertIn('missing ledger rejected',p.stdout)
if __name__=='__main__':unittest.main()
