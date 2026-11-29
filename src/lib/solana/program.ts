/**
 * Client for the BuildProof Anchor program (contracts/programs/buildproof, Devnet).
 *
 * The IDL in ./idl/buildproof.json is generated from that program (contracts/target/idl).
 * On-chain state is ALWAYS read from the chain — nothing here trusts the off-chain database
 * for funding, winners or payouts.
 *
 * PDAs:  request    = ["request", requester, request_id u64 LE]
 *        escrow     = ["escrow", request]
 *        submission = ["submission", request, builder]
 */
import { AnchorProvider, BN, Program, type Idl } from "@coral-xyz/anchor";
import type { AnchorWallet } from "@solana/wallet-adapter-react";
import { Connection, LAMPORTS_PER_SOL, PublicKey, SystemProgram, Transaction } from "@solana/web3.js";
import idlJson from "./idl/buildproof.json";
import { PROGRAM_ID } from "@/lib/config";

export const REQUEST_STATUS = ["Open", "Funded", "Winner selected", "Paid out", "Cancelled"] as const;
const STATUS_KEYS = ["open", "funded", "winnerSelected", "completed", "cancelled"];

export interface OnchainProject {
  address: string;
  requester: string;
  requestId: string;
  rewardLamports: number;
  fundedLamports: number;
  deadline: Date;
  status: (typeof REQUEST_STATUS)[number];
  statusCode: number;
  winner: string | null;
  submissionCount: number;
  vault: string;
  vaultLamports: number;
  /** True only when the escrow account records the full reward AND actually holds the lamports. */
  verifiedFunded: boolean;
}

export function isProgramConfigured() {
  if (!PROGRAM_ID) return false;
  try {
    new PublicKey(PROGRAM_ID);
    return true;
  } catch {
    return false;
  }
}

export function programId(): PublicKey {
  if (!isProgramConfigured()) throw new Error("VITE_BUILDPROOF_PROGRAM_ID is not set to a valid program address");
  return new PublicKey(PROGRAM_ID);
}

/** Deterministic u64 request id from the off-chain project id (first 8 bytes of sha256). */
export async function requestIdFor(projectId: string): Promise<BN> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`buildproof:${projectId}`)));
  return new BN(digest.slice(0, 8), "le");
}

const u64le = (n: BN) => n.toArrayLike(Buffer, "le", 8);

export function findRequestPda(requester: PublicKey, requestId: BN) {
  return PublicKey.findProgramAddressSync([Buffer.from("request"), requester.toBuffer(), u64le(requestId)], programId())[0];
}
export function findEscrowPda(request: PublicKey) {
  return PublicKey.findProgramAddressSync([Buffer.from("escrow"), request.toBuffer()], programId())[0];
}
export function findSubmissionPda(request: PublicKey, builder: PublicKey) {
  return PublicKey.findProgramAddressSync([Buffer.from("submission"), request.toBuffer(), builder.toBuffer()], programId())[0];
}

function getProgram(connection: Connection, wallet?: AnchorWallet): Program {
  const readOnlyWallet = {
    publicKey: PublicKey.default,
    signTransaction: async () => {
      throw new Error("Read-only");
    },
    signAllTransactions: async () => {
      throw new Error("Read-only");
    },
  } as unknown as AnchorWallet;
  const provider = new AnchorProvider(connection, wallet ?? readOnlyWallet, { commitment: "confirmed" });
  return new Program({ ...(idlJson as Idl), address: programId().toBase58() } as Idl, provider);
}

function statusIndex(s: Record<string, unknown>): number {
  const key = Object.keys(s ?? {})[0];
  const i = STATUS_KEYS.indexOf(key);
  return i < 0 ? 0 : i;
}

/** Pure mapping from decoded accounts to what the UI shows. Exported for tests. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function toOnchainProject(address: string, req: any, escrow: any | null, vault: string, vaultLamports: number): OnchainProject {
  const reward = Number(req.rewardLamports.toString());
  const funded = escrow ? Number(escrow.amount.toString()) : 0;
  const code = statusIndex(req.status);
  return {
    address,
    requester: req.requester.toBase58(),
    requestId: req.requestId.toString(),
    rewardLamports: reward,
    fundedLamports: funded,
    deadline: new Date(Number(req.deadline.toString()) * 1000),
    status: REQUEST_STATUS[code],
    statusCode: code,
    winner: req.winner ? req.winner.toBase58() : null,
    submissionCount: Number(req.submissionCount),
    vault,
    vaultLamports,
    // Funded only if the program says so (Funded/WinnerSelected), the escrow records the full reward,
    // and the escrow account really holds those lamports.
    verifiedFunded: (code === 1 || code === 2) && reward > 0 && funded >= reward && vaultLamports >= funded,
  };
}

export async function fetchOnchainProject(connection: Connection, requestPda: string): Promise<OnchainProject | null> {
  const program = getProgram(connection);
  const address = new PublicKey(requestPda);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const acc = program.account as any;
  const req = await acc.request.fetchNullable(address, "confirmed");
  if (!req) return null;
  const vault = findEscrowPda(address);
  const [escrow, vaultLamports] = await Promise.all([acc.escrow.fetchNullable(vault, "confirmed"), connection.getBalance(vault, "confirmed")]);
  return toOnchainProject(requestPda, req, escrow, vault.toBase58(), vaultLamports);
}

export const solToLamports = (sol: number) => new BN(Math.round(sol * LAMPORTS_PER_SOL));
export const lamportsToSol = (l: number) => l / LAMPORTS_PER_SOL;

/** Trim to at most n UTF-8 bytes (the program limits lengths in bytes), never splitting a character. */
export function clip(s: string, n: number): string {
  const enc = new TextEncoder();
  if (enc.encode(s).length <= n) return s;
  let out = "";
  for (const ch of s) {
    if (enc.encode(out + ch).length > n) break;
    out += ch;
  }
  return out;
}

/** Builders return an unsigned Transaction; the wallet adapter signs & sends it (see useOnchainTx). */
export const ix = {
  async createRequest(connection: Connection, wallet: AnchorWallet, p: { id: string; title: string; rewardSol: number; deadline: Date; contentUri: string }) {
    const requestId = await requestIdFor(p.id);
    const request = findRequestPda(wallet.publicKey, requestId);
    const tx: Transaction = await getProgram(connection, wallet)
      .methods.createRequest(requestId, clip(p.title, 64), clip(p.contentUri, 200), clip(`buildproof:${p.id}`, 200), solToLamports(p.rewardSol), new BN(Math.floor(p.deadline.getTime() / 1000)))
      .accountsPartial({ requester: wallet.publicKey, request, escrow: findEscrowPda(request), systemProgram: SystemProgram.programId })
      .transaction();
    return { tx, request: request.toBase58(), requestId: requestId.toString() };
  },
  async fundRequest(connection: Connection, wallet: AnchorWallet, requestPda: string) {
    const request = new PublicKey(requestPda);
    const tx: Transaction = await getProgram(connection, wallet)
      .methods.fundRequest()
      .accountsPartial({ requester: wallet.publicKey, request, escrow: findEscrowPda(request), systemProgram: SystemProgram.programId })
      .transaction();
    return { tx };
  },
  async submitWork(connection: Connection, wallet: AnchorWallet, requestPda: string, metadataUri: string) {
    const request = new PublicKey(requestPda);
    const tx: Transaction = await getProgram(connection, wallet)
      .methods.submitWork(clip(metadataUri, 200))
      .accountsPartial({ builder: wallet.publicKey, request, submission: findSubmissionPda(request, wallet.publicKey), systemProgram: SystemProgram.programId })
      .transaction();
    return { tx };
  },
  async selectWinner(connection: Connection, wallet: AnchorWallet, requestPda: string, builder: string) {
    const request = new PublicKey(requestPda);
    const tx: Transaction = await getProgram(connection, wallet)
      .methods.selectWinner()
      .accountsPartial({ requester: wallet.publicKey, request, submission: findSubmissionPda(request, new PublicKey(builder)), escrow: findEscrowPda(request) })
      .transaction();
    return { tx };
  },
  async claimReward(connection: Connection, wallet: AnchorWallet, requestPda: string) {
    const request = new PublicKey(requestPda);
    const tx: Transaction = await getProgram(connection, wallet)
      .methods.claimReward()
      .accountsPartial({ winner: wallet.publicKey, request, escrow: findEscrowPda(request) })
      .transaction();
    return { tx };
  },
  async cancelRequest(connection: Connection, wallet: AnchorWallet, requestPda: string) {
    const request = new PublicKey(requestPda);
    const tx: Transaction = await getProgram(connection, wallet)
      .methods.cancelRequest()
      .accountsPartial({ requester: wallet.publicKey, request, escrow: findEscrowPda(request) })
      .transaction();
    return { tx };
  },
};

/** Map wallet / RPC / Anchor errors to something a person can act on. */
export function explainTxError(e: unknown): string {
  const msg = String((e as { message?: string })?.message ?? e ?? "Unknown error");
  if (/user rejected|rejected the request|declined/i.test(msg)) return "You rejected the request in your wallet.";
  if (/insufficient (funds|lamports)|0x1\b/i.test(msg)) return "Not enough SOL for this transaction (including fees). Get devnet SOL from a faucet.";
  if (/blockhash not found|expired/i.test(msg)) return "The transaction expired before confirmation. Please try again.";
  const custom = msg.match(/custom program error: 0x([0-9a-f]+)/i);
  if (custom) {
    const code = parseInt(custom[1], 16);
    const err = (idlJson as { errors?: { code: number; msg: string }[] }).errors?.find((x) => x.code === code);
    if (err) return `${err.msg} (error ${code})`;
    if (code === 2006) return "Account address doesn't match the expected PDA (error 2006).";
    return `Program error ${code}.`;
  }
  if (/AccountNotInitialized|account does not exist/i.test(msg)) return "The on-chain account does not exist yet.";
  if (/Attempt to debit an account but found no record of a prior credit/i.test(msg)) return "Your wallet has no devnet SOL. Use a devnet faucet first.";
  return msg.length > 220 ? msg.slice(0, 220) + "…" : msg;
}
