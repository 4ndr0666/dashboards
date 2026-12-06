#!/usr/bin/env node
/** Entrypoint for the @4ndr0neering paired performance gate. */
import { spawnSync } from 'node:child_process';
const args=['governance/4ndr0neering-v8.3.0/scripts/4ndr0_perf.py','run','--root','.','--contract','contracts/performance-workload.json','--output','reports/performance-evidence.json'];
const run=spawnSync('python3',args,{encoding:'utf8'});
if (run.stdout) process.stdout.write(run.stdout);
if (run.stderr) process.stderr.write(run.stderr);
if (run.error) throw run.error;
process.exitCode=run.status ?? 1;
