---
project: crt-zk-heir-claim
default_model: sonnet
protected_paths: [acceptance/, SPEC.md, AIWORKER.md, aiworker/, spec/vectors/]
source:
  repo: git@github.com:psawyerberlin/ckb-revocable-timelock.git
  ref: spec/zk-heir-claim
  key: ckb-revocable-timelock
push:
  branch: aiworker/crt-zk-heir-claim
  when: phase
---

# Concept
CRT (CKB Revocable Timelock) lets an owner lock a secret behind a deadline that any holder of a renewal can postpone or cancel, using CSR runners as custodians of per-switch keys. This project adds the CRT side of the zk-Lock heir claim of issue #6: a `zk-lock-bound` cell that an heir can spend only with their own heir secret plus a payload secret derived from the CRT key `K` (`SPEC.md` §7.4), which becomes recoverable when the switch releases. Stack: TypeScript (ESM, Node 22, `@noble/*`, `@ckb-ccc/core`) for the client; a separate Node package for the zk tooling (circom 2.2.1, snarkjs 0.7.5, poseidon-lite, the zk-Lock TypeScript SDK).
## How this project runs (read first)

This repository already contains the full design: `SPEC.md` is **normative**, and `aiworker/06-crt-zk-heir-claim.md`
holds the exact interfaces, file names, test names and deliverables of every phase. The acceptance tests already
exist under `acceptance/aiworker-crt-zk-heir-claim/` and are protected: do not edit them, implement what they check.
`AIWORKER.md` describes the same work from an earlier, tool-independent point of view; where it or the
`aiworker/*.md` files mention branches, commits, pushes, pull requests or running things on a devnet or testnet,
**the rules below win**:

* The orchestrator commits and pushes. You never run `git commit`, `git push`, `git tag` or open pull requests.
* You may only touch files inside this directory. Reference clones go under `.refs/` (git-ignored):
  `.refs/zk-lock` is created by `integrations/zk-lock/setup.sh` (Phase 2) at the pinned commit
  `8b77d1ebacf0a23ae639e3d0acf18b2f781dea72` of `https://github.com/CECILIA-MULANDI/zk-Lock` (PR 26). Never
  modify files inside `.refs/`; build outputs inside the zk-Lock circuit's own `build/` directory are fine.
* Nothing runs on a devnet or testnet here (no node binaries, no funds, no Docker). Scripts that need the testnet
  are written and checked with `--help`, `--dry-run` without RPC where possible, and `node --check`; running them
  is the manual phase at the end.
* No sudo. Rust lives in the user's home (`$HOME/.cargo`). Every shell command that needs `cargo` starts with
  `. "$HOME/.cargo/env"`. The machine has 3 GB RAM: build with `CARGO_BUILD_JOBS=2` and never in parallel with
  other heavy jobs. Installing circom 2.2.1 with cargo takes several minutes; do it once.
* Node 22, npm, Python 3.14 are available. No browser. Tests must run offline once dependencies and the circuit
  build exist.
* Network: crates.io, npm, GitHub.
* Record every decision in `DECISIONS.md` (root of the repository), newest at the top, one section per phase,
  under a heading `## Spec 06 (crt-zk-heir-claim), Phase N: …`.
* No secrets anywhere in the repository. `.gitignore` must contain `target/`, `build/`, `node_modules/`, `.refs/`,
  `.devnet/`, `dist/`.
* Do not change `contracts/`, `service/`, `web/` or `site/`. `client/` changes are limited to Phase 1.

This project: the payload format in the client, the zk-Lock integration package with an offline proof, and the testnet drill run script with its walkthrough. The testnet run is the manual phase.

## Phase 1: Payload format in the client

### Instructions
Read `aiworker/06-crt-zk-heir-claim.md`, section "Phase 1", and `SPEC.md` §7.4. Implement `client/src/core/zk.ts`, its exports, the tests `zk_payload_vectors` and `zk_field_encoding` in `client/test/zk.test.ts` against `spec/vectors/zk-payload.json`, the `crt zk-payload` CLI command and the `client/README.md` paragraph. Runtime dependencies of `client/` must not change. Run `npm ci` in `client/` first. All existing client tests must still pass.

### Acceptance
```bash
cd client && npm test
cd .. && node acceptance/aiworker-crt-zk-heir-claim/named.mjs client
```

## Phase 2: zk-Lock integration package and offline proof

### Instructions
Read `aiworker/06-crt-zk-heir-claim.md`, section "Phase 2". Create `integrations/zk-lock/` with `setup.sh`, `src/commit.mjs`, `src/artifacts.mjs`, `src/claim.mjs`, `src/index.mjs`, the five tests with the exact names, `README.md` and the committed `package-lock.json`. Run `bash integrations/zk-lock/setup.sh` (it installs circom 2.2.1 if needed, builds the circuit and the SDK in `.refs/zk-lock`, and checks the verifying-key hash against the zk-Lock repository's `expected_vk_hash.txt`). If the hash does not reproduce, record both values and the exact error in `DECISIONS.md` and keep the test failing; never weaken the check. Read the zk-Lock SDK source in `.refs/zk-lock/sdk/ts/src/` and `tests/src/tests_bound.rs` for the exact public-input and lock-args layout before writing `claim.mjs`.

### Acceptance
```bash
bash integrations/zk-lock/setup.sh
cd integrations/zk-lock && npm test
cd ../.. && node acceptance/aiworker-crt-zk-heir-claim/named.mjs zk
```

## Phase 3: Drill run script, walkthrough and manual steps

### Instructions
Read `aiworker/06-crt-zk-heir-claim.md`, section "Phase 3", and `scripts/testnet-smoke.mjs` (how the client is loaded, how a key file signs, how releases are collected). Write `scripts/drill-heir-claim.mjs` with the commands `heir-init`, `setup`, `status`, `claim`, `vector`, `cancel-check`; do NOT run anything that needs a testnet node or funds (only `--help`, `heir-init` into a temporary state directory, and `node --check`). Write `docs/zk-heir-claim.md` (with the drill deployment details taken from the files in `deployments/`), append section C to `docs/manual-steps.md` with the exact commands of the manual phase below and the expected cost, and update `CHANGELOG.md` and `README.md`. Finally put into the PR body (via `DECISIONS.md`, section of this phase) a one-paragraph summary that the maintainer can post on issue #6.

### Acceptance
```bash
node --check scripts/drill-heir-claim.mjs
node scripts/drill-heir-claim.mjs --help
node --test acceptance/aiworker-crt-zk-heir-claim/
node acceptance/aiworker-crt-zk-heir-claim/named.mjs
```

## Phase 4: Testnet drill run (manual)

### Instructions
Manual. On pswsl as the user psawyer, following `docs/manual-steps.md` section C: (1) `bash integrations/zk-lock/setup.sh`; (2) `node scripts/drill-heir-claim.mjs heir-init`; (3) `setup --dry-run`, then `setup` with a funded testnet key (switch, vk cell and a small bound cell); (4) after `deadline + 600 s` and the next heartbeat, `claim --to <your testnet address>`; it must print `K matches: yes` and a claim tx hash; (5) `vector` and post its JSON on issue #6 for the zk-Lock fixture; (6) optionally `cancel-check`. Paste the outputs into `DECISIONS.md`. Then review and merge the pull request of `aiworker/crt-zk-heir-claim` into `main` yourself. Mark this phase passed in the web interface when done.

### Acceptance
```bash
true
```
