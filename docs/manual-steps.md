# Manual steps

Everything else is automated; these are the only things a human runs. Run from the repository root on a machine
with a CKB node binary, Docker-free, with Rust, Node 22 and Python 3.

## A. Devnet run (no funds needed)

```sh
. "$HOME/.cargo/env"
[ -d .refs/csr ] || git clone --depth 1 --branch v0.6.1 https://github.com/ckb-service-runner/ckb-service-runner .refs/csr
(cd .refs/csr && cargo build -p csr -p csr-dev && bash scripts/build-contracts.sh)
bash scripts/build-contracts.sh
bash scripts/build-service.sh
bash scripts/devnet-e2e.sh --runners 4
(cd client && npm ci) && client/node_modules/.bin/tsx scripts/devnet-scenario.mjs      # prints PASS lines and measured cycles
bash scripts/devnet-e2e.sh --down
```

The scenario moves the chain clock forward (blocks with future timestamps) and refuses to start when the chain clock
is not within 10 minutes of the wall clock, because the runners idle on a skewed chain. Before every rerun use a fresh
devnet: `bash scripts/devnet-e2e.sh --reset && bash scripts/devnet-e2e.sh --runners 4`.

Paste the PASS output into `DECISIONS.md` and the measured cycles into `docs/testing.md` and
`client/src/tx/defaults.ts`.

## B. Testnet deployment (needs funds)

```sh
bash scripts/build-contracts.sh
chmod 600 /path/to/testnet.key          # funded testnet key, outside the repository
bash scripts/deploy-testnet.sh --key-file /path/to/testnet.key --dry-run
bash scripts/deploy-testnet.sh --key-file /path/to/testnet.key
git add deployments/testnet.json && git commit -m "Testnet deployment"
```

Expected cost: about 52,700 CKB locked as capacity of the code cell (the binary is 52,584 bytes and a cell needs
1 CKB per byte plus about 100 CKB of overhead) plus the small deployment data cell and fees below 0.01 CKB. Fund the
deployer with at least 53,000 CKB (testnet CKB comes from the faucet). The locked CKB is recovered by consuming the cell. The script refuses
to run twice while `deployments/testnet.json` exists.

## C. zk-Lock heir claim on the testnet drill deployment (needs funds)

Needs a funded testnet key (outside the repository, mode 0600) and a testnet node with the indexer (`--rpc`).
The runner is the one in `deployments/testnet-drill-runners.json`; give its `csr identity --json` output as
`--identity` (the runners file lists no service pubkey).

```sh
bash integrations/zk-lock/setup.sh                      # once: zk-Lock clone, circuit build, vk hash check
export RPC=http://127.0.0.1:8112
node scripts/drill-heir-claim.mjs heir-init             # prints the heir commitment C
node scripts/drill-heir-claim.mjs setup --key-file /path/to/testnet.key --heir-commitment C --identity /path/to/identity.json --rpc $RPC --dry-run
node scripts/drill-heir-claim.mjs setup --key-file /path/to/testnet.key --heir-commitment C --identity /path/to/identity.json --rpc $RPC
node scripts/drill-heir-claim.mjs status --rpc $RPC     # repeat until seconds_to_release is below 0
node scripts/drill-heir-claim.mjs claim --heir .devnet/drill-heir-claim/heir.json --to <testnet address> --rpc $RPC --dry-run
node scripts/drill-heir-claim.mjs claim --heir .devnet/drill-heir-claim/heir.json --to <testnet address> --rpc $RPC
node scripts/drill-heir-claim.mjs vector --rpc $RPC > vector.json     # send to the zk-Lock side
node scripts/drill-heir-claim.mjs cancel-check --key-file /path/to/testnet.key --identity /path/to/identity.json --rpc $RPC   # optional
```

Expected cost: about 600 CKB for the switch (mostly refundable), about 420 CKB for the vk cell (none with
`--vk-cell TX:IDX`), 200 CKB in the bound cell (`--amount-ckb`, returned to the `--to` address minus the fee), fees
below 0.01 CKB per transaction. Fund the key with at least 1,300 CKB; `cancel-check` needs another 600 CKB.
Waiting time: about 50 to 60 minutes (term 30 min + 600 s grace + one heartbeat interval). `claim` before the release
exits 3 with "not released yet". Paste the claim transaction hash and the vector into `DECISIONS.md` and post the
summary there on issue #6.
