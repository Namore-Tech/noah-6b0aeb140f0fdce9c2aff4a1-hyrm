import { useCallback, useEffect, useState } from "react";
import { useAnchorWallet, useConnection, useWallet } from "@solana/wallet-adapter-react";
import { useWalletModal } from "@solana/wallet-adapter-react-ui";
import { AlertTriangle, CheckCircle2, Loader2, RefreshCw, ShieldCheck, ShieldAlert, Wallet, Coins, Trophy, Upload, Undo2 } from "lucide-react";
import type { OnchainTxKind, Project, PublicState } from "@shared/types";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useData } from "@/lib/data/DataProvider";
import { fetchOnchainProject, isProgramConfigured, ix, lamportsToSol, type OnchainProject } from "@/lib/solana/program";
import { useOnchainTx, type TxState } from "@/lib/solana/useOnchainTx";
import { AddressLink, InfoTip, ProvenanceBadge, TxLink } from "../primitives";
import { useConfirm } from "../ConfirmDialog";
import { PROGRAM_ID, SOLANA_CLUSTER } from "@/lib/config";
import { ProgramCard } from "@/components/bp/ProgramCard";
import { myMembership, profileById, submissionsOf, timeAgo } from "@/lib/selectors";

export function useOnchainProject(project: Project) {
  const { connection } = useConnection();
  const [data, setData] = useState<OnchainProject | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pda = project.onchain?.projectPda;

  const refetch = useCallback(async () => {
    if (!pda || !isProgramConfigured()) return;
    setLoading(true);
    try {
      setData(await fetchOnchainProject(connection, pda));
      setError(null);
    } catch (e) {
      setError((e as Error)?.message ?? "Could not read on-chain account");
    } finally {
      setLoading(false);
    }
  }, [connection, pda]);

  useEffect(() => {
    refetch();
  }, [refetch]);
  return { data, loading, error, refetch, linked: !!pda, configured: isProgramConfigured() };
}

const PHASE_TEXT: Record<TxState["phase"], string> = {
  idle: "",
  building: "Preparing…",
  awaiting_signature: "Approve in your wallet",
  submitted: "Confirming on Solana…",
  confirmed: "Confirmed",
  failed: "Transaction failed",
};

export function TxStatus({ state, onReset }: { state: TxState; onReset?: () => void }) {
  if (state.phase === "idle") return null;
  const busy = ["building", "awaiting_signature", "submitted"].includes(state.phase);
  const tone = state.phase === "failed" ? "bg-destructive/10 text-destructive" : state.phase === "confirmed" ? "bg-chain/10 text-chain" : "bg-foreground/[0.05]";
  return (
    <div role="status" aria-live="polite" className={`mt-4 rounded-xl px-3.5 py-2.5 text-sm ${tone}`}>
      <div className="flex flex-wrap items-center gap-2">
        {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : state.phase === "confirmed" ? <CheckCircle2 className="h-4 w-4" /> : <AlertTriangle className="h-4 w-4" />}
        <span className="font-medium">{PHASE_TEXT[state.phase]}</span>
        {state.signature && <TxLink sig={state.signature}>Explorer</TxLink>}
        {!busy && onReset && (
          <button className="ml-auto text-xs opacity-70 hover:opacity-100" onClick={onReset}>
            Dismiss
          </button>
        )}
      </div>
      {state.error && <p className="mt-1 text-foreground/80">{state.error}</p>}
    </div>
  );
}

export function OnchainPanel({ project, state }: { project: Project; state: PublicState }) {
  const { connection } = useConnection();
  const anchorWallet = useAnchorWallet();
  const { publicKey } = useWallet();
  const { setVisible } = useWalletModal();
  const { actorId, run, mode } = useData();
  const { confirm } = useConfirm();
  const chain = useOnchainProject(project);
  const tx = useOnchainTx();
  const wallet = publicKey?.toBase58() ?? null;
  const [winnerSub, setWinnerSub] = useState("");
  const [mySub, setMySub] = useState("");

  const walletIsActor = !!wallet && wallet === actorId;
  const isOwnerWallet = !!wallet && wallet === project.ownerId;
  const subs = submissionsOf(state, project.id);
  const membership = myMembership(state, project.id, actorId);
  const offchainWinner = subs.find((s) => s.status === "winner");
  const records = state.txRecords.filter((t) => t.projectId === project.id);
  const busy = ["building", "awaiting_signature", "submitted"].includes(tx.state.phase);
  const c = chain.data;
  const pda = project.onchain?.projectPda;

  async function record(kind: OnchainTxKind, signature: string) {
    await run("recordOnchainTx", { projectId: project.id, kind, signature, cluster: SOLANA_CLUSTER }, { silent: true });
  }

  async function createRequest() {
    if (!anchorWallet) return;
    let meta: { request: string; requestId: string } | null = null;
    const sig = await tx.run(async () => {
      const r = await ix.createRequest(connection, anchorWallet, {
        id: project.id,
        title: project.title,
        rewardSol: project.plannedRewardSol,
        deadline: new Date(project.deadline),
        contentUri: `${window.location.origin}/projects/${project.id}`,
      });
      meta = { request: r.request, requestId: r.requestId };
      return r.tx;
    });
    if (sig && meta) {
      const m = meta as { request: string; requestId: string };
      await run("attachOnchain", { projectId: project.id, programId: PROGRAM_ID, projectPda: m.request, requestId: m.requestId, initTx: sig }, { success: "On-chain request created" });
      await record("create_request", sig);
      setTimeout(chain.refetch, 500);
    }
  }

  async function act(kind: OnchainTxKind, build: () => Promise<{ tx: import("@solana/web3.js").Transaction }>) {
    const sig = await tx.run(async () => (await build()).tx);
    if (sig) {
      await record(kind, sig);
      await chain.refetch();
    }
  }

  const fundedPct = c && c.rewardLamports ? Math.min(100, (c.fundedLamports / c.rewardLamports) * 100) : 0;

  return (
    <section aria-labelledby="chain-title" className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <h2 id="chain-title" className="text-lg font-medium">
            Funding
          </h2>
          <InfoTip>Rewards are escrowed by the BuildProof program on Solana {SOLANA_CLUSTER}. A reward counts as funded only when the escrow account records it and holds the lamports.</InfoTip>
        </div>
        {pda && chain.configured && (
          <Button variant="ghost" size="sm" onClick={chain.refetch} disabled={chain.loading} className="gap-1.5">
            <RefreshCw className={`h-3.5 w-3.5 ${chain.loading ? "animate-spin" : ""}`} /> Refresh
          </Button>
        )}
      </div>

      <div className="grid gap-4 md:grid-cols-[1fr_1.4fr]">
        <div className="panel rounded-2xl p-4">
          <div className="flex items-center justify-between">
            <span className="label">Planned reward</span>
            <ProvenanceBadge kind="offchain" />
          </div>
          <p className="mt-3 text-3xl font-medium tracking-tight">{project.plannedRewardSol} SOL</p>
          <p className="mt-1 text-xs text-muted-foreground">Owner's stated intent, not proof of funding</p>
        </div>

        <div className={`panel rounded-2xl p-4 ${c?.verifiedFunded ? "ring-1 ring-inset ring-chain/30" : ""}`}>
          <div className="flex items-center justify-between">
            <span className="label">Escrow</span>
            <ProvenanceBadge kind="onchain" />
          </div>
          {!chain.configured ? (
            <p className="mt-3 text-sm text-muted-foreground">
              On-chain escrow isn't configured. Set <code className="font-mono text-xs">VITE_BUILDPROOF_PROGRAM_ID</code>.
            </p>
          ) : !pda ? (
            <p className="mt-3 text-sm text-muted-foreground">No escrow yet, so the reward is unfunded</p>
          ) : chain.loading && !c ? (
            <p className="mt-3 flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" /> Reading from chain…
            </p>
          ) : chain.error ? (
            <p className="mt-3 text-sm text-destructive">Couldn't read the account: {chain.error}</p>
          ) : !c ? (
            <p className="mt-3 text-sm text-muted-foreground">
              No account at <AddressLink address={pda} /> yet.
            </p>
          ) : (
            <>
              <div className="mt-3 flex items-baseline gap-2">
                <span className="text-3xl font-medium tracking-tight">{lamportsToSol(c.fundedLamports)}</span>
                <span className="text-muted-foreground">/ {lamportsToSol(c.rewardLamports)} SOL</span>
                <span className={`ml-auto inline-flex items-center gap-1 text-xs font-medium ${c.verifiedFunded ? "text-chain" : "text-muted-foreground"}`}>
                  {c.verifiedFunded ? <ShieldCheck className="h-4 w-4" /> : <ShieldAlert className="h-4 w-4" />}
                  {c.verifiedFunded ? "Verified" : c.status}
                </span>
              </div>
              <div className="lane-track mt-3">
                <div className="h-full rounded-full bg-chain transition-[width] duration-700 ease-smooth" style={{ width: `${Math.max(2, fundedPct)}%` }} />
              </div>
              <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-1.5 text-xs">
                <dt className="text-muted-foreground">Status</dt>
                <dd>{c.status}</dd>
                <dt className="text-muted-foreground">Winner</dt>
                <dd>{c.winner ? <AddressLink address={c.winner} /> : "—"}</dd>
                <dt className="text-muted-foreground">Submissions</dt>
                <dd>{c.submissionCount}</dd>
                <dt className="text-muted-foreground">Request · Escrow</dt>
                <dd className="flex gap-2">
                  <AddressLink address={c.address} />
                  <AddressLink address={c.vault} />
                </dd>
              </dl>
            </>
          )}
        </div>
      </div>

      {c && offchainWinner && !c.winner && <Warn>Winner chosen in the app but not on-chain yet. Payouts follow the on-chain choice.</Warn>}
      {c && c.winner && offchainWinner && profileById(state, offchainWinner.submitterId)?.wallet && profileById(state, offchainWinner.submitterId)?.wallet !== c.winner && (
        <Warn>The on-chain winner differs from the app's. On-chain decides payouts.</Warn>
      )}

      {chain.configured && (
        <div className="panel rounded-2xl p-4">
          {!wallet ? (
            <div className="flex flex-wrap items-center gap-3 text-sm text-muted-foreground">
              <Wallet className="h-4 w-4" /> Connect a wallet to sign on-chain actions.
              <Button size="sm" variant="outline" onClick={() => setVisible(true)} className="ml-auto">
                Connect wallet
              </Button>
            </div>
          ) : !walletIsActor ? (
            <p className="text-sm text-muted-foreground">
              {mode === "demo" && actorId?.startsWith("demo:") ? "Demo personas have no wallet. Choose “My connected wallet” in the Demo menu and use a project you published." : "Sign in with this wallet to act on-chain."}
            </p>
          ) : (
            <div className="flex flex-wrap items-end gap-3">
              {!pda && isOwnerWallet && (
                <Button onClick={createRequest} disabled={busy || project.plannedRewardSol < 0.001} className="gap-1.5">
                  <Coins className="h-4 w-4" /> Create on-chain request
                </Button>
              )}
              {!pda && !isOwnerWallet && <p className="text-sm text-muted-foreground">Only the owner can open escrow</p>}

              {c && isOwnerWallet && c.statusCode === 0 && (
                <Button onClick={() => act("fund_request", () => ix.fundRequest(connection, anchorWallet!, c.address))} disabled={busy} className="gap-1.5">
                  <Coins className="h-4 w-4" /> Fund {lamportsToSol(c.rewardLamports)} SOL
                </Button>
              )}

              {c && isOwnerWallet && c.statusCode === 1 && (
                <>
                  <Select value={winnerSub} onValueChange={setWinnerSub}>
                    <SelectTrigger className="w-64" aria-label="Winning submission">
                      <SelectValue placeholder="Choose winning submission" />
                    </SelectTrigger>
                    <SelectContent>
                      {subs.map((s) => {
                        const w = profileById(state, s.submitterId)?.wallet;
                        return (
                          <SelectItem key={s.id} value={s.id} disabled={!w}>
                            {s.title} · {profileById(state, s.submitterId)?.displayName}
                            {!w ? " (no wallet)" : ""}
                          </SelectItem>
                        );
                      })}
                    </SelectContent>
                  </Select>
                  <Button
                    disabled={busy || !winnerSub}
                    className="gap-1.5"
                    onClick={() => {
                      const s = subs.find((x) => x.id === winnerSub)!;
                      act("select_winner", () => ix.selectWinner(connection, anchorWallet!, c.address, profileById(state, s.submitterId)!.wallet!));
                    }}
                  >
                    <Trophy className="h-4 w-4" /> Select winner
                  </Button>
                </>
              )}

              {c && membership?.status === "active" && membership.role !== "owner" && c.statusCode <= 1 && (
                <>
                  <Select value={mySub} onValueChange={setMySub}>
                    <SelectTrigger className="w-60" aria-label="Your submission">
                      <SelectValue placeholder="Choose your submission" />
                    </SelectTrigger>
                    <SelectContent>
                      {subs
                        .filter((s) => s.submitterId === actorId)
                        .map((s) => (
                          <SelectItem key={s.id} value={s.id}>
                            {s.title}
                          </SelectItem>
                        ))}
                    </SelectContent>
                  </Select>
                  <Button
                    variant="outline"
                    className="gap-1.5"
                    disabled={busy || !mySub}
                    onClick={() => {
                      const s = subs.find((x) => x.id === mySub)!;
                      act("submit_work", () => ix.submitWork(connection, anchorWallet!, c.address, s.links[0]));
                    }}
                  >
                    <Upload className="h-4 w-4" /> Submit on-chain
                  </Button>
                </>
              )}

              {c && c.winner === wallet && c.statusCode === 2 && (
                <Button onClick={() => act("claim_reward", () => ix.claimReward(connection, anchorWallet!, c.address))} disabled={busy} className="gap-1.5">
                  <Trophy className="h-4 w-4" /> Claim {lamportsToSol(c.fundedLamports)} SOL
                </Button>
              )}

              {c && isOwnerWallet && c.statusCode <= 1 && (
                <Button
                  variant="ghost"
                  className="ml-auto gap-1.5 text-destructive hover:text-destructive"
                  disabled={busy}
                  onClick={async () => {
                    const ok = await confirm({
                      title: "Cancel and refund?",
                      description: "The program refunds the escrow to your wallet. With submissions, this unlocks 7 days after the deadline. Never after a winner is chosen.",
                      confirmLabel: "Cancel request",
                      destructive: true,
                    });
                    if (ok) act("cancel_request", () => ix.cancelRequest(connection, anchorWallet!, c.address));
                  }}
                >
                  <Undo2 className="h-4 w-4" /> Cancel &amp; refund
                </Button>
              )}
              {pda && !c && !chain.loading && <p className="text-sm text-muted-foreground">Actions appear once the account is readable</p>}
            </div>
          )}
          <TxStatus state={tx.state} onReset={tx.reset} />
        </div>
      )}

      {records.length > 0 && (
        <div>
          <div className="mb-2 flex items-center gap-2">
            <h3 className="text-sm font-medium">Transactions</h3>
            <InfoTip>Signatures sent from BuildProof. Open one in the explorer to confirm its outcome.</InfoTip>
          </div>
          <ul className="panel divide-y divide-foreground/[0.06] rounded-2xl">
            {records.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center gap-3 px-4 py-2.5 text-sm">
                <span className="capitalize">{r.kind.replace(/_/g, " ")}</span>
                <TxLink sig={r.signature} />
                <span className="ml-auto text-xs text-muted-foreground">
                  {profileById(state, r.wallet)?.displayName ?? r.wallet.slice(0, 4) + "…"} · {timeAgo(r.createdAt)}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
      <ProgramCard compact />
    </section>
  );
}

function Warn({ children }: { children: React.ReactNode }) {
  return (
    <div role="alert" className="flex gap-2 rounded-xl bg-pulse/10 px-4 py-3 text-sm">
      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-pulse" />
      <span>{children}</span>
    </div>
  );
}
