# zk-Lock heir claim with CRT (issue #6)

For the zk-Lock side (Cecilia) and the maintainer. Testnet drill only: the circuit has no phase-two ceremony.

## 1. What CRT gives

A `zk-lock-bound` cell can be spent only with a proof of two secrets: the heir's own secret and a **payload secret**
that nobody can compute until the CRT switch releases its key `K` (`SPEC.md` §7.4; the switch lifecycle is §6.3).
The derivation, in five lines:

1. `K` is the 32-byte key the owner wraps for the runners (`arm`).
2. `I` is the switch id (32 bytes) from Create.
3. `secret = HKDF-SHA256(ikm = K, salt = "CRT/v1/zk-payload", info = I, 31 bytes)`.
4. `payload_field = secret` read as a little-endian integer (below 2^248, so below the BN254 modulus).
5. `payload_commitment = Poseidon(payload_field)` (circomlib), locked into the cell's `lock.args` with the heir commitment.

The proof's public inputs are `context` (the transaction hash, top byte cleared), `heirCommitment`, `payloadCommitment`.
Before the deadline plus grace, `K` cannot be recovered by anyone, so the cell cannot be spent; renewing keeps it that way.

## 2. Drill deployment (`deployments/testnet-drill.json`, network_id 1, `"drill": true`)

| | |
|---|---|
| node lock code hash | `0x5297342d8c5e55a2ae2d3963f6eeb692429550f62e861d27c3c0cfca5a061c69` (`data2`) |
| node lock out point | `0x7a04b439fb01dc61f4bcd5b25b644e1bf1b0b40813fb060e26129244a42f23e4:0` ([explorer](https://pudge.explorer.nervos.org/transaction/0x7a04b439fb01dc61f4bcd5b25b644e1bf1b0b40813fb060e26129244a42f23e4)) |
| CRT service code hash | `0x73b0e39992e3a04786dec0f86b01d90f813f78742734840ef4df6ed7ef31460e` (`testnet-drill-service.json`; service cell `0x817cb6613e8d68a499453787b80205df2c298fa7dd5ffbf66665f08c699e94ca:0`, [explorer](https://pudge.explorer.nervos.org/transaction/0x817cb6613e8d68a499453787b80205df2c298fa7dd5ffbf66665f08c699e94ca)) |
| CRT data cell | `0x47da22e5158eaac11bd93533add719103f7bb5a69bc521e7755c8459b2432559:0` ([explorer](https://pudge.explorer.nervos.org/transaction/0x47da22e5158eaac11bd93533add719103f7bb5a69bc521e7755c8459b2432559)), data hash `0xba45484c1954908cd69d7c90b34e0359359383821b5e27c5e990111f34c219d6` |
| `grace_seconds` | **600** (the normal deployments use 24 h) |
| runner | `0x44e29c3bb9378145ecce3eb2b981727f7ad29a2ee0c590824d1bb98f522a6772` ("pswsl (Berlin)", since 2026-11-16; `testnet-drill-runners.json`) |
| zk-lock-bound contract (zk-Lock README, Pudge) | `0x5f21b4d1e6b8a7fa3d0e739fbc7b6d42e660d7e1ef02a857c6ab249f5b004011:0`, type hash `0xfbb4acb5c3f8fc8b24216dc8dc8d6bb8f8d3ea9aab4b29a210571959a1f9028e` |

The drill contracts are built with the `drill` feature. The client refuses a deployment with `"drill": true` on
mainnet, and `scripts/drill-heir-claim.mjs` refuses any deployment that is not `"drill": true` on `network_id` 1.

## 3. Steps

Prepare once: `bash integrations/zk-lock/setup.sh`.

**Claimant (heir)**

```sh
node scripts/drill-heir-claim.mjs heir-init            # prints the commitment; the secret stays in .devnet/drill-heir-claim/heir.json
```

Send the commitment to the owner. After the release:

```sh
node scripts/drill-heir-claim.mjs claim --heir .devnet/drill-heir-claim/heir.json --to <testnet address> --rpc <URL>
```

`claim` recovers `K` from the chain (not from the stored copy), derives the payload, builds the transaction, proves it
and sends it. Before the release it prints "not released yet, N s left" and exits 3.

**Owner**

```sh
node scripts/drill-heir-claim.mjs setup --key-file <key> --heir-commitment <C> --identity <runner identity.json> --rpc <URL>
node scripts/drill-heir-claim.mjs status
node scripts/drill-heir-claim.mjs vector                # JSON test vector for the zk-Lock fixture (no K, no heir secret)
node scripts/drill-heir-claim.mjs cancel-check --key-file <key> --identity <identity.json>   # optional second scenario
```

`--dry-run` on `setup`, `claim` and `cancel-check` sends nothing. `--identity` is needed while
`testnet-drill-runners.json` lists no service pubkey for the runner.

**Waiting time:** term of at least 30 min + 600 s grace + up to one heartbeat interval (50 blocks, about 10 minutes
on testnet): roughly 50 to 60 minutes after `setup`.

**Cost:** about 600 CKB for the switch (mostly refundable), about 420 CKB for the vk cell (skip with `--vk-cell`), and
`--amount-ckb` (default 200) for the bound cell, which comes back to the heir's address minus the fee. Fund the owner
with at least 1,300 CKB. Fees are below 0.01 CKB per transaction.

## 4. Recovering `K` by hand

Open the recovery kit (`<state>/kit.html`) in an offline browser after the release, follow its recovery box to get
`K`, and write it as hex into a file (mode 0600). Then:

```sh
cd client && npx tsx bin/crt.ts zk-payload --secret-file <K file> --type-id <I>
```

prints the payload field and its encoding (`crt zk-payload`; `K` is read from the file only, never from an
argument). The commitment is `Poseidon(payload_field)`: `payloadFromK` in `integrations/zk-lock/src/commit.mjs`.

## 5. Still open

* **O-12**: cancelling the switch means `K` is never released and the bound cell is stranded forever. `cancel-check` demonstrates this.
* No phase-two ceremony for the circuit's Groth16 key: whoever knows the toxic waste can forge proofs. Testnet only.
* The irrevocable mode (no cancel) is not built (§6.3).
