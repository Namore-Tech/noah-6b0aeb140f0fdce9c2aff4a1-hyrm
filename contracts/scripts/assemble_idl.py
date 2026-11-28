#!/usr/bin/env python3
"""Assemble the Anchor IDL from `cargo test --features idl-build __anchor_private_print_idl`
output (what `anchor idl build` does internally). Use when the Anchor CLI isn't available:

  cargo test -p buildproof --lib --features idl-build __anchor_private_print_idl -- --show-output --quiet > idl-raw.txt
  python3 scripts/assemble_idl.py idl-raw.txt > target/idl/buildproof.json
"""
import json, re, sys

raw = open(sys.argv[1]).read()
def sections(kind):
    return [json.loads(m) if kind != "address" else m.strip() for m in re.findall(rf"--- IDL begin {kind} ---\n(.*?)\n--- IDL end {kind} ---", raw, re.S)]

idl = sections("program")[0]
addr = sections("address")[0].strip()
while addr.startswith('"'):
    addr = json.loads(addr)
idl["address"] = addr
errs = sections("errors")
if errs:
    idl["errors"] = errs[0]
types = {t["name"]: t for t in idl.get("types", [])}
events = []
for e in sections("event"):
    events.append(e["event"])
    for t in e["types"]:
        types.setdefault(t["name"], t)
if events:
    idl["events"] = sorted(events, key=lambda e: e["name"])
idl["types"] = sorted(types.values(), key=lambda t: t["name"])

# Strip the crate path from local type names ("buildproof::Request" -> "Request"), like anchor-cli.
prefix = idl["metadata"]["name"] + "::"
def strip(o):
    if isinstance(o, dict):
        return {k: strip(v) for k, v in o.items()}
    if isinstance(o, list):
        return [strip(v) for v in o]
    if isinstance(o, str) and o.startswith(prefix):
        return o[len(prefix):]
    return o
idl = strip(idl)
ordered = {k: idl[k] for k in ["address", "metadata", "instructions", "accounts", "events", "errors", "types"] if k in idl}
print(json.dumps(ordered, indent=2))
