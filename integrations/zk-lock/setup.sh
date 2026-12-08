#!/usr/bin/env bash
# Usage: bash integrations/zk-lock/setup.sh [--help]
# Idempotent. Clones zk-Lock (PR 26) into .refs/zk-lock at the pinned commit, installs circom 2.2.1 if needed,
# builds the crt-heir-claim circuit and the TypeScript SDK, installs this package, and checks the verifying-key hash.
set -euo pipefail

if [ "${1:-}" = "--help" ] || [ "${1:-}" = "-h" ]; then
  cat <<'USAGE'
Usage: bash integrations/zk-lock/setup.sh
Environment: ZK_LOCK_REF  use another zk-Lock commit instead of the pinned one (record it in DECISIONS.md)
Steps: clone/checkout .refs/zk-lock, circom 2.2.1, circuit build, SDK build, npm ci, vk hash check.
USAGE
  exit 0
fi

PIN=8b77d1ebacf0a23ae639e3d0acf18b2f781dea72
REF="${ZK_LOCK_REF:-$PIN}"
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
ZK="$ROOT/.refs/zk-lock"

# 1. zk-Lock clone
if [ ! -d "$ZK/.git" ]; then
  mkdir -p "$ROOT/.refs"
  git clone https://github.com/CECILIA-MULANDI/zk-Lock "$ZK"
fi
if ! git -C "$ZK" cat-file -e "$REF^{commit}" 2>/dev/null; then
  git -C "$ZK" fetch origin pull/26/head
fi
git -C "$ZK" checkout -q "$REF"
head="$(git -C "$ZK" rev-parse HEAD)"
if [ "$head" != "$PIN" ] && [ -z "${ZK_LOCK_REF:-}" ]; then
  echo "zk-Lock is at $head, expected $PIN; set ZK_LOCK_REF to override" >&2; exit 1
fi
echo "zk-Lock at $head"

# 2. circom 2.2.1
[ -f "$HOME/.cargo/env" ] && . "$HOME/.cargo/env"
export PATH="$HOME/.cargo/bin:$PATH"
if ! (command -v circom >/dev/null && circom --version 2>/dev/null | grep -q '2\.2\.1'); then
  CARGO_BUILD_JOBS=2 cargo install --locked --git https://github.com/iden3/circom --tag v2.2.1 circom
fi
circom --version

# 3. circuit
C="$ZK/circuits/crt-heir-claim"
( cd "$C"
  npm ci --no-audit --no-fund
  if [ -f build/vk.json ] && [ -f build/circuit_0000.zkey ] && [ build/vk.json -nt circuit.circom ] && [ build/circuit_0000.zkey -nt circuit.circom ]; then
    echo "circuit build up to date"
  else
    bash build.sh
  fi )

# 4. SDK
( cd "$ZK/sdk/ts"
  if [ ! -f dist/index.js ]; then npm ci --no-audit --no-fund && npm run build; else echo "SDK build up to date"; fi )

# 5. CRT client (the package depends on file:../../client, whose entry is dist/)
( cd "$ROOT/client"
  if [ ! -f dist/src/index.js ]; then npm ci --no-audit --no-fund && npm run build; else echo "client build up to date"; fi )

# 6. this package
( cd "$HERE"
  if [ -f package-lock.json ]; then npm ci --no-audit --no-fund; else npm install --no-audit --no-fund; fi
  mkdir -p build
  node --input-type=module -e '
    import fs from "node:fs";
    import { encodeVerifyingKey, hashVk } from "@zk-lock/sdk";
    const c = process.argv[1];
    const vk = encodeVerifyingKey(JSON.parse(fs.readFileSync(c + "/build/vk.json", "utf8")));
    fs.writeFileSync("build/vk.bin", vk);
    const got = hashVk(vk);
    const want = fs.readFileSync(c + "/expected_vk_hash.txt", "utf8").trim();
    if (got.toLowerCase() !== want.toLowerCase()) {
      console.error("verifying-key hash mismatch\n  expected: " + want + "\n  got:      " + got);
      process.exit(1);
    }
    console.log("vk hash ok " + got);
  ' "$C" )
echo "setup done"
