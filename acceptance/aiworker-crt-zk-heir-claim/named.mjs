// Acceptance for aiworker/06-crt-zk-heir-claim.md: runs the named tests (cwd = repository root).
// Usage: node acceptance/aiworker-crt-zk-heir-claim/named.mjs [client|zk]   (no argument: both groups)
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';

const GROUPS = {
  client: { cwd: 'client', install: ['ci', '--no-audit', '--no-fund'], names: ['zk_payload_vectors', 'zk_field_encoding'] },
  zk: {
    cwd: 'integrations/zk-lock', install: ['ci', '--no-audit', '--no-fund'], setup: 'integrations/zk-lock/setup.sh',
    names: ['zk_poseidon_fixture', 'zk_payload_commitment_vectors', 'zk_vk_hash_reproduces', 'zk_lock_args_match_fixture', 'zk_offline_claim_proof'],
  },
};
const want = process.argv[2] ? [process.argv[2]] : Object.keys(GROUPS);
let failed = 0;
for (const g of want) {
  const grp = GROUPS[g];
  if (!grp) { console.log(`unknown group ${g}`); process.exit(2); }
  if (!existsSync(`${grp.cwd}/package.json`)) { console.log(`FAIL ${g}: ${grp.cwd}/package.json missing`); failed += grp.names.length; continue; }
  if (grp.setup) {
    const s = spawnSync('bash', [grp.setup], { stdio: 'inherit' });
    if (s.status !== 0) { console.log(`FAIL ${g}: ${grp.setup} exited ${s.status}`); failed += grp.names.length; continue; }
  }
  const install = spawnSync('npm', grp.install, { cwd: grp.cwd, stdio: 'inherit' });
  if (install.status !== 0) { console.log(`FAIL ${g}: npm ${grp.install[0]} failed`); failed += grp.names.length; continue; }
  const r = spawnSync('npm', ['test', '--silent'], { cwd: grp.cwd, encoding: 'utf8', env: { ...process.env, CI: '1', FORCE_COLOR: '0', NO_COLOR: '1' } });
  const out = (r.stdout || '') + (r.stderr || '');
  if (r.status !== 0) { failed++; console.log(out.split('\n').slice(-40).join('\n')); }
  for (const n of grp.names) {
    const passed = new RegExp(`(ok \\d+ - |✓ |√ |PASS[^\\n]*)${n}\\b`).test(out)
      && !new RegExp(`(not ok \\d+ - |✗ |× |FAIL[^\\n]*)${n}\\b`).test(out)
      && !new RegExp(`ok \\d+ - ${n}\\b[^\\n]*# SKIP`).test(out);
    console.log(`${passed ? 'ok  ' : 'FAIL'} ${g}/${n}`);
    if (!passed) failed++;
  }
}
process.exit(failed ? 1 : 0);
