/**
 * Client for the separately built BuildProof Anchor program (Devnet).
 *
 * The interface is described by ./idl/buildproof.json (a reference IDL; replace it with the
 * real program's IDL). On-chain state is ALWAYS read from the chain — nothing here trusts
 * the off-chain database for funding, winners or payouts.
 */
import { AnchorProvider, BN, Program, type Idl } from "@coral-xyz/anchor";
import type { AnchorWallet } from "@solana/wallet-adapter-react";
import { Connection, LAMPORTS_PER_SOL, PublicKey, SystemProgram, Transaction } from "@solana/web3.js";
import referenceIdl from "./idl/buildproof.json";
import { PROGRAM_ID } from "@/lib/config";

export const PROJECT_STATUS = ["Open", "Funded", "Winner selected", "Paid out", "Cancelled"] as const;

export interface OnchainProject {
  address: string;
  owner: string;
  rewardLamports: number;
  fundedLamports: number;
  deadline: Date;
  status: (typeof PROJECT_STATUS)[number] | `Unknown(${number})`;
  statusCode: number;
  winner: string | null;
  submissionCount: number;
  vault: string;
  vaultLamports: number;
  /** True only when the account records full funding AND the vault actually holds it. */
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

/** 32-byte key derived from the off-chain project ID (sha256), used as a PDA seed. */
export async function projectKeyFor(projectId: string): Promise<Uint8Array> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`buildproof:${projectId}`));
  return new Uint8Array(digest);
}

export const toHex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");

export function findProjectPda(owner: PublicKey, projectKey: Uint8Array) {
  return PublicKey.findProgramAddressSync([Buffer.from("project"), owner.toBuffer(), Buffer.from(projectKey)], programId())[0];
}
export function findVaultPda(project: PublicKey) {
  return PublicKey.findProgramAddressSync([Buffer.from("vault"), project.toBuffer()], programId())[0];
}
export function findSubmissionPda(project: PublicKey, builder: PublicKey) {
  return PublicKey.findProgramAddressSync([Buffer.from("submission"), project.toBuffer(), builder.toBuffer()], programId())[0];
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
  const idl = { ...(referenceIdl as Idl), address: programId().toBase58() } as Idl;
  return new Program(idl, provider);
}

export async function fetchOnchainProject(connection: Connection, projectPda: string): Promise<OnchainProject | null> {
  const program = getProgram(connection);
  const address = new PublicKey(projectPda);
  const acct: any = await (program.account as any).project.fetchNullable(address, "confirmed");
  if (!acct) return null;
  const vault = findVaultPda(address);
  const vaultLamports = await connection.getBalance(vault, "confirmed");
  const reward = Number(acct.rewardLamports.toString());
  const funded = Number(acct.fundedLamports.toString());
  const code = Number(acct.status);
  return {
    address: projectPda,
    owner: acct.owner.toBase58(),
    rewardLamports: reward,
    fundedLamports: funded,
    deadline: new Date(Number(acct.deadline.toString()) * 1000),
    status: PROJECT_STATUS[code] ?? (`Unknown(${code})` as const),
    statusCode: code,
    winner: acct.winner ? acct.winner.toBase58() : null,
    submissionCount: Number(acct.submissionCount),
    vault: vault.toBase58(),
    vaultLamports,
    verifiedFunded: reward > 0 && funded >= reward && vaultLamports >= funded && code !== 4,
  };
}

export const solToLamports = (sol: number) => new BN(Math.round(sol * LAMPORTS_PER_SOL));
export const lamportsToSol = (l: number) => l / LAMPORTS_PER_SOL;

/** Builders return an unsigned Transaction; the wallet adapter signs & sends it (see useOnchainTx). */
export const ix = {
  async initializeProject(connection: Connection, wallet: AnchorWallet, projectId: string, rewardSol: number, deadline: Date) {
    const key = await projectKeyFor(projectId);
    const project = findProjectPda(wallet.publicKey, key);
    const tx: Transaction = await getProgram(connection, wallet)
      .methods.initializeProject(Array.from(key), solToLamports(rewardSol), new BN(Math.floor(deadline.getTime() / 1000)))
      .accountsPartial({ owner: wallet.publicKey, project, vault: findVaultPda(project), systemProgram: SystemProgram.programId })
      .transaction();
    return { tx, project: project.toBase58(), projectKeyHex: toHex(key) };
  },
  async fundProject(connection: Connection, wallet: AnchorWallet, projectPda: string, amountSol: number) {
    const project = new PublicKey(projectPda);
    const tx: Transaction = await getProgram(connection, wallet)
      .methods.fundProject(solToLamports(amountSol))
      .accountsPartial({ funder: wallet.publicKey, project, vault: findVaultPda(project), systemProgram: SystemProgram.programId })
      .transaction();
    return { tx };
  },
  async submitWork(connection: Connection, wallet: AnchorWallet, projectPda: string, contentHash: Uint8Array, uri: string) {
    const project = new PublicKey(projectPda);
    const tx: Transaction = await getProgram(connection, wallet)
      .methods.submitWork(Array.from(contentHash), uri)
      .accountsPartial({ builder: wallet.publicKey, project, submission: findSubmissionPda(project, wallet.publicKey), systemProgram: SystemProgram.programId })
      .transaction();
    return { tx };
  },
  async selectWinner(connection: Connection, wallet: AnchorWallet, projectPda: string, winner: string) {
    const project = new PublicKey(projectPda);
    const winnerKey = new PublicKey(winner);
    const tx: Transaction = await getProgram(connection, wallet)
      .methods.selectWinner(winnerKey)
      .accountsPartial({ owner: wallet.publicKey, project, submission: findSubmissionPda(project, winnerKey) })
      .transaction();
    return { tx };
  },
  async claimReward(connection: Connection, wallet: AnchorWallet, projectPda: string) {
    const project = new PublicKey(projectPda);
    const tx: Transaction = await getProgram(connection, wallet)
      .methods.claimReward()
      .accountsPartial({ winner: wallet.publicKey, project, vault: findVaultPda(project), systemProgram: SystemProgram.programId })
      .transaction();
    return { tx };
  },
  async cancelProject(connection: Connection, wallet: AnchorWallet, projectPda: string) {
    const project = new PublicKey(projectPda);
    const tx: Transaction = await getProgram(connection, wallet)
      .methods.cancelProject()
      .accountsPartial({ owner: wallet.publicKey, project, vault: findVaultPda(project), systemProgram: SystemProgram.programId })
      .transaction();
    return { tx };
  },
};

export async function sha256Bytes(text: string): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
}

/** Map wallet / RPC / Anchor errors to something a person can act on. */
export function explainTxError(e: unknown): string {
  const msg = String((e as any)?.message ?? e ?? "Unknown error");
  if (/user rejected|rejected the request|declined/i.test(msg)) return "You rejected the request in your wallet.";
  if (/insufficient (funds|lamports)|0x1\b/i.test(msg)) return "Insufficient SOL for this transaction (including fees). Get devnet SOL from a faucet.";
  if (/blockhash not found|expired/i.test(msg)) return "The transaction expired before confirmation. Please try again.";
  const custom = msg.match(/custom program error: 0x([0-9a-f]+)/i);
  if (custom) {
    const code = parseInt(custom[1], 16);
    const err = (referenceIdl as any).errors?.find((x: any) => x.code === code);
    if (err) return `Program error ${code}: ${err.msg}`;
    return `Program error ${code}.`;
  }
  if (/AccountNotInitialized|account does not exist/i.test(msg)) return "The on-chain account does not exist yet.";
  if (/Attempt to debit an account but found no record of a prior credit/i.test(msg)) return "Your wallet has no devnet SOL. Use a devnet faucet first.";
  return msg.length > 220 ? msg.slice(0, 220) + "…" : msg;
}
