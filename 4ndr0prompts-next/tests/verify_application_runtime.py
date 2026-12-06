#!/usr/bin/env python3
"""Execute service-level runtime checks and a Chromium browser interaction smoke test."""
from __future__ import annotations
import json
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def run(label: str, command: list[str], timeout: int = 90) -> dict:
    result = subprocess.run(command, cwd=ROOT, capture_output=True, text=True, timeout=timeout)
    return {
        'label': label,
        'command': command,
        'exit_code': result.returncode,
        'stdout': result.stdout[-24000:],
        'stderr': result.stderr[-12000:],
    }


def main() -> int:
    checks = [
        run('node-service-runtime', ['node', '--test', 'tests/runtime.test.mjs']),
        run('chromium-interaction-runtime', [sys.executable, '-B', 'tests/browser_embedded_smoke.py']),
    ]
    output = {'status': 'PASS' if all(x['exit_code'] == 0 for x in checks) else 'FAIL', 'checks': checks}
    print(json.dumps(output, indent=2))
    return 0 if output['status'] == 'PASS' else 1


if __name__ == '__main__':
    raise SystemExit(main())
