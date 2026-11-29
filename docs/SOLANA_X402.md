# Solana and x402 integration

There are two payment rails with separate jobs:

* **Anchor program** handles authoritative marketplace state and bounty escrow: create project, fund, submit, select winner, claim, cancel/refund.
* **x402** handles paid HTTP resources (research reports, API access for agents). An x402 payment **never** marks a bounty as funded.

## 1. Anchor program

The program lives in [`contracts/`](../contracts/README.md): source, escrow lifecycle, PDAs, events, errors, tests and Devnet deployment. The frontend client is [`src/lib/solana/program.ts`](../src/lib/solana/program.ts). It uses the IDL generated from that program (`src/lib/solana/idl/buildproof.json`) and reads the program address from `VITE_BUILDPROOF_PROGRAM_ID`.

Instructions: `create_request`, `fund_request`, `submit_work`, `revise_submission`, `select_winner`, `claim_reward`, `cancel_request`.
PDAs: `request = ["request", requester, request_id u64 LE]`, `escrow = ["escrow", request]`, `submission = ["submission", request, builder]`.

### How the UI treats on-chain state

* The Funding tab and the "Escrow" proof lane read the `Project` account and the vault balance live from devnet.
* **Funded** means request status is `Funded` or `WinnerSelected`, `escrow.amount ≥ reward_lamports > 0`, and the escrow account's balance actually covers `escrow.amount`. Nothing else counts.
* Transaction lifecycle (`useOnchainTx`): *preparing → approve in wallet → submitted (signature + explorer link) → confirmed* (RPC `confirmed` commitment) or *failed* with a readable reason (rejected, no SOL, expired, program error code mapped from the IDL).
* After confirmation the app stores the signature in `txRecords` (a log) and refetches the account. If the app's winner and the on-chain winner differ, a warning tells the user the on-chain record decides payouts.
* On-chain actions require the connected wallet to be the acting identity. Demo personas have no wallet and can't sign.

## 2. x402 V2 (maintained SDKs)

Packages: `@x402/core`, `@x402/svm`, `@x402/express`, `@x402/fetch` (2.32.x). Scheme: **`exact`** (fixed price, SPL USDC transfer) on Solana devnet `solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1`.

### Server ([`server/x402.ts`](../server/x402.ts))

```
request ─▶ guard ─▶ @x402/express paymentMiddleware ─▶ handler ─▶ settle ─▶ response
           │         │ 402 + PAYMENT-REQUIRED (price, asset, payTo, network)
           │         │ PAYMENT-SIGNATURE → facilitator /verify
           │         └ after handler: facilitator /settle → PAYMENT-RESPONSE header
           ├ 503 x402_not_configured if X402_PAY_TO missing (never serves free, never fakes)
           ├ 409 duplicate_payment if this payment payload was already used
           └ 400 invalid_payment_header
```

* `x402ResourceServer(HTTPFacilitatorClient(X402_FACILITATOR_URL)).register(X402_NETWORK, new ExactSvmScheme())`.
* Receipts: the handler records a `pending` receipt keyed by `sha256(payload)` before it responds. The `onAfterSettle` hook marks it `settled` with the tx signature. `onSettleFailure` and `onVerifiedPaymentCanceled` mark it `failed`, and the middleware withholds the response.
* 4xx before fulfillment (e.g. unknown project) → not settled → not charged.
* If the facilitator is unreachable, paid routes fail closed with `503 x402_unavailable`.
* No private keys on the server. The facilitator pays fees (`feePayer` from `/supported`).

### Browser ([`src/lib/x402/client.ts`](../src/lib/x402/client.ts))

1. `probe(url)` gets the 402 and decodes `PAYMENT-REQUIRED` with `x402HTTPClient.getPaymentRequiredResponse`.
2. The UI shows resource, URL, price (formatted USDC), network, recipient and scheme, then checks the **per-request limit** and **session budget**. A request over a limit is skipped without prompting.
3. On approval, `ExactSvmScheme` builds the transfer. `walletKitSigner` bridges the wallet-adapter `signTransaction` to a `@solana/kit` `TransactionModifyingSigner` (legacy/v0 only). The request is retried with `PAYMENT-SIGNATURE`.
4. `PAYMENT-RESPONSE` is decoded for the settlement signature, and the report lists every resource used with cost and tx.

Errors are explicit: wallet rejected (nothing charged), no devnet USDC, verification failed (nothing delivered), duplicate, network error after signing ("check receipts before retrying").

### Machine-to-machine / agents

Any x402 V2 client can call the paid endpoints, e.g. a Node agent with its own scoped keypair:

```ts
import { wrapFetchWithPayment, x402Client } from "@x402/fetch";
import { ExactSvmScheme } from "@x402/svm/exact/client";
import { createKeyPairSignerFromBytes } from "@solana/kit";

const signer = await createKeyPairSignerFromBytes(agentSecretKeyBytes); // load from a secrets manager, never commit
const fetchPaid = wrapFetchWithPayment(fetch, new x402Client().register("solana:*", new ExactSvmScheme(signer)));
const report = await (await fetchPaid("https://api.example.com/api/paid/market-research")).json();
```

Give agent wallets only a small USDC balance. Spending limits are enforced by the balance and the client policy, not by the server.

### Requirements to go live on devnet

* `X402_PAY_TO`: your devnet wallet (needs a devnet USDC associated token account to receive funds).
* Payer wallets need devnet USDC (mint `4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU`, e.g. from Circle's faucet) and a wallet that supports `signTransaction` (Phantom, Solflare).
* A facilitator that supports `exact` on Solana devnet (default `https://x402.org/facilitator`). Check its `/supported` response.
