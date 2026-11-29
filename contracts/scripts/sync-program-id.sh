#!/usr/bin/env bash
# Point the program, Anchor.toml, the frontend IDL and the test config at YOUR program keypair.
# Usage (from contracts/):  ./scripts/sync-program-id.sh [path/to/program-keypair.json]
# Default keypair: target/deploy/buildproof-keypair.json (created by `cargo build-sbf` / `solana-keygen new`).
set -euo pipefail
cd "$(dirname "$0")/.."
KP="${1:-target/deploy/buildproof-keypair.json}"
[ -f "$KP" ] || { echo "No keypair at $KP. Create one: solana-keygen new -o $KP"; exit 1; }
NEW=$(solana-keygen pubkey "$KP")
OLD=$(grep -oE 'declare_id!\("[1-9A-HJ-NP-Za-km-z]+"\)' programs/buildproof/src/lib.rs | grep -oE '"[^"]+"' | tr -d '"')
[ "$NEW" = "$OLD" ] && { echo "Program ID already $NEW"; exit 0; }
FILES=(programs/buildproof/src/lib.rs Anchor.toml ../src/lib/solana/idl/buildproof.json ../vitest.config.ts ../src/lib/config.ts ../.env.example)
for f in "${FILES[@]}"; do
  sed -i.bak "s/$OLD/$NEW/g" "$f" && rm -f "$f.bak"
done
echo "Program ID: $OLD -> $NEW"
echo "Now rebuild (cargo build-sbf --manifest-path programs/buildproof/Cargo.toml) and set in ../.env:"
echo "  VITE_BUILDPROOF_PROGRAM_ID=$NEW"
