import { Link } from "react-router-dom";
import { ScrollText } from "lucide-react";
import { useData } from "@/lib/data/DataProvider";
import { EmptyState, ProvenanceBadge, TxLink } from "@/components/bp/primitives";
import { fmtDateTime, profileById, projectById } from "@/lib/selectors";
import { formatAmount } from "@/lib/x402/client";
import { cn } from "@/lib/utils";

export default function Ledger() {
  const { state, actorId, mode } = useData();
  if (!state) return null;
  const txs = state.txRecords;
  const receipts = state.myReceipts;

  return (
    <div className="space-y-10">
      <div>
        <h1 className="text-3xl font-bold">Ledger</h1>
        <p className="mt-1 max-w-2xl text-muted-foreground">Two kinds of money movement, kept apart. Solana program transactions move escrow. x402 receipts are payments for HTTP resources and never count as escrow funding.</p>
      </div>

      <section>
        <div className="mb-3 flex items-center gap-2">
          <h2 className="text-xl font-bold">Solana program transactions</h2>
          <ProvenanceBadge kind="onchain" />
        </div>
        <p className="mb-3 text-sm text-muted-foreground">Signatures sent through BuildProof. Open each one in the explorer to check its outcome; project pages read escrow state from the chain.</p>
        {txs.length === 0 ? (
          <EmptyState icon={ScrollText} title="No on-chain transactions yet">
            Create and fund escrow from a project's Funding tab.
          </EmptyState>
        ) : (
          <div className="overflow-x-auto rounded-xl border">
            <table className="w-full min-w-[640px] text-left text-sm">
              <thead className="text-muted-foreground">
                <tr className="border-b">
                  <th className="px-4 py-2 font-normal">Action</th>
                  <th className="px-4 py-2 font-normal">Project</th>
                  <th className="px-4 py-2 font-normal">Signer</th>
                  <th className="px-4 py-2 font-normal">Signature</th>
                  <th className="px-4 py-2 font-normal">Sent</th>
                </tr>
              </thead>
              <tbody>
                {txs.map((t) => (
                  <tr key={t.id} className={cn("border-b last:border-0", t.wallet === actorId && "bg-secondary/40")}>
                    <td className="px-4 py-2.5 capitalize">{t.kind.replace(/_/g, " ")}</td>
                    <td className="px-4 py-2.5">
                      <Link to={`/projects/${t.projectId}?tab=funding`} className="hover:underline">
                        {projectById(state, t.projectId)?.title ?? "Unknown"}
                      </Link>
                    </td>
                    <td className="px-4 py-2.5">{profileById(state, t.wallet)?.displayName ?? `${t.wallet.slice(0, 4)}…`}</td>
                    <td className="px-4 py-2.5">
                      <TxLink sig={t.signature} />
                    </td>
                    <td className="px-4 py-2.5 text-muted-foreground">{fmtDateTime(t.createdAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section>
        <div className="mb-3 flex items-center gap-2">
          <h2 className="text-xl font-bold">Your x402 receipts</h2>
          <ProvenanceBadge kind="x402" />
        </div>
        {mode === "demo" ? (
          <p className="text-sm text-muted-foreground">x402 receipts are created by the API server when a payment settles. Demo mode doesn't process payments.</p>
        ) : !actorId ? (
          <p className="text-sm text-muted-foreground">Sign in with your wallet to see your receipts.</p>
        ) : receipts.length === 0 ? (
          <EmptyState icon={ScrollText} title="No paid resources yet" action={<Link to="/agents" className="text-sm underline underline-offset-4">Open the research agent</Link>} />
        ) : (
          <div className="overflow-x-auto rounded-xl border">
            <table className="w-full min-w-[640px] text-left text-sm">
              <thead className="text-muted-foreground">
                <tr className="border-b">
                  <th className="px-4 py-2 font-normal">Resource</th>
                  <th className="px-4 py-2 font-normal">Amount</th>
                  <th className="px-4 py-2 font-normal">Status</th>
                  <th className="px-4 py-2 font-normal">Settlement</th>
                  <th className="px-4 py-2 font-normal">Date</th>
                </tr>
              </thead>
              <tbody>
                {receipts.map((r) => (
                  <tr key={r.id} className="border-b last:border-0">
                    <td className="px-4 py-2.5">
                      {r.description}
                      <span className="block font-mono text-xs text-muted-foreground">{r.resource}</span>
                    </td>
                    <td className="px-4 py-2.5">{r.amount ? formatAmount(r.amount, r.asset) : "—"}</td>
                    <td className={cn("px-4 py-2.5 capitalize", r.status === "settled" ? "text-ok" : r.status === "failed" ? "text-destructive" : "text-pulse")}>
                      {r.status}
                      {r.error && <span className="block text-xs normal-case text-muted-foreground">{r.error}</span>}
                    </td>
                    <td className="px-4 py-2.5">{r.txSignature ? <TxLink sig={r.txSignature} /> : "—"}</td>
                    <td className="px-4 py-2.5 text-muted-foreground">{fmtDateTime(r.createdAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
