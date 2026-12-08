// Poseidon commitments for the zk-Lock heir claim (SPEC 7.4). circomlib-compatible, one input.
import { poseidon1 } from 'poseidon-lite';
import { zkPayloadField, fieldToLeBytes, leBytesToField, ZK_SECRET_BYTES } from '@crt/client';

/** Poseidon(field) as a bigint (BN254 scalar). */
export function poseidonCommit(field) {
  if (typeof field !== 'bigint' || field < 0n || field >= 1n << 248n) throw new RangeError('field out of range [0, 2^248)');
  return poseidon1([field]);
}

/** Fresh heir secret: 31 random bytes, little-endian field, commitment. */
export function heirKeygen(rng = (n) => globalThis.crypto.getRandomValues(new Uint8Array(n))) {
  const secret = rng(ZK_SECRET_BYTES);
  if (!(secret instanceof Uint8Array) || secret.length !== ZK_SECRET_BYTES) throw new RangeError('rng must return 31 bytes');
  const field = leBytesToField(secret);
  return { secret: Uint8Array.from(secret), field, commitment: poseidonCommit(field) };
}

/** Payload secret derived from the CRT key K and the switch id I (SPEC 7.4). */
export function payloadFromK(K, I) {
  const field = zkPayloadField(K, I);
  return { field, commitment: poseidonCommit(field), bytes: fieldToLeBytes(field) };
}
