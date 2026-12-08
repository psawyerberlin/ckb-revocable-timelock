// zk-Lock claim secret derived from K (SPEC §7.4). No Poseidon here; commitments are computed by the zk tooling.
import { hkdf } from '@noble/hashes/hkdf';
import { sha256 } from '@noble/hashes/sha256';
import { toBytes, utf8 } from './bytes.ts';

export const ZK_PAYLOAD_SALT = 'CRT/v1/zk-payload';
export const ZK_SECRET_BYTES = 31;

/** payload_secret = HKDF-SHA256(ikm = K, salt = "CRT/v1/zk-payload", info = I, L = 31). K and I are 32 bytes (bytes or 0x hex). */
export function zkPayloadSecret(K: Uint8Array | string, I: Uint8Array | string): Uint8Array {
  const k = toBytes(K);
  const i = toBytes(I);
  if (k.length !== 32) throw new RangeError('K must be 32 bytes');
  if (i.length !== 32) throw new RangeError('I must be 32 bytes');
  return hkdf(sha256, k, utf8(ZK_PAYLOAD_SALT), i, ZK_SECRET_BYTES);
}

/** Unsigned little-endian integer of exactly 31 bytes (< 2^248, below the BN254 scalar modulus). */
export function leBytesToField(bytes: Uint8Array | string): bigint {
  const b = toBytes(bytes);
  if (b.length !== ZK_SECRET_BYTES) throw new RangeError('field bytes must be 31 bytes');
  let x = 0n;
  for (let i = b.length - 1; i >= 0; i--) x = (x << 8n) | BigInt(b[i]!);
  return x;
}

/** Inverse of {@link leBytesToField}; rejects x < 0 and x >= 2^248. */
export function fieldToLeBytes(x: bigint): Uint8Array {
  if (typeof x !== 'bigint' || x < 0n || x >= 1n << 248n) throw new RangeError('field value out of range [0, 2^248)');
  const out = new Uint8Array(ZK_SECRET_BYTES);
  let v = x;
  for (let i = 0; i < out.length; i++) { out[i] = Number(v & 0xffn); v >>= 8n; }
  return out;
}

export function zkPayloadField(K: Uint8Array | string, I: Uint8Array | string): bigint {
  return leBytesToField(zkPayloadSecret(K, I));
}
