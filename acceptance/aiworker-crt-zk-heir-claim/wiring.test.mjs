// Acceptance for aiworker/06-crt-zk-heir-claim.md (files and wiring). Run from the repository root.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawnSync } from 'node:child_process';

const ROOT = process.cwd();
const read = (...p) => fs.readFileSync(path.join(ROOT, ...p), 'utf8');
const exists = (...p) => fs.existsSync(path.join(ROOT, ...p));
const PIN = '8b77d1ebacf0a23ae639e3d0acf18b2f781dea72';

test('client: zk.ts with the SPEC 7.4 constants, exported, runtime deps unchanged', () => {
  const zk = read('client', 'src', 'core', 'zk.ts');
  assert.match(zk, /CRT\/v1\/zk-payload/);
  for (const f of ['zkPayloadSecret', 'zkPayloadField', 'leBytesToField', 'fieldToLeBytes', 'ZK_PAYLOAD_SALT', 'ZK_SECRET_BYTES']) assert.match(zk, new RegExp(`export[^\\n]*\\b${f}\\b`), f);
  assert.match(zk, /hkdf/i);
  assert.match(read('client', 'src', 'index.ts'), /core\/zk/);
  const deps = Object.keys(JSON.parse(read('client', 'package.json')).dependencies || {}).sort();
  assert.deepEqual(deps, ['@ckb-ccc/core', '@noble/hashes', '@noble/secp256k1']);
  assert.ok(exists('client', 'test', 'zk.test.ts'));
  assert.match(read('client', 'test', 'zk.test.ts'), /spec\/vectors\/zk-payload\.json|zk-payload\.json/);
});

test('client: CLI has zk-payload reading K from a file only', () => {
  const cli = read('client', 'bin', 'crt.ts');
  assert.match(cli, /zk-payload/);
  assert.match(cli, /secret-file/);
  assert.match(read('client', 'README.md'), /zk-payload/);
});

test('integration package: layout, pinned dependencies, no zk deps leak into client', () => {
  const pkg = JSON.parse(read('integrations', 'zk-lock', 'package.json'));
  assert.equal(pkg.type, 'module');
  assert.equal(pkg.private, true);
  const deps = { ...(pkg.dependencies || {}), ...(pkg.devDependencies || {}) };
  assert.equal(deps['poseidon-lite'], '0.3.0');
  assert.equal(deps['snarkjs'], '0.7.5');
  assert.match(deps['@zk-lock/sdk'] || '', /^file:.*\.refs\/zk-lock\/sdk\/ts$/);
  assert.match(deps['@crt/client'] || '', /^file:.*client$/);
  assert.ok(pkg.scripts && pkg.scripts.test);
  assert.ok(exists('integrations', 'zk-lock', 'package-lock.json'));
  for (const m of ['commit', 'artifacts', 'claim', 'index']) assert.ok(exists('integrations', 'zk-lock', 'src', `${m}.mjs`), `src/${m}.mjs`);
  assert.ok(exists('integrations', 'zk-lock', 'README.md'));
  const claim = read('integrations', 'zk-lock', 'src', 'claim.mjs');
  for (const f of ['lockParams', 'buildClaimTx', 'proveClaim', 'finalizeClaimTx', 'boundContextScalar', 'verify']) assert.match(claim, new RegExp(`\\b${f}\\b`), f);
  const commit = read('integrations', 'zk-lock', 'src', 'commit.mjs');
  for (const f of ['poseidonCommit', 'heirKeygen', 'payloadFromK']) assert.match(commit, new RegExp(`export[^\\n]*\\b${f}\\b`), f);
});

test('setup.sh: pinned commit, circom 2.2.1, vk hash check, idempotent, help', () => {
  const s = read('integrations', 'zk-lock', 'setup.sh');
  assert.match(s, /set -euo pipefail/);
  assert.ok(s.includes(PIN), 'pinned zk-Lock commit');
  assert.match(s, /pull\/26\/head/);
  assert.match(s, /v?2\.2\.1/);
  assert.match(s, /expected_vk_hash\.txt/);
  assert.doesNotMatch(s, /\bsudo\b/);
  assert.equal(spawnSync('bash', ['-n', 'integrations/zk-lock/setup.sh']).status, 0);
  const h = spawnSync('bash', ['integrations/zk-lock/setup.sh', '--help'], { encoding: 'utf8' });
  assert.equal(h.status, 0);
  assert.match(h.stdout + h.stderr, /usage/i);
});

test('drill script: syntax, help, drill-only guard, commands, no K or heir secret in the vector', () => {
  const p = 'scripts/drill-heir-claim.mjs';
  assert.equal(spawnSync('node', ['--check', p]).status, 0);
  const h = spawnSync('node', [p, '--help'], { encoding: 'utf8' });
  assert.equal(h.status, 0, h.stderr);
  const help = h.stdout + h.stderr;
  for (const c of ['heir-init', 'setup', 'status', 'claim', 'vector', 'cancel-check', '--dry-run', '--key-file', '--heir', '--to']) assert.ok(help.includes(c), c);
  const src = read(p);
  assert.match(src, /testnet-drill/);
  assert.match(src, /drill/);
  assert.match(src, /K matches/);
  assert.match(src, /pudge\.explorer\.nervos\.org/);
  assert.match(src, /0o?600|chmod/);
});

test('drill script: heir-init writes a private file and prints only the commitment', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'crt-zk-'));
  const out = path.join(dir, 'heir.json');
  const r = spawnSync('node', ['scripts/drill-heir-claim.mjs', 'heir-init', '--out', out, '--state', dir], { encoding: 'utf8' });
  if (r.status !== 0) assert.fail(`heir-init failed: ${r.stderr}`);
  const j = JSON.parse(fs.readFileSync(out, 'utf8'));
  assert.ok(j.secret && j.field && j.commitment);
  assert.equal(fs.statSync(out).mode & 0o077, 0, 'heir file must be 0600');
  const printed = r.stdout + r.stderr;
  assert.ok(printed.includes(String(j.commitment)));
  assert.ok(!printed.includes(String(j.field)) && !printed.includes(String(j.secret).replace(/^0x/, '')), 'secret printed');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('documents: walkthrough with drill details, manual steps section C, changelog, readme', () => {
  const d = read('docs', 'zk-heir-claim.md');
  const drill = JSON.parse(read('deployments', 'testnet-drill.json'));
  assert.ok(d.includes(drill.node_lock.code_hash), 'node lock code hash of the drill deployment');
  assert.ok(d.includes(drill.node_lock.out_point.tx_hash), 'node lock out point');
  assert.match(d, /600/);
  assert.match(d, /7\.4/);
  assert.match(d, /O-12/);
  assert.match(d, /crt zk-payload|zk-payload/);
  for (const c of ['heir-init', 'setup', 'claim', 'vector']) assert.ok(d.includes(c), c);
  const m = read('docs', 'manual-steps.md');
  assert.match(m, /## A\./);
  assert.match(m, /## B\./);
  assert.match(m, /## C\.[^\n]*zk/i);
  assert.match(m, /drill-heir-claim\.mjs setup/);
  assert.match(m, /drill-heir-claim\.mjs claim/);
  assert.match(m, /setup\.sh/);
  assert.match(m, /CKB/);
  assert.match(read('CHANGELOG.md'), /zk/i);
  assert.match(read('README.md'), /docs\/zk-heir-claim\.md/);
});

test('housekeeping: gitignore, decisions, nothing outside scope changed in protected files', () => {
  const gi = read('.gitignore');
  for (const p of ['build/', 'node_modules/', '.refs/', '.devnet/', 'dist/']) assert.ok(gi.includes(p), p);
  const dec = read('DECISIONS.md');
  assert.match(dec, /Spec 06 \(crt-zk-heir-claim\), Phase 1/);
  assert.match(dec, /Spec 06 \(crt-zk-heir-claim\), Phase 2/);
  assert.match(dec, /Spec 06 \(crt-zk-heir-claim\), Phase 3/);
  assert.match(dec, /poseidon-lite/);
  assert.match(read('SPEC.md'), /### 7\.4 zk-Lock claim secret/);
  const v = JSON.parse(read('spec', 'vectors', 'zk-payload.json'));
  assert.equal(v.payload.length, 3);
});
