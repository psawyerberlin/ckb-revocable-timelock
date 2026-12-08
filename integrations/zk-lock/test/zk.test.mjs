import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ccc, hashCkb } from '@ckb-ccc/core';
import { hashVk, verify } from '@zk-lock/sdk';
import { poseidonCommit, heirKeygen, payloadFromK, lockParams, loadVk, buildClaimTx, proveClaim, finalizeClaimTx, paths, FIXTURE_DIR } from '../src/index.mjs';
import { encodePublicInputs } from '@zk-lock/sdk';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const vectors = JSON.parse(fs.readFileSync(path.join(root, 'spec/vectors/zk-payload.json'), 'utf8'));
const input = JSON.parse(fs.readFileSync(paths.inputJson, 'utf8'));

test('zk_poseidon_fixture', () => {
  assert.equal(poseidonCommit(42n).toString(), input.heirCommitment);
  assert.equal(poseidonCommit(513n).toString(), input.payloadCommitment);
});

test('zk_payload_commitment_vectors', () => {
  for (const v of vectors.payload) {
    const p = payloadFromK(v.K, v.I);
    assert.equal(p.field.toString(), v.field, v.label);
    assert.equal(p.commitment.toString(), v.commitment, v.label);
  }
  for (const e of vectors.encoding) {
    assert.equal(poseidonCommit(BigInt(e.field)).toString(), e.commitment, e.label);
  }
});

test('zk_vk_hash_reproduces', () => {
  const want = fs.readFileSync(paths.expectedVkHash, 'utf8').trim();
  assert.equal(hashVk(loadVk()).toLowerCase(), want.toLowerCase());
});

test('zk_lock_args_match_fixture', () => {
  const vk = loadVk();
  const p = lockParams(vk, poseidonCommit(42n), poseidonCommit(513n));
  const fxVk = new Uint8Array(fs.readFileSync(path.join(FIXTURE_DIR, 'vk.bin')));
  const fxPi = new Uint8Array(fs.readFileSync(path.join(FIXTURE_DIR, 'public_inputs.bin')));
  assert.equal(p.vkHash, hashCkb(fxVk));
  assert.equal(p.piCommitment, hashCkb(fxPi.slice(36)));
});

// fixed secp256k1 (sighash-all) testnet address, hash160 = 0x42 * 20
const TO = new ccc.Address(ccc.Script.from({ codeHash: '0x9bd7e06f3ecf4be0f2fcd2188b23f1b9fcc88e5d4b65a8637b17723bbda3cce8', hashType: 'type', args: '0x' + '42'.repeat(20) }), 'ckt').toString();
const OUT = { txHash: '0x' + '11'.repeat(32), index: 0 };
const synth = (heirCommitment, payloadCommitment) => buildClaimTx({
  cell: OUT,
  contractDep: { txHash: '0x' + '22'.repeat(32), index: 0 },
  vkDep: { txHash: '0x' + '33'.repeat(32), index: 1 },
  to: TO,
  inputCapacity: 20000000000n,
  heirCommitment, payloadCommitment,
});

test('zk_offline_claim_proof', async () => {
  try { await offlineClaimProof(); } finally {
    // snarkjs keeps ffjavascript worker threads alive; release them so the process can exit
    await globalThis.curve_bn128?.terminate?.();
  }
});

async function offlineClaimProof() {
  const vk = loadVk();
  const heir = heirKeygen();
  const v = vectors.payload[0];
  const pay = payloadFromK(v.K, v.I);
  const { tx } = await synth(heir.commitment, pay.commitment);
  const args = { tx, heirField: heir.field, payloadField: pay.field, heirCommitment: heir.commitment, payloadCommitment: pay.commitment };
  const { proof, publicInputs } = await proveClaim(args);
  assert.ok(verify(vk, proof, publicInputs).ok);
  const final = finalizeClaimTx(tx, proof, publicInputs);
  assert.equal(final.hash(), tx.hash());
  assert.ok(final.witnesses[0].length > 2 + 2 * proof.length);

  // changed output capacity: the context moves, the same proof no longer verifies
  const { tx: other } = await buildClaimTx({
    cell: OUT, contractDep: { txHash: '0x' + '22'.repeat(32), index: 0 }, vkDep: { txHash: '0x' + '33'.repeat(32), index: 1 },
    to: TO,
    inputCapacity: 20000000001n, heirCommitment: heir.commitment, payloadCommitment: pay.commitment,
  });
  assert.notEqual(other.hash(), tx.hash());
  const { publicInputs: otherPi } = { publicInputs: encodePublicInputs([
    BigInt('0x' + [...Buffer.from(other.hash().slice(2, 64), 'hex')].reverse().map((b) => b.toString(16).padStart(2, '0')).join('')).toString(),
    heir.commitment.toString(), pay.commitment.toString()]) };
  assert.equal(verify(vk, proof, otherPi).ok, false);

  // wrong heir field
  await assert.rejects(proveClaim({ ...args, heirField: heir.field + 1n }));
}
