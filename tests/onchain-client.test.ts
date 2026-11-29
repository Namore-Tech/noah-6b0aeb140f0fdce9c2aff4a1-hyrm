/**
 * End-to-end: the frontend's own transaction builders (src/lib/solana/program.ts) driving the
 * COMPILED BuildProof program (contracts/target/deploy/buildproof.so) inside LiteSVM, an
 * in-process Solana VM. Accounts are decoded with the same IDL the UI uses.
 *
 * Build the program first:  cd contracts && cargo build-sbf --manifest-path programs/buildproof/Cargo.toml
 * The test is skipped when the .so is missing.
 */
import { existsSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, beforeEach } from "vitest";
import { LiteSVM } from "litesvm";
import { address, getTransactionDecoder, lamports } from "@solana/kit";
import { AnchorProvider, Program, type Idl } from "@coral-xyz/anchor";
import { Connection, Keypair, LAMPORTS_PER_SOL, PublicKey, type Transaction } from "@solana/web3.js";
import idl from "../src/lib/solana/idl/buildproof.json";
import { clip, findEscrowPda, findSubmissionPda, ix, requestIdFor, toOnchainProject } from "../src/lib/solana/program";

const SO = path.resolve(__dirname, "../contracts/target/deploy/buildproof.so");
const PROGRAM_ID = (idl as { address: string }).address;
const connection = new Connection("http://127.0.0.1:1"); // never called: every account is passed explicitly
// Decode exactly like the app: through Program (camelCase fields), not the raw IDL coder.
const coder = new Program(idl as Idl, new AnchorProvider(connection, { publicKey: PublicKey.default } as never, {})).coder.accounts;

let svm: LiteSVM;
const wallet = (kp: Keypair) => ({ publicKey: kp.publicKey, signTransaction: async <T,>(t: T) => t, signAllTransactions: async <T,>(t: T[]) => t }) as never;

function fund(kp: Keypair, sol = 10) {
  svm.airdrop(address(kp.publicKey.toBase58()), lamports(BigInt(sol * LAMPORTS_PER_SOL)));
}

/** Sign a web3.js tx built by the app and run it in LiteSVM. Returns null on success, the error text on failure. */
function send(tx: Transaction, signer: Keypair): string | null {
  tx.feePayer = signer.publicKey;
  tx.recentBlockhash = svm.latestBlockhash();
  tx.sign(signer);
  const res = svm.sendTransaction(getTransactionDecoder().decode(tx.serialize()));
  svm.expireBlockhash();
  return "err" in res && typeof res.err === "function" ? res.toString() : null;
}

function account(pk: PublicKey | string) {
  const a = svm.getAccount(address(pk.toString()));
  return a.exists ? a : null;
}
function decode(name: "request" | "escrow" | "submission", pk: PublicKey | string) {
  const a = account(pk);
  return a ? coder.decode(name, Buffer.from(a.data)) : null;
}
const balance = (pk: PublicKey) => Number(svm.getBalance(address(pk.toBase58())) ?? 0n);

function view(requestPda: string) {
  const escrow = findEscrowPda(new PublicKey(requestPda));
  return toOnchainProject(requestPda, decode("request", requestPda), decode("escrow", escrow), escrow.toBase58(), balance(escrow));
}

describe.skipIf(!existsSync(SO))("frontend client ↔ compiled BuildProof program (LiteSVM)", () => {
  let requester: Keypair, builderA: Keypair, builderB: Keypair, stranger: Keypair;
  const deadline = () => new Date(Date.now() + 7 * 86_400_000);

  beforeEach(() => {
    svm = new LiteSVM();
    svm.addProgramFromFile(address(PROGRAM_ID), SO);
    const clock = svm.getClock();
    clock.unixTimestamp = BigInt(Math.floor(Date.now() / 1000));
    svm.setClock(clock);
    [requester, builderA, builderB, stranger] = [Keypair.generate(), Keypair.generate(), Keypair.generate(), Keypair.generate()];
    [requester, builderA, builderB, stranger].forEach((k) => fund(k));
  });

  async function create(projectId = "proj-1", rewardSol = 1) {
    const r = await ix.createRequest(connection, wallet(requester), { id: projectId, title: "Treasury Pulse — DAO spend dashboard", rewardSol, deadline: deadline(), contentUri: `https://buildproof.app/projects/${projectId}` });
    expect(send(r.tx, requester)).toBeNull();
    return r;
  }

  it("runs the full demo flow: create → fund → submit → select winner → claim", async () => {
    const { request, requestId } = await create();
    expect(requestId).toBe((await requestIdFor("proj-1")).toString());
    let v = view(request);
    expect(v).toMatchObject({ status: "Open", rewardLamports: LAMPORTS_PER_SOL, fundedLamports: 0, verifiedFunded: false, requester: requester.publicKey.toBase58() });

    // fund: escrow must actually receive the reward before the UI calls it funded
    const before = balance(requester.publicKey);
    expect(send((await ix.fundRequest(connection, wallet(requester), request)).tx, requester)).toBeNull();
    v = view(request);
    expect(v).toMatchObject({ status: "Funded", fundedLamports: LAMPORTS_PER_SOL, verifiedFunded: true });
    expect(before - balance(requester.publicKey)).toBeGreaterThanOrEqual(LAMPORTS_PER_SOL);

    // two builders submit
    expect(send((await ix.submitWork(connection, wallet(builderA), request, "https://github.com/a/work")).tx, builderA)).toBeNull();
    expect(send((await ix.submitWork(connection, wallet(builderB), request, "https://github.com/b/work")).tx, builderB)).toBeNull();
    expect(view(request).submissionCount).toBe(2);
    const sub = decode("submission", findSubmissionPda(new PublicKey(request), builderA.publicKey));
    expect(sub.metadataUri).toBe("https://github.com/a/work");

    // requester selects builder A
    expect(send((await ix.selectWinner(connection, wallet(requester), request, builderA.publicKey.toBase58())).tx, requester)).toBeNull();
    v = view(request);
    expect(v).toMatchObject({ status: "Winner selected", winner: builderA.publicKey.toBase58(), verifiedFunded: true });

    // non-winner cannot claim; winner claims exactly the reward once
    expect(send((await ix.claimReward(connection, wallet(builderB), request)).tx, builderB)).toMatch(/Custom|6016|error/i);
    const aBefore = balance(builderA.publicKey);
    expect(send((await ix.claimReward(connection, wallet(builderA), request)).tx, builderA)).toBeNull();
    expect(balance(builderA.publicKey) - aBefore).toBe(LAMPORTS_PER_SOL - 5000); // reward minus the tx fee
    v = view(request);
    expect(v).toMatchObject({ status: "Paid out", fundedLamports: 0, verifiedFunded: false });
    expect(send((await ix.claimReward(connection, wallet(builderA), request)).tx, builderA)).not.toBeNull();
  });

  it("rejects unauthorized and duplicate actions sent through the app client", async () => {
    const { request } = await create();
    // stranger can't fund someone else's request (wallet ≠ requester → has_one fails)
    expect(send((await ix.fundRequest(connection, wallet(stranger), request)).tx, stranger)).not.toBeNull();
    expect(send((await ix.fundRequest(connection, wallet(requester), request)).tx, requester)).toBeNull();
    // duplicate funding
    expect(send((await ix.fundRequest(connection, wallet(requester), request)).tx, requester)).not.toBeNull();
    expect(view(request).fundedLamports).toBe(LAMPORTS_PER_SOL);
    // requester can't submit to their own request; duplicate submissions fail
    expect(send((await ix.submitWork(connection, wallet(requester), request, "https://x")).tx, requester)).not.toBeNull();
    expect(send((await ix.submitWork(connection, wallet(builderA), request, "https://a")).tx, builderA)).toBeNull();
    expect(send((await ix.submitWork(connection, wallet(builderA), request, "https://a2")).tx, builderA)).not.toBeNull();
    // only the requester selects; selecting a builder without a submission fails
    expect(send((await ix.selectWinner(connection, wallet(stranger), request, builderA.publicKey.toBase58())).tx, stranger)).not.toBeNull();
    expect(send((await ix.selectWinner(connection, wallet(requester), request, builderB.publicKey.toBase58())).tx, requester)).not.toBeNull();
    expect(send((await ix.selectWinner(connection, wallet(requester), request, builderA.publicKey.toBase58())).tx, requester)).toBeNull();
    // no cancellation after a winner is selected
    expect(send((await ix.cancelRequest(connection, wallet(requester), request)).tx, requester)).not.toBeNull();
    expect(view(request).status).toBe("Winner selected");
  });

  it("cancels and refunds a funded request with no submissions, exactly once", async () => {
    const { request } = await create("proj-2", 2);
    expect(send((await ix.fundRequest(connection, wallet(requester), request)).tx, requester)).toBeNull();
    const before = balance(requester.publicKey);
    expect(send((await ix.cancelRequest(connection, wallet(stranger), request)).tx, stranger)).not.toBeNull();
    expect(send((await ix.cancelRequest(connection, wallet(requester), request)).tx, requester)).toBeNull();
    expect(balance(requester.publicKey) - before).toBe(2 * LAMPORTS_PER_SOL - 5000);
    expect(view(request)).toMatchObject({ status: "Cancelled", fundedLamports: 0, verifiedFunded: false });
    expect(send((await ix.cancelRequest(connection, wallet(requester), request)).tx, requester)).not.toBeNull();
  });

  it("the same project id maps to distinct requests per requester; duplicates per requester fail", async () => {
    await create("same-id");
    const again = await ix.createRequest(connection, wallet(requester), { id: "same-id", title: "Again", rewardSol: 1, deadline: deadline(), contentUri: "https://x" });
    expect(send(again.tx, requester)).not.toBeNull();
    const other = await ix.createRequest(connection, wallet(stranger), { id: "same-id", title: "Other owner", rewardSol: 1, deadline: deadline(), contentUri: "https://x" });
    expect(send(other.tx, stranger)).toBeNull();
  });

  it("clips titles and URIs by UTF-8 bytes so the program's byte limits are never exceeded", async () => {
    const long = "Ünïcødé ✓ ".repeat(20);
    expect(new TextEncoder().encode(clip(long, 64)).length).toBeLessThanOrEqual(64);
    const r = await ix.createRequest(connection, wallet(requester), { id: "utf8", title: long, rewardSol: 1, deadline: deadline(), contentUri: "https://x/" + "é".repeat(300) });
    expect(send(r.tx, requester)).toBeNull();
    expect(new TextEncoder().encode(decode("request", r.request).title).length).toBeLessThanOrEqual(64);
  });
});
