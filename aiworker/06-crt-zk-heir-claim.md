# Spec 06 — zk-Lock heir claim with a CRT payload (`crt-zk-heir-claim`)

**Branch:** `aiworker/crt-zk-heir-claim`, started from `spec/zk-heir-claim`. **Acceptance:**
`acceptance/aiworker-crt-zk-heir-claim/`. **Depends on:** specs 01–05 (merged), the testnet drill deployment
(`deployments/testnet-drill.json`), zk-Lock PR 26 (`CECILIA-MULANDI/zk-Lock`, commit
`8b77d1ebacf0a23ae639e3d0acf18b2f781dea72`). **Normative:** `SPEC.md` §6.3, §7.4, §8.2; issue
`psawyerberlin/ckb-revocable-timelock#6`.

Goal: the CRT side of the first end-to-end Pudge experiment of issue #6. A claimant ("heir") can spend a
`zk-lock-bound` cell only with (a) their own heir secret and (b) the payload secret that becomes computable when
a CRT switch releases. Everything here is written and tested offline; the testnet run is the manual phase.

Terms used below: `K` = the switch secret (`SPEC.md` §7.1), `I` = switch identity (§2), payload secret / field /
commitment and heir secret / field / commitment as defined in §7.4.

## Phase 1 — payload format in the client (`client/src/core/zk.ts`)

Runtime dependencies of `client/` stay exactly `@noble/secp256k1`, `@noble/hashes`, `@ckb-ccc/core` (the client
acceptance checks this). No Poseidon here.

| Export | Behaviour |
|---|---|
| `ZK_PAYLOAD_SALT` | the string `CRT/v1/zk-payload` |
| `ZK_SECRET_BYTES` | `31` |
| `zkPayloadSecret(K, I) → Uint8Array(31)` | HKDF-SHA256 (`@noble/hashes/hkdf`), ikm = `K` (32 bytes), salt = UTF-8 of the salt string, info = `I` (32 bytes), L = 31. Rejects other lengths with `RangeError`. |
| `leBytesToField(bytes) → bigint` | unsigned little-endian integer of exactly 31 bytes; other lengths `RangeError` |
| `fieldToLeBytes(x) → Uint8Array(31)` | inverse; rejects `x < 0` or `x ≥ 2^248` |
| `zkPayloadField(K, I) → bigint` | `leBytesToField(zkPayloadSecret(K, I))` |

Export everything from `client/src/index.ts`. Tests in `client/test/zk.test.ts`, names exactly:

* `zk_payload_vectors` — every entry of `spec/vectors/zk-payload.json` `payload[]`: `identity(network_id, T)`
  equals `I`, `zkPayloadSecret(K, I)` equals `payload_secret`, `zkPayloadField` equals `field` (decimal string).
* `zk_field_encoding` — every entry of `encoding[]`: bytes → field and back; rejects 30 and 32 bytes, `2^248`,
  `-1`.

CLI (`client/bin/crt.ts`): new command `zk-payload --secret-file FILE --type-id T [--network NAME]` prints JSON
`{ "network_id", "type_id", "identity", "payload_field" }` (decimal). It reads `K` from the file (hex, as written by
`crt arm --secret-out`), never from the command line. Add it to the help text. Document the command and §7.4 in
`client/README.md` (short).

## Phase 2 — the zk-Lock integration package (`integrations/zk-lock/`)

A separate Node 22 ESM package (own `package.json`, `"private": true`, `"type": "module"`), so that zk tooling
never becomes a dependency of `client/`. Write one `DECISIONS.md` line per new dependency (rule 6 of
`AIWORKER.md`). Pinned dependencies:

* `poseidon-lite` `0.3.0` (circomlib-compatible Poseidon; `poseidon1`);
* `snarkjs` `0.7.5` (the version the zk-Lock circuit uses);
* `@ckb-ccc/core` (same major as `client/`);
* `@zk-lock/sdk` as `file:../../.refs/zk-lock/sdk/ts` (built by `setup.sh`, never vendored);
* `@crt/client` as `file:../../client`.

### `integrations/zk-lock/setup.sh` (idempotent, `set -euo pipefail`, `--help`)

1. `.refs/zk-lock`: clone `https://github.com/CECILIA-MULANDI/zk-Lock` if missing; check out commit
   `8b77d1ebacf0a23ae639e3d0acf18b2f781dea72` (if the commit is not in the clone, `git fetch origin
   pull/26/head` first). Refuse to continue on any other commit unless `ZK_LOCK_REF` is set (then record it).
2. circom `2.2.1`: use `circom` on PATH if `circom --version` says 2.2.1, else install into `$HOME/.cargo/bin` with
   `. "$HOME/.cargo/env"; CARGO_BUILD_JOBS=2 cargo install --locked --git https://github.com/iden3/circom --tag
   v2.2.1 circom`. No sudo.
3. In `.refs/zk-lock/circuits/crt-heir-claim`: `npm ci`, `bash build.sh` (skip when `build/vk.json` and
   `build/circuit_0000.zkey` exist and are newer than `circuit.circom`).
4. In `.refs/zk-lock/sdk/ts`: `npm ci && npm run build` (skip when `dist/index.js` exists).
5. In `integrations/zk-lock`: `npm install` (first time; commit the lock file) or `npm ci`.
6. Encode the verifying key with the SDK (`encodeVerifyingKey`) to `integrations/zk-lock/build/vk.bin`
   (git-ignored) and check `hashVk(vk.bin)` against `.refs/zk-lock/circuits/crt-heir-claim/expected_vk_hash.txt`;
   mismatch = exit 1 with both values.

### Modules (`integrations/zk-lock/src/`)

| Module | Exports |
|---|---|
| `commit.mjs` | `poseidonCommit(field: bigint) → bigint`; `heirKeygen(rng?) → { secret: Uint8Array(31), field, commitment }`; `payloadFromK(K, I) → { field, commitment }` (uses `@crt/client` `zkPayloadField`) |
| `artifacts.mjs` | paths of `circuit.wasm`, `circuit_0000.zkey`, `vk.json`, `vk.bin` under `.refs/zk-lock` / `build/`; `loadVk() → Uint8Array`; throws a clear "run integrations/zk-lock/setup.sh" error when missing |
| `claim.mjs` | `lockParams(vkBytes, heirCommitment, payloadCommitment) → { vkHash, piCommitment }` (public inputs encoded with the SDK's `encodePublicInputs(['0', heir, payload])`, `piCommitment = hashPi(bytes, 1)`, i.e. blake2b of inputs 1..2, exactly as zk-Lock's `tests_bound.rs` builds the args); `buildClaimTx({ cell, contractDep, vkDep, to, ... })` from the SDK's `planBoundUnlock` / `buildBoundUnlockTx`; `proveClaim({ tx, heirField, payloadField, heirCommitment, payloadCommitment }) → { proof, publicInputs, context }` with `snarkjs.groth16.fullProve`, asserting that public input 0 equals `boundContextScalar(tx)` and that the SDK's `verify` accepts it before returning; `finalizeClaimTx(tx, proof, publicInputs)` puts `proof ‖ public_inputs` in the witness lock |
| `index.mjs` | re-exports |

### Tests (`integrations/zk-lock/test/*.test.mjs`, `node --test`), names exactly

* `zk_poseidon_fixture` — `poseidonCommit(42n)` and `poseidonCommit(513n)` equal `heirCommitment` and
  `payloadCommitment` of `.refs/zk-lock/circuits/crt-heir-claim/input.json`.
* `zk_payload_commitment_vectors` — `payloadFromK(K, I)` equals `field` and `commitment` of every
  `spec/vectors/zk-payload.json` `payload[]` entry; the `encoding[]` commitments too.
* `zk_vk_hash_reproduces` — `hashVk(loadVk())` equals `expected_vk_hash.txt`.
* `zk_lock_args_match_fixture` — `lockParams(vk, 42-commitment, 513-commitment)` gives the same `vkHash` and
  `piCommitment` as blake2b of `tests/fixtures/crt-heir/vk.bin` and of `tests/fixtures/crt-heir/public_inputs.bin`
  bytes `[36..]` in the zk-Lock clone.
* `zk_offline_claim_proof` — a synthetic claim transaction (fixed fake out points, one output to a fixed
  secp256k1 address), a fresh `heirKeygen`, `payloadFromK` of the first vector: `proveClaim` succeeds and `verify`
  is ok; the same proof against a transaction with a changed output capacity fails `verify` (context moved);
  a wrong heir field makes `fullProve` throw.

`npm test` runs them. Add `integrations/zk-lock/README.md`: what the package is, `setup.sh`, the tests, the
testnet-only warning of §7.4 (no phase-two ceremony; cancel strands the cell, O-12). Add `integrations/zk-lock/build/`
to `.gitignore`.

## Phase 3 — the drill run script, the walkthrough and the manual steps

### `scripts/drill-heir-claim.mjs`

Run with Node 22 from the repository root; imports from `integrations/zk-lock/src/` and `@crt/client` (follow how
`scripts/testnet-smoke.mjs` loads the client and signs with a key file; reuse its code paths instead of copying
logic where you can, otherwise keep the copies small and say so in `DECISIONS.md`). Uses
`deployments/testnet-drill.json` only and refuses any deployment that is not `"drill": true` on `network_id` 1.
`--help` prints usage (listing every command and option below) and exits 0 with no side effects. Global options
for every command: `--state DIR` (default `.devnet/drill-heir-claim/`, git-ignored; files written `0600`) and
`--rpc URL` (default as in `scripts/testnet-smoke.mjs`).

| Command | What it does |
|---|---|
| `heir-init [--out FILE]` | `heirKeygen`; writes `{ secret, field, commitment }` (default `<state>/heir.json`, 0600); prints only the commitment |
| `setup --key-file F --heir-commitment C [--runner R \| --identity FILE] [--term-minutes 30] [--heartbeat 50] [--amount-ckb 200] [--vk-cell TX:IDX] [--dry-run]` | Create a switch on the drill deployment, `n = 1, t = 1` with the runner given or the first entry of `deployments/testnet-drill-runners.json`; wait for the commit; verify (hard-fail path of the client); Arm with a generated `K`; write descriptor, envelopes, kit and `K` (for comparison only) to the state directory; compute `payloadFromK(K, I)`; deploy the `crt-heir-claim` vk cell with the SDK's `deployVk` unless `--vk-cell` is given; lock `--amount-ckb` in a `zk-lock-bound` cell (SDK `lockBound`, contract out point and code hash from the zk-Lock README "Pudge testnet / Transaction-binding" section, put into a constant with a comment naming the source). Writes `<state>/state.json` with T, I, deadline, release time (`deadline + grace_seconds` from the deployment), vk cell, bound cell, all tx hashes. `--dry-run` builds and prints every transaction and sends nothing. Prints the expected CKB cost before sending (switch ≈ as `testnet-smoke.mjs` documents, vk cell, bound cell). |
| `status` | the switch, the Node Cell state, seconds until `deadline + grace`, whether the bound cell is live |
| `claim --heir FILE --to ADDRESS [--dry-run]` | After the release: recover `K` **from the chain** with the descriptor and envelopes of the state directory (`collectReleases` and the client's recovery path — never read the stored `K` for this), compare to the stored `K` if present and print `K matches: yes/no`; `payloadFromK`; `buildClaimTx` to `ADDRESS`; `proveClaim`; `finalizeClaimTx`; send (not with `--dry-run`); print the tx hash and `https://pudge.explorer.nervos.org/transaction/<hash>`. Before the release it stops with "not released yet, N s left" and exit 3. |
| `vector` | prints the JSON test vector for the zk-Lock fixture: `{ network_id, T, I, release_tx_hashes, payload_field, payload_commitment, heir_commitment, bound_cell, claim_tx_hash }` (no `K`, no heir secret) |
| `cancel-check --key-file F [--dry-run]` | second, cheap scenario without a bound cell: create + arm a switch, cancel it, wait past `deadline + grace`, and assert that recovering `K` from the chain fails (no release ever appears). Uses its own state subdirectory. |

### Documents

* `docs/zk-heir-claim.md` — the walkthrough for the zk-Lock side (Cecilia) and for the maintainer:
  1. what CRT gives (link `SPEC.md` §7.4, §6.3; the derivation in five lines);
  2. **drill deployment details**, generated from `deployments/testnet-drill.json` and
     `testnet-drill-runners.json` / `testnet-drill-service.json` (node lock code hash and out point, CRT service
     code hash, data cell, `grace_seconds` 600, the runner, the explorer links), plus the rule that the client
     refuses drill deployments on mainnet;
  3. the claimant's steps and the owner's steps with the exact `scripts/drill-heir-claim.mjs` commands, the
     expected waiting time (term ≥ 30 min + 600 s grace + up to one heartbeat interval), and the costs;
  4. how to recover `K` from a recovery kit by hand (the kit's offline box) and compute the payload field with
     `crt zk-payload`;
  5. what is still open: O-12 (cancel strands the cell), no ceremony, irrevocable mode not built (§6.3).
* `docs/manual-steps.md` — append section **C. zk-Lock heir claim on the testnet drill deployment** with the exact
  commands of Phase 4 and the expected cost; change nothing in sections A and B.
* `CHANGELOG.md` (one entry), `README.md` (one line linking `docs/zk-heir-claim.md`), `aiworker/` is protected — do
  not touch it.

## Phase 4 — testnet drill run (manual)

Done by the maintainer from `docs/manual-steps.md` section C. The worker writes nothing for it.

## Acceptance

```sh
node --test acceptance/aiworker-crt-zk-heir-claim/
node acceptance/aiworker-crt-zk-heir-claim/named.mjs            # all groups; or: client | zk
```
