/**
 * x402 V2 client for the browser, built on the maintained SDKs (@x402/core + @x402/svm).
 *
 * The flow is deliberately explicit so the user always sees the price before paying:
 *   1. probe(url)            → server answers 402 with PAYMENT-REQUIRED (resource, price, network, payTo)
 *   2. user approves in the UI (and budget limits are checked)
 *   3. pay(url, required)    → ExactSvmScheme builds an SPL transfer, the wallet signs it,
 *                              request is retried with PAYMENT-SIGNATURE; the server verifies &
 *                              settles through the facilitator and returns PAYMENT-RESPONSE.
 *
 * x402 payments buy HTTP resources only. They never fund bounty escrow.
 */
import { x402Client, x402HTTPClient } from "@x402/core/client";
import type { PaymentRequired, PaymentRequirements, SettleResponse } from "@x402/core/types";
import { ExactSvmScheme } from "@x402/svm/exact/client";
import { getTransactionDecoder, getTransactionEncoder, address as toAddress, type Transaction as KitTransaction, type TransactionModifyingSigner } from "@solana/kit";
import { PublicKey, VersionedTransaction } from "@solana/web3.js";
import { API_URL, SOLANA_RPC_URL } from "@/lib/config";

export const KNOWN_ASSETS: Record<string, { symbol: string; decimals: number }> = {
  "4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU": { symbol: "USDC", decimals: 6 }, // devnet USDC
  EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v: { symbol: "USDC", decimals: 6 }, // mainnet USDC
};

export function formatAmount(amount: string, asset: string): string {
  const meta = KNOWN_ASSETS[asset];
  if (!meta) return `${amount} base units of ${asset.slice(0, 4)}…${asset.slice(-4)}`;
  const v = Number(amount) / 10 ** meta.decimals;
  return `${v.toLocaleString(undefined, { maximumFractionDigits: meta.decimals })} ${meta.symbol}`;
}
export function amountToUnits(amount: string, asset: string): number | null {
  const meta = KNOWN_ASSETS[asset];
  return meta ? Number(amount) / 10 ** meta.decimals : null;
}

export interface CatalogResource {
  id: string;
  method: "GET";
  path: string;
  price: string;
  description: string;
  params: string[];
}
export interface Catalog {
  enabled: boolean;
  missing: string[];
  network: string;
  payTo: string | null;
  facilitator: string;
  resources: CatalogResource[];
}

export class X402Error extends Error {
  constructor(
    public code: "not_configured" | "no_api" | "rejected" | "verification_failed" | "duplicate" | "network" | "server" | "unsupported",
    message: string,
  ) {
    super(message);
  }
}

export async function fetchCatalog(): Promise<Catalog> {
  if (!API_URL) throw new X402Error("no_api", "Paid resources need the BuildProof API server (set VITE_API_URL).");
  const r = await fetch(`${API_URL}/api/x402/catalog`);
  if (!r.ok) throw new X402Error("network", `Catalog request failed (${r.status})`);
  return r.json();
}

export type ProbeResult = { kind: "payment_required"; paymentRequired: PaymentRequired; requirement: PaymentRequirements } | { kind: "free"; data: unknown };

const httpParser = new x402HTTPClient(new x402Client());

async function errorFrom(r: Response): Promise<X402Error> {
  let body: any = null;
  try {
    body = await r.json();
  } catch {
    /* ignore */
  }
  if (r.status === 503 && body?.error === "x402_unavailable") return new X402Error("server", body.message);
  if (r.status === 503 && body?.error === "x402_not_configured") return new X402Error("not_configured", `x402 is not configured on the server (missing: ${(body.missing ?? []).join(", ")}).`);
  if (r.status === 409) return new X402Error("duplicate", body?.message ?? "This payment was already used.");
  return new X402Error("server", body?.message ?? `Server error (${r.status})`);
}

export async function probe(url: string, authToken?: string | null): Promise<ProbeResult> {
  let r: Response;
  try {
    r = await fetch(url, { headers: authToken ? { Authorization: `Bearer ${authToken}` } : {} });
  } catch (e: any) {
    throw new X402Error("network", e?.message ?? "Network error");
  }
  if (r.status === 402) {
    const body = await r.json().catch(() => undefined);
    const paymentRequired = httpParser.getPaymentRequiredResponse((h) => r.headers.get(h), body);
    const requirement = paymentRequired.accepts.find((a) => a.network.startsWith("solana:") && a.scheme === "exact");
    if (!requirement) throw new X402Error("unsupported", "The server does not offer a Solana exact-scheme payment option.");
    return { kind: "payment_required", paymentRequired, requirement };
  }
  if (r.ok) return { kind: "free", data: await r.json() };
  throw await errorFrom(r);
}

/** Bridges a wallet-adapter wallet (signTransaction) to a @solana/kit signer used by @x402/svm. */
export function walletKitSigner(publicKey: PublicKey, signTransaction: <T extends VersionedTransaction>(tx: T) => Promise<T>): TransactionModifyingSigner {
  return {
    address: toAddress(publicKey.toBase58()),
    async modifyAndSignTransactions(transactions) {
      const encoder = getTransactionEncoder();
      const decoder = getTransactionDecoder();
      const out: unknown[] = [];
      for (const tx of transactions) {
        const vtx = VersionedTransaction.deserialize(new Uint8Array(encoder.encode(tx as KitTransaction)));
        const signed = await signTransaction(vtx);
        out.push({ ...(tx as object), ...decoder.decode(signed.serialize()) });
      }
      return out as any;
    },
  };
}

export interface PaidResult<T = unknown> {
  data: T;
  settlement: SettleResponse | null;
}

export async function pay<T = unknown>(url: string, paymentRequired: PaymentRequired, signer: TransactionModifyingSigner, authToken?: string | null): Promise<PaidResult<T>> {
  const client = new x402Client().register("solana:*", new ExactSvmScheme(signer, { rpcUrl: SOLANA_RPC_URL, transactionVersions: [0] }));
  const http = new x402HTTPClient(client);
  let headers: Record<string, string>;
  try {
    const payload = await http.createPaymentPayload(paymentRequired);
    headers = http.encodePaymentSignatureHeader(payload);
  } catch (e: any) {
    const msg = String(e?.message ?? e);
    if (/reject|declin|cancel/i.test(msg)) throw new X402Error("rejected", "You rejected the payment in your wallet. Nothing was charged.");
    if (/token account|insufficient|balance/i.test(msg)) throw new X402Error("verification_failed", "Your wallet needs devnet USDC to pay for this resource.");
    throw new X402Error("server", `Could not create the payment: ${msg}`);
  }
  let r: Response;
  try {
    r = await fetch(url, { headers: { ...headers, ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}) } });
  } catch (e: any) {
    throw new X402Error("network", `Network error after signing. The payment may still settle; check receipts before retrying. (${e?.message ?? e})`);
  }
  if (r.status === 402) {
    const body = await r.json().catch(() => undefined);
    let reason = "Payment was not accepted.";
    try {
      const pr = httpParser.getPaymentRequiredResponse((h) => r.headers.get(h), body);
      reason = pr.error ? `Payment was not accepted: ${pr.error}` : reason;
    } catch {
      /* ignore */
    }
    throw new X402Error("verification_failed", `${reason} Nothing was delivered.`);
  }
  if (!r.ok) throw await errorFrom(r);
  let settlement: SettleResponse | null = null;
  try {
    settlement = http.getPaymentSettleResponse((h) => r.headers.get(h));
  } catch {
    settlement = null;
  }
  return { data: (await r.json()) as T, settlement };
}
