// zk-Lock heir claim drill on the CRT testnet DRILL deployment (SPEC 6.3, 7.4; docs/zk-heir-claim.md).
// Plain Node 22 from the repository root; needs `bash integrations/zk-lock/setup.sh` first (except --help).
//
// Usage: node scripts/drill-heir-claim.mjs <command> [options]
// Commands:
//   heir-init [--out FILE]      new heir secret; writes { secret, field, commitment } (0600), prints only the commitment
//   setup --key-file F --heir-commitment C [--runner R | --identity FILE] [--term-minutes 30] [--heartbeat 50]
//         [--amount-ckb 200] [--vk-cell TX:IDX] [--dry-run]
//                               create + verify + arm a switch (n = 1, t = 1), deploy the vk cell, lock the bound cell
//   status                      the switch, its Node Cell states, seconds to deadline + grace, is the bound cell live
//   claim --heir FILE --to ADDRESS [--dry-run]
//                               after the release: recover K from the chain, build + prove + send the claim
//   vector                      JSON test vector for the zk-Lock fixture (no K, no heir secret)
//   cancel-check --key-file F [--runner R | --identity FILE] [--dry-run]
//                               create + arm + cancel, wait past deadline + grace, assert no release appears
// Global options:
//   --state DIR                 state directory (default .devnet/drill-heir-claim/, git-ignored, files 0600)
//   --rpc URL                   testnet node with the indexer (default http://127.0.0.1:8112, as testnet-smoke.mjs)
//   --help                      this text
// Only deployments/testnet-drill.json is used; anything that is not "drill": true on network_id 1 is refused.
import { readFileSync, writeFileSync, mkdirSync, existsSync, chmodSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const HELP = readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\n').filter((l) => l.startsWith('//')).map((l) => l.slice(3)).join('\n');
const argv = process.argv.slice(2);
if (argv.length === 0 || argv.includes('--help') || argv.includes('-h')) { console.log(HELP); process.exit(0); }

const COMMANDS = ['heir-init', 'setup', 'status', 'claim', 'vector', 'cancel-check'];
const cmd = argv[0];
const opt = { rpc: 'http://127.0.0.1:8112', state: resolve(ROOT, '.devnet/drill-heir-claim'), out: '', key: '', identity: '', runner: '', heirCommitment: '',
  termMinutes: 30, heartbeat: 50, amountCkb: 200, vkCell: '', dryRun: false, heir: '', to: '' };
const flags = { '--rpc': 'rpc', '--out': 'out', '--key-file': 'key', '--identity': 'identity', '--runner': 'runner', '--heir-commitment': 'heirCommitment',
  '--vk-cell': 'vkCell', '--heir': 'heir', '--to': 'to' };
for (let i = 1; i < argv.length; i++) {
  const a = argv[i];
  if (a === '--state') opt.state = resolve(argv[++i]);
  else if (a === '--term-minutes') opt.termMinutes = Number(argv[++i]);
  else if (a === '--heartbeat') opt.heartbeat = Number(argv[++i]);
  else if (a === '--amount-ckb') opt.amountCkb = Number(argv[++i]);
  else if (a === '--dry-run') opt.dryRun = true;
  else if (flags[a]) opt[flags[a]] = argv[++i];
  else die(`unknown option ${a}`, 2);
}
function die(m, code = 1) { console.error(m); process.exit(code); }
if (!COMMANDS.includes(cmd)) die(`unknown command ${cmd}; try --help`, 2);
const need = (v, name) => { if (!v) die(`${name} is required for ${cmd}`, 2); };

// zk-lock-bound on the Pudge testnet: zk-Lock README (pinned commit 8b77d1eb), section "Pudge testnet / Transaction-binding".
const BOUND_CONTRACT = {
  outPoint: { txHash: '0x5f21b4d1e6b8a7fa3d0e739fbc7b6d42e660d7e1ef02a857c6ab249f5b004011', index: 0 },
  codeHash: '0xfbb4acb5c3f8fc8b24216dc8dc8d6bb8f8d3ea9aab4b29a210571959a1f9028e', // type hash
};
const EXPLORER = 'https://pudge.explorer.nervos.org/transaction/';
const hex = (u8) => '0x' + Buffer.from(u8).toString('hex');
const unhex = (s) => new Uint8Array(Buffer.from(s.replace(/^0x/, ''), 'hex'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (m) => console.log(`${new Date().toISOString().slice(11, 19)} ${m}`);
const writePrivate = (file, text) => { mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, text, { mode: 0o600 }); chmodSync(file, 0o600); };
const readJson = (f) => JSON.parse(readFileSync(f, 'utf8'));

// ---- heir-init: no chain, no client needed -------------------------------------------------------------------------
const zkMod = () => import(resolve(ROOT, 'integrations/zk-lock/src/index.mjs'));
if (cmd === 'heir-init') {
  const zk = await zkMod();
  const h = zk.heirKeygen();
  const out = opt.out ? resolve(opt.out) : resolve(opt.state, 'heir.json');
  if (existsSync(out)) die(`${out} exists; refusing to overwrite a heir secret`);
  writePrivate(out, JSON.stringify({ secret: hex(h.secret), field: h.field.toString(), commitment: h.commitment.toString() }, null, 2));
  console.log(`heir commitment: ${h.commitment}`);
  console.log(`heir secret written to ${out} (mode 0600); keep it private`);
  process.exit(0);
}

// ---- everything else: drill deployment only ------------------------------------------------------------------------
const crt = await import(resolve(ROOT, 'client/dist/src/index.js'));
const zk = await zkMod();
const zkReq = createRequire(resolve(ROOT, 'integrations/zk-lock/package.json'));
const ccc = zkReq('@ckb-ccc/core').ccc ?? zkReq('@ckb-ccc/core');
const sdk = await import(zkReq.resolve('@zk-lock/sdk'));
const deployRaw = readJson(resolve(ROOT, 'deployments/testnet-drill.json'));
if (deployRaw.drill !== true || deployRaw.network_id !== 1) die('refusing: deployments/testnet-drill.json must be "drill": true on network_id 1 (testnet)');
const deployment = crt.parseDeployment(deployRaw);
const GRACE = deployRaw.grace_seconds;
const client = new ccc.ClientPublicTestnet({ url: opt.rpc });
const swCtx = { rpc: new crt.RpcClient(opt.rpc), deployment };
const readKey = () => new ccc.SignerCkbPrivateKey(client, readFileSync(opt.key, 'utf8').trim());

async function rpc(method, params) {
  const r = await fetch(opt.rpc, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: 1, jsonrpc: '2.0', method, params }) });
  const j = await r.json();
  if (j.error) throw new Error(`${method}: ${j.error.message}`);
  return j.result;
}
async function medianSeconds() {
  const tip = Number(BigInt(await rpc('get_tip_block_number', [])));
  const ts = [];
  for (let n = tip; n > tip - 37 && n >= 0; n--) ts.push(Number(BigInt((await rpc('get_header_by_number', ['0x' + n.toString(16)])).timestamp)));
  ts.sort((a, b) => a - b);
  return Math.floor(ts[ts.length >> 1] / 1000);
}
async function waitFor(what, fn, { timeoutS = 1200, everyS = 10 } = {}) {
  const t0 = Date.now();
  for (;;) {
    const v = await fn();
    if (v) return v;
    if ((Date.now() - t0) / 1000 > timeoutS) throw new Error(`timeout waiting for ${what}`);
    await sleep(everyS * 1000);
  }
}
async function send(signer, tx, what) {
  const h = await signer.sendTransaction(tx);
  log(`${what}: ${h}`);
  await signer.client.waitTransaction(h, 1, 120_000).catch(() => {});
  return h;
}
function pickRunner() {
  if (opt.identity) { const id = readJson(opt.identity); return { R: id.runner_lock_hash, servicePubkey: id.service_pubkey }; }
  const list = readJson(resolve(ROOT, 'deployments/testnet-drill-runners.json'));
  const R = opt.runner || list[0].runner_lock_hash;
  const entry = list.find((e) => e.runner_lock_hash === R);
  const svc = entry?.service_pubkey; // the runners file lists no service pubkey today: then --identity is required
  if (!svc) die(`the service pubkey of runner ${R} is not in deployments/testnet-drill-runners.json: pass --identity FILE (output of \`csr identity --json\` of the runner)`, 2);
  return { R, servicePubkey: svc };
}
const stateFile = (dir = opt.state) => resolve(dir, 'state.json');
const loadState = (dir) => { if (!existsSync(stateFile(dir))) die(`no ${stateFile(dir)}: run setup first`); return readJson(stateFile(dir)); };
const saveState = (s, dir = opt.state) => writePrivate(stateFile(dir), JSON.stringify(s, null, 2));
const tree = { kind: 'threshold', t: 1, n: 1, leaves: [{ node: 0 }] };

/** create + commit + verify + arm. Returns the switch data; writes descriptor, envelopes, kit and K (comparison only). */
async function createAndArm(signer, dir, runner, { termS }) {
  const params = { ...crt.defaultSwitchParams(), heartbeatBlocks: opt.heartbeat };
  const tipS = Math.ceil(Number(BigInt((await rpc('get_tip_header', [])).timestamp)) / 1000);
  const deadline = Math.max(tipS, await medianSeconds()) + termS + 600; // 10 minutes of margin over the minimum term
  const built = await crt.buildCreate({ signer, deployment, deadline, runners: [runner], params, validation: { t: 1 } });
  log(`create: T=${built.T}, deadline ${new Date(deadline * 1000).toISOString()}`);
  const txs = { create: await send(signer, built.tx, 'create tx') };
  const base = { T: built.T, I: built.I, deadline, release_time: deadline + GRACE, runner, heartbeat: opt.heartbeat, tx: txs };
  saveState(base, dir);
  log('waiting for the runner to commit its key (a few minutes)...');
  await waitFor('the commit', async () => (await crt.readSwitch(built.T, swCtx)).state === 'committed', { timeoutS: 1800 });
  const plan = { type_id: built.T, nodes: [{ runner_lock_hash: runner.R, service_pubkey: runner.servicePubkey, label: 'drill runner' }] };
  await crt.verifyNodes(built.T, plan, swCtx); // hard-fail path: throws VerificationError
  log('verified (SPEC 8.3 rules 1-5)');
  const K = crypto.getRandomValues(new Uint8Array(32));
  const descriptor = await crt.buildVerifiedDescriptor({ K, access_tree: tree, nodes: plan.nodes, created_at: Math.floor(Date.now() / 1000) }, built.T, swCtx);
  const ctx = { signer, deployment };
  await waitFor('the Node Cell in state 1', async () => (await crt.liveNodeCells(built.T, ctx)).every((n) => n.data.state === 1), { timeoutS: 300 });
  txs.arm = await send(signer, await crt.buildArm(built.T, crt.descriptorHash(descriptor), { ...ctx, params: { heartbeatBlocks: opt.heartbeat } }), 'arm tx');
  await waitFor('armed', async () => (await crt.readSwitch(built.T, swCtx)).state === 'armed', { timeoutS: 600 });
  const envelopes = await crt.wrapKeyAnchored(K, descriptor, swCtx);
  writePrivate(resolve(dir, 'kit.html'), crt.generateKit({ descriptor, envelopes, kitVersion: crt.KIT_VERSION, deadline }));
  writePrivate(resolve(dir, 'descriptor.json'), JSON.stringify(descriptor, null, 2));
  writePrivate(resolve(dir, 'envelopes.json'), JSON.stringify(envelopes, null, 2));
  const s = { ...base, K: hex(K), armedAt: Date.now() };
  saveState(s, dir);
  return { s, K, descriptor, envelopes, built };
}

if (cmd === 'setup') {
  need(opt.key, '--key-file'); need(opt.heirCommitment, '--heir-commitment');
  if (opt.termMinutes < 30) die('--term-minutes must be at least 30 (client minimum on testnet)', 2);
  const runner = pickRunner();
  const dir = opt.state;
  const vkBytes = zk.loadVk();
  const amount = BigInt(Math.round(opt.amountCkb));
  const cost = { switch: 600, vkCell: Math.ceil((vkBytes.length + 61) * 1) + 1, boundCell: Number(amount) };
  log(`expected cost: switch about ${cost.switch} CKB (mostly refundable, as testnet-smoke.mjs), vk cell about ${cost.vkCell} CKB, bound cell ${cost.boundCell} CKB; fees below 0.01 CKB each`);
  if (existsSync(stateFile(dir)) && !opt.dryRun) die(`${stateFile(dir)} exists: this drill was set up already (use another --state)`);
  if (opt.dryRun) {
    log('dry run: nothing is sent. The switch id I and K do not exist before Create; the bound cell lock args are shown for a stand-in K.');
    const fake = zk.payloadFromK(crypto.getRandomValues(new Uint8Array(32)), crypto.getRandomValues(new Uint8Array(32)));
    const lp = zk.lockParams(vkBytes, BigInt(opt.heirCommitment), fake.commitment);
    console.log(JSON.stringify({ deployment: 'testnet-drill', runner, term_minutes: opt.termMinutes, heartbeat_blocks: opt.heartbeat, grace_seconds: GRACE,
      release_after_seconds: opt.termMinutes * 60 + 600 + GRACE, vk_cell: opt.vkCell || 'deploy new', bound_contract: BOUND_CONTRACT, lock_args_example: lp, amount_ckb: opt.amountCkb, cost }, null, 2));
    process.exit(0);
  }
  const signer = readKey();
  const { s, K } = await createAndArm(signer, dir, runner, { termS: opt.termMinutes * 60 });
  const pay = zk.payloadFromK(K, unhex(s.I));
  let vkCell;
  if (opt.vkCell) { const [h, i] = opt.vkCell.split(':'); vkCell = { txHash: h, index: Number(i ?? 0) }; }
  else { vkCell = await sdk.deployVk(signer, vkBytes); log(`vk cell: ${vkCell.txHash}:${vkCell.index}`); s.tx.vk = vkCell.txHash; }
  const lp = zk.lockParams(vkBytes, BigInt(opt.heirCommitment), pay.commitment);
  const bound = await sdk.lockBound(signer, { codeHash: BOUND_CONTRACT.codeHash, vkHash: lp.vkHash, piCommitment: lp.piCommitment, capacityCkb: amount });
  log(`bound cell: ${bound.txHash}:${bound.index}`);
  s.tx.bound = bound.txHash;
  saveState({ ...s, vk_cell: vkCell, bound_cell: bound, heir_commitment: opt.heirCommitment, payload_field: pay.field.toString(), payload_commitment: pay.commitment.toString(), amount_ckb: opt.amountCkb }, dir);
  log(`done. Wait until ${new Date(s.release_time * 1000).toISOString()} (deadline + ${GRACE} s) plus up to one heartbeat interval, then run claim.`);
} else if (cmd === 'status') {
  const s = loadState();
  const sw = await crt.readSwitch(s.T, swCtx);
  const left = s.release_time - Math.floor(Date.now() / 1000);
  let boundLive = null;
  if (s.bound_cell) { const c = await rpc('get_live_cell', [{ tx_hash: s.bound_cell.txHash, index: '0x' + s.bound_cell.index.toString(16) }, false]); boundLive = c.status === 'live'; }
  console.log(JSON.stringify({ T: s.T, state: sw.state, deadline: new Date(Number(sw.deadline) * 1000).toISOString(),
    nodeCells: sw.nodeCells.map((n) => ({ R: n.R.slice(0, 12), state: n.data.state })), seconds_to_release: left, bound_cell_live: boundLive }, null, 2));
} else if (cmd === 'claim') {
  need(opt.heir, '--heir'); need(opt.to, '--to');
  const s = loadState();
  const left = s.release_time - Math.floor(Date.now() / 1000);
  if (left > 0) { console.log(`not released yet, ${left} s left`); process.exit(3); }
  const descriptor = readJson(resolve(opt.state, 'descriptor.json'));
  const envelopes = readJson(resolve(opt.state, 'envelopes.json'));
  let K;
  try { K = await crt.recoverOnline(descriptor, envelopes, opt.rpc); } // from the chain, never from the stored K
  catch (e) { console.log(`not released yet on chain (needs a heartbeat of the runner): ${e.message}`); process.exit(3); }
  if (s.K) console.log(`K matches: ${Buffer.from(K).equals(Buffer.from(unhex(s.K))) ? 'yes' : 'no'}`);
  const heir = readJson(opt.heir);
  const heirField = BigInt(heir.field);
  const pay = zk.payloadFromK(K, unhex(s.I));
  const heirCommitment = zk.poseidonCommit(heirField);
  if (pay.commitment.toString() !== s.payload_commitment) die('payload commitment differs from the one locked in the bound cell: wrong K or I');
  if (heirCommitment.toString() !== String(s.heir_commitment)) die('heir secret does not match the heir commitment of the bound cell');
  const vkBytes = zk.loadVk();
  const cellInfo = await rpc('get_live_cell', [{ tx_hash: s.bound_cell.txHash, index: '0x' + s.bound_cell.index.toString(16) }, false]);
  if (cellInfo.status !== 'live') die('the bound cell is not live (already claimed?)');
  const { tx, plan } = await zk.buildClaimTx({ cell: { txHash: s.bound_cell.txHash, index: s.bound_cell.index }, contractDep: BOUND_CONTRACT.outPoint, vkDep: s.vk_cell,
    to: opt.to, inputCapacity: BigInt(cellInfo.cell.output.capacity), heirCommitment, payloadCommitment: pay.commitment });
  log(`claim tx built: output ${plan.outputCapacity} shannons, fee ${plan.feeShannons}`);
  const proved = await zk.proveClaim({ tx, heirField, payloadField: pay.field, heirCommitment, payloadCommitment: pay.commitment, vkBytes });
  const final = zk.finalizeClaimTx(tx, proved.proof, proved.publicInputs);
  if (opt.dryRun) { log(`dry run: proof verified locally, tx ${final.hash()} not sent`); }
  else {
    const h = await client.sendTransaction(final);
    await client.waitTransaction(h, 1, 120_000).catch(() => {});
    saveState({ ...s, claim_tx_hash: h });
    console.log(`claim tx: ${h}\n${EXPLORER}${h}`);
  }
  globalThis.curve_bn128?.terminate?.(); // snarkjs leaves worker threads alive
} else if (cmd === 'vector') {
  const s = loadState();
  const rel = await crt.collectReleases(s.T, opt.rpc, { nodeLockCodeHash: deployment.node_lock.code_hash });
  console.log(JSON.stringify({ network_id: deployment.network_id, T: s.T, I: s.I, released_by: [...rel.keys()],
    payload_field: s.payload_field ?? zk.payloadFromK(unhex(s.K), unhex(s.I)).field.toString(), payload_commitment: s.payload_commitment, heir_commitment: String(s.heir_commitment),
    bound_cell: s.bound_cell ? `${s.bound_cell.txHash}:${s.bound_cell.index}` : null, claim_tx_hash: s.claim_tx_hash ?? null }, null, 2));
} else if (cmd === 'cancel-check') {
  need(opt.key, '--key-file');
  const dir = resolve(opt.state, 'cancel-check');
  const runner = pickRunner();
  const cost = '600 CKB mostly refundable';
  log(`expected cost: switch about ${cost}`);
  if (opt.dryRun) { console.log(JSON.stringify({ scenario: 'cancel-check', runner, term_minutes: 30, heartbeat_blocks: opt.heartbeat, wait_seconds: 30 * 60 + 600 + GRACE }, null, 2)); process.exit(0); }
  const signer = readKey();
  const { s } = await createAndArm(signer, dir, runner, { termS: 30 * 60 });
  const ctx = { signer, deployment };
  await send(signer, await crt.buildCancel(s.T, { reclaimNodeCells: false }, ctx), 'cancel tx');
  saveState({ ...s, canceledAt: Date.now() }, dir);
  const until = (s.release_time + opt.heartbeat * 6 + 600) * 1000;
  log(`cancelled; waiting until ${new Date(until).toISOString()} (deadline + grace + a heartbeat margin)`);
  await waitFor('time past deadline + grace', async () => Date.now() >= until, { timeoutS: 86400, everyS: 30 });
  const rel = await crt.collectReleases(s.T, opt.rpc, { nodeLockCodeHash: deployment.node_lock.code_hash });
  let recovered = false;
  try { await crt.recoverOnline(readJson(resolve(dir, 'descriptor.json')), readJson(resolve(dir, 'envelopes.json')), opt.rpc); recovered = true; } catch { /* expected */ }
  const ok = rel.size === 0 && !recovered;
  console.log(ok ? 'PASS: cancelled switch never released; K is not recoverable' : 'FAIL: a release appeared or K was recovered after cancel');
  process.exit(ok ? 0 : 1);
}
process.exit(0);
