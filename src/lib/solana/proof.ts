import { useEffect, useState } from "react";
import { useConnection, useWallet } from "@solana/wallet-adapter-react";
import { LAMPORTS_PER_SOL, PublicKey, Transaction, TransactionInstruction, type Connection, type ParsedTransactionWithMeta } from "@solana/web3.js";
import { MEMO_PREFIX } from "@shared/market";

/**
 * On-chain proof for the startup market. Everything here reads Solana directly from the
 * browser, so a company's claims can be checked without trusting BuildProof's database.
 */

export const MEMO_PROGRAM_ID = new PublicKey("MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr");
/** Circle's devnet USDC mint. */
export const DEVNET_USDC_MINT = new PublicKey("4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU");

export function toPublicKey(address?: string | null): PublicKey | null {
  if (!address) return null;
  try {
    return new PublicKey(address);
  } catch {
    return null;
  }
}

type Load<T> = { status: "idle" | "loading" | "ok" | "error"; data?: T; error?: string };

/** Live SOL and devnet-USDC balance of a company treasury. Refreshes every 30 s. */
export function useTreasury(address?: string | null, enabled = true) {
  const { connection } = useConnection();
  const [state, setState] = useState<Load<{ sol: number; usdc: number }>>({ status: "idle" });
  useEffect(() => {
    const key = toPublicKey(address);
    if (!enabled || !key) {
      setState({ status: "idle" });
      return;
    }
    let alive = true;
    const load = async () => {
      try {
        const [lamports, tokens] = await Promise.all([connection.getBalance(key), connection.getParsedTokenAccountsByOwner(key, { mint: DEVNET_USDC_MINT })]);
        const usdc = tokens.value.reduce((a, t) => a + Number(t.account.data.parsed?.info?.tokenAmount?.uiAmount ?? 0), 0);
        if (alive) setState({ status: "ok", data: { sol: lamports / LAMPORTS_PER_SOL, usdc } });
      } catch (e: any) {
        if (alive) setState({ status: "error", error: e?.message ?? "RPC error" });
      }
    };
    setState((s) => ({ ...s, status: s.data ? "ok" : "loading" }));
    load();
    const t = setInterval(load, 30_000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [connection, address, enabled]);
  return state;
}

export type TxCheck =
  | { status: "loading" }
  | { status: "verified"; slot: number; blockTime: number | null; detail: string }
  | { status: "mismatch"; detail: string }
  | { status: "not_found" }
  | { status: "failed"; detail: string }
  | { status: "error"; detail: string };

const cache = new Map<string, Promise<ParsedTransactionWithMeta | null>>();
function getTx(connection: Connection, signature: string) {
  if (!cache.has(signature)) {
    const p = connection.getParsedTransaction(signature, { maxSupportedTransactionVersion: 0, commitment: "confirmed" });
    p.catch(() => cache.delete(signature));
    cache.set(signature, p);
  }
  return cache.get(signature)!;
}

function memosOf(tx: ParsedTransactionWithMeta): string[] {
  const out: string[] = [];
  for (const ix of tx.transaction.message.instructions) {
    if (ix.programId.equals(MEMO_PROGRAM_ID) && "parsed" in ix && typeof ix.parsed === "string") out.push(ix.parsed);
  }
  return out;
}

/** Balance change of `owner` in this tx: SOL plus devnet USDC. */
function changeFor(tx: ParsedTransactionWithMeta, owner: PublicKey) {
  const keys = tx.transaction.message.accountKeys.map((k) => k.pubkey.toBase58());
  const i = keys.indexOf(owner.toBase58());
  const sol = i >= 0 && tx.meta ? (tx.meta.postBalances[i] - tx.meta.preBalances[i]) / LAMPORTS_PER_SOL : 0;
  const tok = (list: { owner?: string; mint: string; uiTokenAmount: { uiAmount: number | null } }[] | null | undefined) =>
    (list ?? []).filter((b) => b.owner === owner.toBase58() && b.mint === DEVNET_USDC_MINT.toBase58()).reduce((a, b) => a + Number(b.uiTokenAmount.uiAmount ?? 0), 0);
  const usdc = tok(tx.meta?.postTokenBalances) - tok(tx.meta?.preTokenBalances);
  return { involved: i >= 0 || usdc !== 0, sol, usdc };
}

/**
 * Checks a recorded payment against the chain: the transaction exists, succeeded, and moved
 * funds in or out of the company treasury in the recorded direction.
 */
export function usePaymentCheck(signature: string, treasury?: string, direction?: "in" | "out", skip = false): TxCheck | null {
  const { connection } = useConnection();
  const [res, setRes] = useState<TxCheck | null>(null);
  useEffect(() => {
    if (skip) {
      setRes(null);
      return;
    }
    const owner = toPublicKey(treasury);
    if (!owner) {
      setRes({ status: "error", detail: "No valid treasury wallet set" });
      return;
    }
    let alive = true;
    setRes({ status: "loading" });
    getTx(connection, signature)
      .then((tx) => {
        if (!alive) return;
        if (!tx) return setRes({ status: "not_found" });
        if (tx.meta?.err) return setRes({ status: "failed", detail: "The transaction failed on-chain" });
        const c = changeFor(tx, owner);
        if (!c.involved) return setRes({ status: "mismatch", detail: "This transaction doesn't touch the company treasury" });
        const net = c.usdc !== 0 ? `${c.usdc > 0 ? "+" : ""}${c.usdc.toLocaleString("en-US")} USDC` : `${c.sol > 0 ? "+" : ""}${c.sol.toFixed(4)} SOL`;
        const sign = c.usdc !== 0 ? c.usdc : c.sol;
        if (direction && ((direction === "in" && sign < 0) || (direction === "out" && sign > 0))) return setRes({ status: "mismatch", detail: `Treasury changed ${net}, which doesn't match the recorded direction` });
        setRes({ status: "verified", slot: tx.slot, blockTime: tx.blockTime ?? null, detail: `Treasury ${net}` });
      })
      .catch((e) => alive && setRes({ status: "error", detail: e?.message ?? "RPC error" }));
    return () => {
      alive = false;
    };
  }, [connection, signature, treasury, direction, skip]);
  return res;
}

/** Checks that a report's anchor transaction carries the memo with the report's SHA-256. */
export function useAnchorCheck(signature: string | undefined, sha256: string, skip = false): TxCheck | null {
  const { connection } = useConnection();
  const [res, setRes] = useState<TxCheck | null>(null);
  useEffect(() => {
    if (!signature || skip) {
      setRes(null);
      return;
    }
    let alive = true;
    setRes({ status: "loading" });
    getTx(connection, signature)
      .then((tx) => {
        if (!alive) return;
        if (!tx) return setRes({ status: "not_found" });
        if (tx.meta?.err) return setRes({ status: "failed", detail: "The transaction failed on-chain" });
        const ok = memosOf(tx).some((m) => m.trim() === `${MEMO_PREFIX}${sha256}`);
        setRes(ok ? { status: "verified", slot: tx.slot, blockTime: tx.blockTime ?? null, detail: "Memo matches this report's SHA-256" } : { status: "mismatch", detail: "The memo doesn't match this report's hash" });
      })
      .catch((e) => alive && setRes({ status: "error", detail: e?.message ?? "RPC error" }));
    return () => {
      alive = false;
    };
  }, [connection, signature, sha256, skip]);
  return res;
}

/** Sends a Memo transaction holding the report hash, signed by the founder's wallet. */
export function useAnchorReport() {
  const { connection } = useConnection();
  const { publicKey, sendTransaction } = useWallet();
  return async (sha256: string) => {
    if (!publicKey) throw new Error("Connect your wallet first");
    const tx = new Transaction().add(new TransactionInstruction({ programId: MEMO_PROGRAM_ID, keys: [{ pubkey: publicKey, isSigner: true, isWritable: false }], data: new TextEncoder().encode(`${MEMO_PREFIX}${sha256}`) as any }));
    const latest = await connection.getLatestBlockhash("confirmed");
    tx.recentBlockhash = latest.blockhash;
    tx.feePayer = publicKey;
    const signature = await sendTransaction(tx, connection);
    await connection.confirmTransaction({ signature, ...latest }, "confirmed");
    return signature;
  };
}
