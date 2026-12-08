// Claim transaction and Groth16 proof for a zk-lock-bound cell (public inputs: context, heir, payload).
import { ccc } from '@ckb-ccc/core';
import * as snarkjs from 'snarkjs';
import {
  encodePublicInputs, encodeProof, hashVk, hashPi, boundContextScalar,
  planBoundUnlock, buildBoundUnlockTx, verify, PROOF_LEN, PI_PREFIX_LEN, FR_LEN,
} from '@zk-lock/sdk';
import { paths, requireArtifact, loadVk } from './artifacts.mjs';

const dec = (x) => BigInt(x).toString();
const leHexToBig = (hex) => {
  const b = ccc.bytesFrom(hex);
  let x = 0n;
  for (let i = b.length - 1; i >= 0; i--) x = (x << 8n) | BigInt(b[i]);
  return x;
};

/** Lock args of a zk-lock-bound cell: vkHash ‖ piCommitment (blake2b of public inputs 1..2, as tests_bound.rs). */
export function lockParams(vkBytes, heirCommitment, payloadCommitment) {
  const pi = encodePublicInputs(['0', dec(heirCommitment), dec(payloadCommitment)]);
  return { vkHash: hashVk(vkBytes), piCommitment: hashPi(pi, 1) };
}

async function toScript(to) {
  if (typeof to !== 'string') return ccc.Script.from(to);
  return (await ccc.Address.fromString(to, new ccc.ClientPublicTestnet())).script;
}

/**
 * One-input, one-output claim transaction. Returns { tx, plan }: tx carries a zero proof and the context in
 * public input 0 (tx_hash excludes witnesses, so finalizeClaimTx does not move the context).
 */
export async function buildClaimTx({ cell, contractDep, vkDep, to, inputCapacity, heirCommitment = 0n, payloadCommitment = 0n, outputData }) {
  if (inputCapacity === undefined) throw new Error('inputCapacity is required');
  const shape = { cell, contractDep, vkDep, recipient: await toScript(to), outputData };
  const zeroPi = encodePublicInputs(['0', dec(heirCommitment), dec(payloadCommitment)]);
  const plan = planBoundUnlock({ ...shape, inputCapacity: BigInt(inputCapacity), piBytes: zeroPi });
  const piBytes = encodePublicInputs([leHexToBig(plan.contextScalar).toString(), dec(heirCommitment), dec(payloadCommitment)]);
  const tx = buildBoundUnlockTx({ ...shape, plan, proofBytes: new Uint8Array(PROOF_LEN), piBytes });
  return { tx, plan };
}

/** Prove the claim for `tx`. Context = boundContextScalar(tx); the SDK verifier must accept before returning. */
export async function proveClaim({ tx, heirField, payloadField, heirCommitment, payloadCommitment, vkBytes }) {
  const context = leHexToBig(boundContextScalar(tx));
  const input = {
    context: context.toString(),
    heirCommitment: dec(heirCommitment),
    payloadCommitment: dec(payloadCommitment),
    heirSecret: dec(heirField),
    payloadSecret: dec(payloadField),
  };
  const { proof, publicSignals } = await snarkjs.groth16.fullProve(input, requireArtifact(paths.wasm), requireArtifact(paths.zkey));
  const expected = [input.context, input.heirCommitment, input.payloadCommitment];
  if (publicSignals.length !== 3 || publicSignals.some((s, i) => s !== expected[i])) {
    throw new Error(`unexpected public signals ${JSON.stringify(publicSignals)}`);
  }
  const publicInputs = encodePublicInputs(publicSignals);
  if (ccc.hexFrom(publicInputs.slice(PI_PREFIX_LEN, PI_PREFIX_LEN + FR_LEN)) !== boundContextScalar(tx)) {
    throw new Error('public input 0 is not the transaction context');
  }
  const vk = vkBytes ?? loadVk();
  const proofBytes = encodeProof(proof);
  const res = verify(vk, proofBytes, publicInputs);
  if (!res.ok) throw new Error(`proof rejected by the SDK verifier: ${res.error}`);
  return { proof: proofBytes, publicInputs, context: boundContextScalar(tx) };
}

/** Put proof ‖ public_inputs into the witness lock of input 0. */
export function finalizeClaimTx(tx, proof, publicInputs) {
  if (proof.length !== PROOF_LEN) throw new Error(`proof must be ${PROOF_LEN} bytes`);
  const out = ccc.Transaction.from(tx);
  out.setWitnessArgs(0, { lock: ccc.hexFrom(ccc.bytesConcat(proof, publicInputs)) });
  return out;
}
