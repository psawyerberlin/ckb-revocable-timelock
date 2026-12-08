import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bytesToHex, hexToBytes } from '../src/core/bytes.ts';
import { identity } from '../src/core/hash.ts';
import { zkPayloadSecret, zkPayloadField, leBytesToField, fieldToLeBytes, ZK_PAYLOAD_SALT, ZK_SECRET_BYTES } from '../src/index.ts';
import { vector } from './util.ts';

test('zk_payload_vectors', () => {
  assert.equal(ZK_PAYLOAD_SALT, 'CRT/v1/zk-payload');
  assert.equal(ZK_SECRET_BYTES, 31);
  const v = vector('zk-payload.json');
  assert.ok(v.payload.length > 0);
  for (const e of v.payload) {
    assert.equal(bytesToHex(identity(e.network_id, e.T)), e.I, e.label);
    const s = zkPayloadSecret(hexToBytes(e.K), hexToBytes(e.I));
    assert.equal(s.length, 31);
    assert.equal(bytesToHex(s), e.payload_secret, e.label);
    assert.equal(zkPayloadField(hexToBytes(e.K), hexToBytes(e.I)).toString(), e.field, e.label);
  }
  assert.throws(() => zkPayloadSecret(new Uint8Array(31), new Uint8Array(32)), RangeError);
  assert.throws(() => zkPayloadSecret(new Uint8Array(32), new Uint8Array(33)), RangeError);
});

test('zk_field_encoding', () => {
  for (const e of vector('zk-payload.json').encoding) {
    const b = hexToBytes(e.bytes);
    assert.equal(leBytesToField(b).toString(), e.field, e.label);
    assert.equal(bytesToHex(fieldToLeBytes(BigInt(e.field))), e.bytes, e.label);
  }
  assert.throws(() => leBytesToField(new Uint8Array(30)), RangeError);
  assert.throws(() => leBytesToField(new Uint8Array(32)), RangeError);
  assert.throws(() => fieldToLeBytes(1n << 248n), RangeError);
  assert.throws(() => fieldToLeBytes(-1n), RangeError);
  assert.equal(fieldToLeBytes((1n << 248n) - 1n).every((x) => x === 255), true);
});
