// Generates src/lib/solana/idl/buildproof.json — a REFERENCE IDL (Anchor 0.30+ spec) describing
// the interface the BuildProof frontend expects from the separately built Anchor program.
// When the real program is built, replace the JSON with `target/idl/buildproof.json` and adjust
// src/lib/solana/program.ts if names differ. Usage: node scripts/generate-reference-idl.mjs
import { createHash } from "node:crypto";
import { writeFileSync, mkdirSync } from "node:fs";

const disc = (prefix, name) => Array.from(createHash("sha256").update(`${prefix}:${name}`).digest().subarray(0, 8));
const ix = (name, accounts, args) => ({ name, discriminator: disc("global", name), accounts, args });
const acc = (name, o = {}) => ({ name, ...o });
const sys = acc("system_program", { address: "11111111111111111111111111111111" });


const idl = {
  address: "11111111111111111111111111111111",
  metadata: {
    name: "buildproof",
    version: "0.1.0",
    spec: "0.1.0",
    description: "REFERENCE interface for the BuildProof escrow program. Replace with the real program IDL.",
  },
  instructions: [
    ix(
      "initialize_project",
      [acc("owner", { writable: true, signer: true }), acc("project", { writable: true }), acc("vault", { writable: true }), sys],
      [
        { name: "project_key", type: { array: ["u8", 32] } },
        { name: "reward_lamports", type: "u64" },
        { name: "deadline", type: "i64" },
      ],
    ),
    ix("fund_project", [acc("funder", { writable: true, signer: true }), acc("project", { writable: true }), acc("vault", { writable: true }), sys], [{ name: "amount", type: "u64" }]),
    ix(
      "submit_work",
      [acc("builder", { writable: true, signer: true }), acc("project", { writable: true }), acc("submission", { writable: true }), sys],
      [
        { name: "content_hash", type: { array: ["u8", 32] } },
        { name: "uri", type: "string" },
      ],
    ),
    ix("select_winner", [acc("owner", { signer: true }), acc("project", { writable: true }), acc("submission")], [{ name: "winner", type: "pubkey" }]),
    ix("claim_reward", [acc("winner", { writable: true, signer: true }), acc("project", { writable: true }), acc("vault", { writable: true }), sys], []),
    ix("cancel_project", [acc("owner", { writable: true, signer: true }), acc("project", { writable: true }), acc("vault", { writable: true }), sys], []),
  ],
  accounts: [
    { name: "Project", discriminator: disc("account", "Project") },
    { name: "Submission", discriminator: disc("account", "Submission") },
  ],
  errors: [
    { code: 6000, name: "Unauthorized", msg: "Signer is not allowed to perform this action" },
    { code: 6001, name: "InvalidStatus", msg: "Project is not in a valid status for this action" },
    { code: 6002, name: "DeadlinePassed", msg: "The project deadline has passed" },
    { code: 6003, name: "DeadlineNotReached", msg: "The deadline has not been reached" },
    { code: 6004, name: "InsufficientFunding", msg: "Escrow is not fully funded" },
    { code: 6005, name: "AlreadyClaimed", msg: "Reward already claimed" },
    { code: 6006, name: "NotWinner", msg: "Signer is not the selected winner" },
    { code: 6007, name: "UriTooLong", msg: "Submission URI too long" },
  ],
  types: [
    {
      name: "Project",
      type: {
        kind: "struct",
        fields: [
          { name: "owner", type: "pubkey" },
          { name: "project_key", type: { array: ["u8", 32] } },
          { name: "reward_lamports", type: "u64" },
          { name: "funded_lamports", type: "u64" },
          { name: "deadline", type: "i64" },
          { name: "status", type: "u8" },
          { name: "winner", type: { option: "pubkey" } },
          { name: "submission_count", type: "u32" },
          { name: "bump", type: "u8" },
          { name: "vault_bump", type: "u8" },
        ],
      },
    },
    {
      name: "Submission",
      type: {
        kind: "struct",
        fields: [
          { name: "project", type: "pubkey" },
          { name: "builder", type: "pubkey" },
          { name: "content_hash", type: { array: ["u8", 32] } },
          { name: "uri", type: "string" },
          { name: "created_at", type: "i64" },
          { name: "bump", type: "u8" },
        ],
      },
    },
  ],
};

mkdirSync("src/lib/solana/idl", { recursive: true });
writeFileSync("src/lib/solana/idl/buildproof.json", JSON.stringify(idl, null, 2) + "\n");
console.log("wrote src/lib/solana/idl/buildproof.json");
