# integrations/zk-lock

CRT side of the zk-Lock heir claim (issue #6, `SPEC.md` §6.3 and §7.4). A separate Node 22 ESM package, so zk tooling
never becomes a dependency of `client/`.

A `zk-lock-bound` cell can be spent only with a Groth16 proof of two secrets: the heir's own secret and the payload
secret `HKDF-SHA256(K, "CRT/v1/zk-payload", I)`, which becomes recoverable once the switch releases `K`. Public inputs:
`context` (the transaction hash, top byte cleared), `heirCommitment`, `payloadCommitment` (circomlib Poseidon).

## Setup

```sh
bash integrations/zk-lock/setup.sh      # idempotent; --help for options
```

Clones zk-Lock PR 26 into `.refs/zk-lock` (pinned commit), installs circom 2.2.1 into `$HOME/.cargo/bin` if missing,
builds the `crt-heir-claim` circuit and the SDK, builds `client/`, runs `npm ci` here, writes `build/vk.bin` and checks
its hash against the circuit's `expected_vk_hash.txt` (mismatch: exit 1 with both values).

## Modules (`src/`)

* `commit.mjs`: `poseidonCommit`, `heirKeygen`, `payloadFromK`
* `artifacts.mjs`: artifact paths, `loadVk`
* `claim.mjs`: `lockParams`, `buildClaimTx`, `proveClaim`, `finalizeClaimTx`

## Tests

```sh
cd integrations/zk-lock && npm test
```

`zk_poseidon_fixture`, `zk_payload_commitment_vectors`, `zk_vk_hash_reproduces`, `zk_lock_args_match_fixture`,
`zk_offline_claim_proof`. All run offline after `setup.sh`.

## Warning: testnet only

The circuit's Groth16 setup is the initial zkey with no phase-two ceremony (§7.4); anyone who knows the toxic waste can
forge proofs. Use it on the testnet drill deployment only. Cancelling the switch means `K` is never released and the
bound cell is stranded (open item O-12).
