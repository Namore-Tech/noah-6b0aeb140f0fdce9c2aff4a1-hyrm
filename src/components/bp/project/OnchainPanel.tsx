import { useCallback, useEffect, useState } from "react";
import { useAnchorWallet, useConnection, useWallet } from "@solana/wallet-adapter-react";
import { useWalletModal } from "@solana/wallet-adapter-react-ui";
import { AlertTriangle, CheckCircle2, Loader2, RefreshCw, ShieldCheck, ShieldAlert, Wallet } from "lucide-react";
import type { Project, PublicState } from "@shared/types";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useData } from "@/lib/data/DataProvider";
import { fetchOnchainProject, isProgramConfigured, ix, lamportsToSol, sha256Bytes, type OnchainProject } from "@/lib/solana/program";
import { useOnchainTx, type TxState } from "@/lib/solana/useOnchainTx";
import { AddressLink, ProvenanceBadge, TxLink } from "../primitives";
import { PROGRAM_ID, SOLANA_CLUSTER } from "@/lib/config";
import { myMembership, profileById, submissionsOf, timeAgo } from "@/lib/selectors";
import type { OnchainTxKind } from "@shared/types";

export function useOnchainProject(project: Project) {
  const { connection } = useConnection();
  const [data, setData] = useState<OnchainProject | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [checked, setChecked] = useState(false);
  const pda = project.onchain?.projectPda;

  const refetch = useCallback(async () => {
    if (!pda || !isProgramConfigured()) return;
    setLoading(true);
    try {
      setData(await fetchOnchainProject(connection, pda));
      setError(null);
    } catch (e: any) {
      setError(e?.message ?? "Could not read on-chain account");
    } finally {
      setLoading(false);
      setChecked(true);
    }
  }, [connection, pda]);

  useEffect(() => {
    refetch();
  }, [refetch]);
  return { data, loading, error, checked, refetch, linked: !!pda, configured: isProgramConfigured() };
}

const PHASE_TEXT: Record<TxState["phase"], string> = {
  idle: "",
  building: "Preparing transaction…",
  awaiting_signature: "Approve the transaction in your wallet…",
  submitted: "Submitted. Waiting for confirmation…",
  confirmed: "Confirmed on Solana.",
  failed: "Transaction failed.",
};

export function TxStatus({ state, onReset }: { state: TxState; onReset?: () => void }) {
  if (state.phase === "idle") return null;
  const busy = ["building", "awaiting_signature", "submitted"].includes(state.phase);
  const tone = state.phase === "failed" ? "border-destructive/40 bg-destructive/10" : state.phase === "confirmed" ? "border-chain/40 bg-chain/10" : "border-border bg-secondary";
  return (
    <div role="status" aria-live="polite" className={`mt-3 rounded-lg border p-3 text-sm ${tone}`}>
      <div className="flex items-center gap-2">
        {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : state.phase === "confirmed" ? <CheckCircle2 className="h-4 w-4 text-chain" /> : <AlertTriangle className="h-4 w-4 text-destructive" />}
        <span className="font-medium">{PHASE_TEXT[state.phase]}</span>
        {state.signature && <TxLink sig={state.signature}>View on explorer</TxLink>}
        {!busy && onReset && (
          <button className="ml-auto text-xs text-muted-foreground hover:text-foreground" onClick={onReset}>
            Dismiss
          </button>
        )}
      </div>
      {state.error && <p className="mt-1 text-destructive">{state.error}</p>}
    </div>
  );
}

export function OnchainPanel({ project, state }: { project: Project; state: PublicState }) {
  const { connection } = useConnection();
  const anchorWallet = useAnchorWallet();
  const { publicKey } = useWallet();
  const { setVisible } = useWalletModal();
  const { actorId, run, mode } = useData();
  const chain = useOnchainProject(project);
  const tx = useOnchainTx();
  const wallet = publicKey?.toBase58() ?? null;
  const [fundAmount, setFundAmount] = useState("");
  const [winnerSub, setWinnerSub] = useState("");
  const [mySubForChain, setMySubForChain] = useState("");

  const walletIsActor = !!wallet && wallet === actorId;
  const isOwnerWallet = !!wallet && wallet === project.ownerId;
  const subs = submissionsOf(state, project.id);
  const membership = myMembership(state, project.id, actorId);
  const offchainWinner = subs.find((s) => s.status === "winner");
  const records = state.txRecords.filter((t) => t.projectId === project.id);

  async function record(kind: OnchainTxKind, signature: string) {
    await run("recordOnchainTx", { projectId: project.id, kind, signature, cluster: SOLANA_CLUSTER }, { silent: true });
  }

  async function initialize() {
    if (!anchorWallet) return;
    let meta: { project: string; projectKeyHex: string } | null = null;
    const sig = await tx.run(async () => {
      const r = await ix.initializeProject(connection, anchorWallet, project.id, project.plannedRewardSol, new Date(project.deadline));
      meta = r;
      return r.tx;
    });
    if (sig && meta) {
      const m = meta as { project: string; projectKeyHex: string };
      await run("attachOnchain", { projectId: project.id, programId: PROGRAM_ID, projectPda: m.project, projectKeyHex: m.projectKeyHex, initTx: sig }, { success: "On-chain project created" });
      await record("initialize_project", sig);
      setTimeout(chain.refetch, 500);
    }
  }

  async function act(kind: OnchainTxKind, build: () => Promise<{ tx: any }>) {
    const sig = await tx.run(async () => (await build()).tx);
    if (sig) {
      await record(kind, sig);
      await chain.refetch();
    }
    return sig;
  }

  const busy = ["building", "awaiting_signature", "submitted"].includes(tx.state.phase);
  const c = chain.data;
  const pda = project.onchain?.projectPda;

  return (
    <section aria-labelledby="chain-title" className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="max-w-2xl">
          <h2 id="chain-title" className="text-xl font-bold">
            Funding and payout
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Rewards are escrowed by the BuildProof Anchor program on Solana {SOLANA_CLUSTER}. Everything in this panel is read from the chain. A reward counts as funded only when the program account records it and the vault holds the lamports.
          </p>
        </div>
        {pda && chain.configured && (
          <Button variant="ghost" size="sm" onClick={chain.refetch} disabled={chain.loading} className="gap-1.5">
            <RefreshCw className={`h-4 w-4 ${chain.loading ? "animate-spin" : ""}`} /> Refresh from chain
          </Button>
        )}
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        <div className="rounded-xl border bg-card p-5">
          <div className="mb-3 flex items-center justify-between">
            <h3 className="font-display font-medium">Planned reward</h3>
            <ProvenanceBadge kind="offchain" />
          </div>
          <p className="font-display text-3xl font-bold">{project.plannedRewardSol} SOL</p>
          <p className="mt-1 text-sm text-muted-foreground">Stated by the owner. Not proof of funding.</p>
        </div>

        <div className={`rounded-xl border p-5 ${c?.verifiedFunded ? "border-chain/40 bg-chain/5" : "bg-card"}`}>
          <div className="mb-3 flex items-center justify-between">
            <h3 className="font-display font-medium">Escrow</h3>
            <ProvenanceBadge kind="onchain" />
          </div>
          {!chain.configured ? (
            <p className="text-sm text-muted-foreground">
              On-chain escrow is not configured for this deployment. Set <code className="font-mono text-xs">VITE_BUILDPROOF_PROGRAM_ID</code> to the deployed program address.
            </p>
          ) : !pda ? (
            <p className="text-sm text-muted-foreground">This project has no on-chain escrow account yet. Its reward is unfunded.</p>
          ) : chain.loading && !c ? (
            <p className="flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" /> Reading account…
            </p>
          ) : chain.error ? (
            <p className="text-sm text-destructive">Could not read the account: {chain.error}</p>
          ) : !c ? (
            <p className="text-sm text-muted-foreground">
              No account found at <AddressLink address={pda} />. It may not be confirmed yet, or it belongs to a different program.
            </p>
          ) : (
            <>
              <p className="font-display text-3xl font-bold">
                {lamportsToSol(c.fundedLamports)} <span className="text-lg text-muted-foreground">/ {lamportsToSol(c.rewardLamports)} SOL</span>
              </p>
              <p className={`mt-1 flex items-center gap-1.5 text-sm ${c.verifiedFunded ? "text-chain" : "text-muted-foreground"}`}>
                {c.verifiedFunded ? <ShieldCheck className="h-4 w-4" /> : <ShieldAlert className="h-4 w-4" />}
                {c.verifiedFunded ? "Fully funded, verified on-chain" : "Not fully funded"}
              </p>
              <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
                <dt className="text-muted-foreground">Program status</dt>
                <dd>{c.status}</dd>
                <dt className="text-muted-foreground">Vault balance</dt>
                <dd>{lamportsToSol(c.vaultLamports)} SOL</dd>
                <dt className="text-muted-foreground">Winner</dt>
                <dd>{c.winner ? <AddressLink address={c.winner} /> : "Not selected"}</dd>
                <dt className="text-muted-foreground">On-chain submissions</dt>
                <dd>{c.submissionCount}</dd>
                <dt className="text-muted-foreground">Account</dt>
                <dd>
                  <AddressLink address={c.address} />
                </dd>
                <dt className="text-muted-foreground">Vault</dt>
                <dd>
                  <AddressLink address={c.vault} />
                </dd>
              </dl>
            </>
          )}
        </div>
      </div>

      {c && offchainWinner && !c.winner && <Warn>The owner marked a winner in the app, but no winner is selected on-chain yet. Payouts follow the on-chain selection.</Warn>}
      {c && c.winner && offchainWinner && profileById(state, offchainWinner.submitterId)?.wallet && profileById(state, offchainWinner.submitterId)?.wallet !== c.winner && (
        <Warn>The on-chain winner differs from the winner marked in the app. The on-chain record is authoritative for payouts.</Warn>
      )}

      {chain.configured && (
        <div className="rounded-xl border bg-card p-5">
          <h3 className="font-display font-medium">Actions</h3>
          {!wallet ? (
            <div className="mt-2 flex flex-wrap items-center gap-3 text-sm text-muted-foreground">
              <Wallet className="h-4 w-4" /> Connect the wallet that owns or participates in this project to sign transactions.
              <Button size="sm" variant="outline" onClick={() => setVisible(true)}>
                Connect wallet
              </Button>
            </div>
          ) : !walletIsActor ? (
            <p className="mt-2 text-sm text-muted-foreground">
              {mode === "demo" && actorId?.startsWith("demo:")
                ? "You're acting as a demo persona, which has no wallet. Switch the persona menu to “Act as my connected wallet” and use a project you published to try escrow."
                : "Sign in with your connected wallet to take on-chain actions."}
            </p>
          ) : (
            <div className="mt-3 space-y-5">
              {!pda && isOwnerWallet && (
                <div>
                  <p className="text-sm text-muted-foreground">Create the escrow account with a reward of {project.plannedRewardSol} SOL and the project deadline. You fund it in the next step.</p>
                  <Button className="mt-2" onClick={initialize} disabled={busy || project.plannedRewardSol <= 0}>
                    Create on-chain project
                  </Button>
                  {project.plannedRewardSol <= 0 && <p className="mt-1 text-xs text-muted-foreground">Set a planned reward above 0 SOL first.</p>}
                </div>
              )}
              {!pda && !isOwnerWallet && <p className="text-sm text-muted-foreground">Only the project owner can create the escrow account.</p>}

              {c && isOwnerWallet && c.statusCode <= 1 && (
                <form
                  className="flex flex-wrap items-end gap-2"
                  onSubmit={(e) => {
                    e.preventDefault();
                    act("fund_project", () => ix.fundProject(connection, anchorWallet!, c.address, Number(fundAmount)));
                  }}
                >
                  <div className="space-y-1.5">
                    <Label htmlFor="fund-amt">Fund escrow (SOL)</Label>
                    <Input id="fund-amt" type="number" min="0.001" step="0.001" className="w-40" value={fundAmount} placeholder={String(Math.max(0, lamportsToSol(c.rewardLamports - c.fundedLamports)))} onChange={(e) => setFundAmount(e.target.value)} />
                  </div>
                  <Button type="submit" disabled={busy || !(Number(fundAmount) > 0)}>
                    Send funding transaction
                  </Button>
                </form>
              )}

              {c && isOwnerWallet && c.statusCode === 1 && (
                <div className="flex flex-wrap items-end gap-2">
                  <div className="space-y-1.5">
                    <Label>Select winner on-chain</Label>
                    <Select value={winnerSub} onValueChange={setWinnerSub}>
                      <SelectTrigger className="w-72">
                        <SelectValue placeholder="Choose a submission" />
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
                  </div>
                  <Button
                    disabled={busy || !winnerSub}
                    onClick={() => {
                      const s = subs.find((x) => x.id === winnerSub)!;
                      const w = profileById(state, s.submitterId)!.wallet!;
                      act("select_winner", () => ix.selectWinner(connection, anchorWallet!, c.address, w));
                    }}
                  >
                    Select winner
                  </Button>
                </div>
              )}

              {c && membership?.status === "active" && membership.role !== "owner" && c.statusCode <= 1 && (
                <div className="flex flex-wrap items-end gap-2">
                  <div className="space-y-1.5">
                    <Label>Anchor a submission on-chain</Label>
                    <Select value={mySubForChain} onValueChange={setMySubForChain}>
                      <SelectTrigger className="w-72">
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
                  </div>
                  <Button
                    variant="outline"
                    disabled={busy || !mySubForChain}
                    onClick={async () => {
                      const s = subs.find((x) => x.id === mySubForChain)!;
                      const hash = await sha256Bytes(JSON.stringify({ id: s.id, title: s.title, description: s.description, links: s.links }));
                      act("submit_work", () => ix.submitWork(connection, anchorWallet!, c.address, hash, s.links[0].slice(0, 200)));
                    }}
                  >
                    Submit hash on-chain
                  </Button>
                </div>
              )}

              {c && c.winner === wallet && c.statusCode === 2 && (
                <Button onClick={() => act("claim_reward", () => ix.claimReward(connection, anchorWallet!, c.address))} disabled={busy}>
                  Claim {lamportsToSol(c.fundedLamports)} SOL reward
                </Button>
              )}

              {c && isOwnerWallet && c.statusCode <= 1 && (
                <div className="border-t pt-4">
                  <Button
                    variant="outline"
                    className="text-destructive hover:text-destructive"
                    disabled={busy}
                    onClick={() => {
                      if (window.confirm("Cancel the on-chain project and refund the vault to your wallet? The program decides whether this is allowed.")) act("cancel_project", () => ix.cancelProject(connection, anchorWallet!, c.address));
                    }}
                  >
                    Cancel and refund escrow
                  </Button>
                  <p className="mt-1 text-xs text-muted-foreground">Allowed only while no winner has been selected. The program enforces this rule.</p>
                </div>
              )}
              {pda && !c && !chain.loading && <p className="text-sm text-muted-foreground">Actions appear once the account can be read from the chain.</p>}
            </div>
          )}
          <TxStatus state={tx.state} onReset={tx.reset} />
        </div>
      )}

      {records.length > 0 && (
        <div>
          <h3 className="mb-2 text-sm font-medium text-muted-foreground">Transactions sent from BuildProof</h3>
          <p className="mb-2 text-xs text-muted-foreground">A log of signatures the app sent. Open each one in the explorer to confirm its outcome.</p>
          <ul className="divide-y rounded-xl border">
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
    </section>
  );
}

function Warn({ children }: { children: React.ReactNode }) {
  return (
    <div role="alert" className="flex gap-2 rounded-lg border border-pulse/40 bg-pulse/10 p-3 text-sm">
      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-pulse" />
      <span>{children}</span>
    </div>
  );
}
