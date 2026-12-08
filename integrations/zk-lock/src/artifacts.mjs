// Locations of the circuit artifacts built by setup.sh.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
export const PACKAGE_DIR = path.resolve(here, '..');
export const ZK_LOCK_DIR = path.resolve(PACKAGE_DIR, '../../.refs/zk-lock');
export const CIRCUIT_DIR = path.join(ZK_LOCK_DIR, 'circuits/crt-heir-claim');
export const FIXTURE_DIR = path.join(ZK_LOCK_DIR, 'tests/fixtures/crt-heir');

export const paths = {
  wasm: path.join(CIRCUIT_DIR, 'build/circuit_js/circuit.wasm'),
  zkey: path.join(CIRCUIT_DIR, 'build/circuit_0000.zkey'),
  vkJson: path.join(CIRCUIT_DIR, 'build/vk.json'),
  vkBin: path.join(PACKAGE_DIR, 'build/vk.bin'),
  expectedVkHash: path.join(CIRCUIT_DIR, 'expected_vk_hash.txt'),
  inputJson: path.join(CIRCUIT_DIR, 'input.json'),
};

export function requireArtifact(p) {
  if (!fs.existsSync(p)) throw new Error(`missing ${p}: run integrations/zk-lock/setup.sh`);
  return p;
}

/** The SDK-encoded verifying key (what the vk cell holds). */
export function loadVk() {
  return new Uint8Array(fs.readFileSync(requireArtifact(paths.vkBin)));
}
