import { useCallback, useState } from "react";
import { useConnection, useWallet } from "@solana/wallet-adapter-react";
import type { Transaction } from "@solana/web3.js";
import { explainTxError } from "./program";

export type TxPhase = "idle" | "building" | "awaiting_signature" | "submitted" | "confirmed" | "failed";

export interface TxState {
  phase: TxPhase;
  signature?: string;
  error?: string;
}

/**
 * Real transaction lifecycle: build → wallet signature prompt → submitted (signature known)
 * → confirmed (RPC "confirmed" commitment) or failed. Nothing is reported as success
 * before the network confirms it.
 */
export function useOnchainTx() {
  const { connection } = useConnection();
  const { sendTransaction, publicKey } = useWallet();
  const [state, setState] = useState<TxState>({ phase: "idle" });

  const run = useCallback(
    async (build: () => Promise<Transaction>): Promise<string | null> => {
      if (!publicKey) {
        setState({ phase: "failed", error: "Connect a wallet first." });
        return null;
      }
      let signature: string | undefined;
      try {
        setState({ phase: "building" });
        const tx = await build();
        const latest = await connection.getLatestBlockhash("confirmed");
        tx.feePayer = publicKey;
        tx.recentBlockhash = latest.blockhash;
        setState({ phase: "awaiting_signature" });
        signature = await sendTransaction(tx, connection, { preflightCommitment: "confirmed" });
        setState({ phase: "submitted", signature });
        const res = await connection.confirmTransaction({ signature, ...latest }, "confirmed");
        if (res.value.err) throw new Error(`Transaction failed on-chain: ${JSON.stringify(res.value.err)}`);
        setState({ phase: "confirmed", signature });
        return signature;
      } catch (e) {
        setState({ phase: "failed", signature, error: explainTxError(e) });
        return null;
      }
    },
    [connection, publicKey, sendTransaction],
  );

  const reset = useCallback(() => setState({ phase: "idle" }), []);
  return { state, run, reset };
}
