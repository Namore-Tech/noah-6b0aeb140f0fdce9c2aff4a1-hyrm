import { clusterApiUrl } from "@solana/web3.js";

/** Public, client-side configuration. Never put secrets in VITE_* variables. */
const env = import.meta.env;

export const SOLANA_CLUSTER = (env.VITE_SOLANA_CLUSTER as string | undefined) || "devnet";
export const SOLANA_RPC_URL = (env.VITE_REACT_APP_SOLANA_RPC_URL as string | undefined) || clusterApiUrl("devnet");

/** Backend API base URL. Empty → demo mode (browser-local storage, clearly labeled). */
export const API_URL = ((env.VITE_API_URL as string | undefined) || "").replace(/\/$/, "");
export const DATA_MODE: "api" | "demo" = API_URL ? "api" : "demo";

/** Deployed BuildProof Anchor program on devnet. Empty → on-chain features disabled. */
/** BuildProof escrow program (contracts/). Override with VITE_BUILDPROOF_PROGRAM_ID after deploying your own build. */
export const DEFAULT_PROGRAM_ID = "F5qCCSXiZTGX8yaWsrZNbpSudVguS86skQBS4QHg3Qd4";
export const PROGRAM_ID = (env.VITE_BUILDPROOF_PROGRAM_ID as string | undefined)?.trim() || DEFAULT_PROGRAM_ID;

export function explorerTx(sig: string) {
  return `https://explorer.solana.com/tx/${sig}?cluster=${SOLANA_CLUSTER}`;
}
export function explorerAddress(addr: string) {
  return `https://explorer.solana.com/address/${addr}?cluster=${SOLANA_CLUSTER}`;
}
