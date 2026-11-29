import { useEffect, useState } from "react";
import { useConnection } from "@solana/wallet-adapter-react";
import { PublicKey } from "@solana/web3.js";
import { CheckCircle2, CircleAlert, Copy, ExternalLink, Loader2 } from "lucide-react";
import { PROGRAM_ID, SOLANA_CLUSTER, explorerAddress } from "@/lib/config";
import { cn } from "@/lib/utils";

export type ProgramStatus = { state: "checking" } | { state: "deployed"; upgradeable: boolean } | { state: "not_deployed" } | { state: "error"; message: string };

/** Reads the escrow program account from Solana: is it there and executable? */
export function useProgramStatus(): ProgramStatus {
  const { connection } = useConnection();
  const [s, setS] = useState<ProgramStatus>({ state: "checking" });
  useEffect(() => {
    let alive = true;
    let key: PublicKey;
    try {
      key = new PublicKey(PROGRAM_ID);
    } catch {
      setS({ state: "error", message: "Not a valid address" });
      return;
    }
    connection
      .getAccountInfo(key)
      .then((info) => alive && setS(info?.executable ? { state: "deployed", upgradeable: info.owner.toBase58().startsWith("BPFLoaderUpgradeab") } : { state: "not_deployed" }))
      .catch((e) => alive && setS({ state: "error", message: e?.message ?? "RPC error" }));
    return () => {
      alive = false;
    };
  }, [connection]);
  return s;
}

const INSTRUCTIONS = ["create_request", "fund_request", "submit_work", "revise_submission", "select_winner", "claim_reward", "cancel_request"];

/** The escrow smart contract: address, network, live deployment status and what it does. */
export function ProgramCard({ compact }: { compact?: boolean }) {
  const status = useProgramStatus();
  const [copied, setCopied] = useState(false);
  const badge =
    status.state === "deployed"
      ? { icon: CheckCircle2, cls: "text-ok", text: `Deployed on ${SOLANA_CLUSTER}` }
      : status.state === "not_deployed"
        ? { icon: CircleAlert, cls: "text-warn", text: `Not deployed on ${SOLANA_CLUSTER} yet` }
        : status.state === "error"
          ? { icon: CircleAlert, cls: "text-warn", text: `Couldn't check: ${status.message}` }
          : { icon: Loader2, cls: "text-muted-foreground", text: "Checking Solana…" };
  return (
    <section className="panel rounded-2xl p-4" aria-labelledby="program-title">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="program-title" className="text-base font-medium">
          Escrow smart contract
        </h2>
        <span className={cn("inline-flex items-center gap-1.5 text-xs", badge.cls)}>
          <badge.icon className={cn("h-3.5 w-3.5", status.state === "checking" && "animate-spin")} aria-hidden />
          {badge.text}
        </span>
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <span className="text-xs text-muted-foreground">Program address</span>
        <code className="break-all font-mono text-[13px]">{PROGRAM_ID}</code>
        <button
          type="button"
          className="inline-flex h-6 w-6 items-center justify-center rounded text-muted-foreground hover:bg-foreground/[0.06] hover:text-foreground"
          aria-label="Copy program address"
          onClick={() => {
            void navigator.clipboard?.writeText(PROGRAM_ID);
            setCopied(true);
            setTimeout(() => setCopied(false), 1500);
          }}
        >
          <Copy className="h-3.5 w-3.5" />
        </button>
        {copied && <span className="text-xs text-muted-foreground">Copied</span>}
        <a href={explorerAddress(PROGRAM_ID)} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-xs text-brand hover:underline">
          Explorer <ExternalLink className="h-3 w-3" />
        </a>
      </div>
      {!compact && (
        <p className="mt-2 text-sm text-muted-foreground">
          Anchor program that holds each project's reward in a program-owned escrow account and pays the selected winner. Instructions:{" "}
          {INSTRUCTIONS.map((i, n) => (
            <span key={i}>
              <code className="font-mono text-xs text-foreground">{i}</code>
              {n < INSTRUCTIONS.length - 1 ? ", " : ""}
            </span>
          ))}
        </p>
      )}
      {status.state === "not_deployed" && <p className="mt-2 text-xs text-muted-foreground">Escrow actions start working once this address is deployed. See contracts/README.md</p>}
    </section>
  );
}
