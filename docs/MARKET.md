# Startup share market (devnet test market)

Startups list on BuildProof, sell shares to investors through an offering, and their shares
then trade on an order book with live candlestick charts. Founders publish financial reports
with bank statements, pay dividends, and record treasury payments that anyone can check on
Solana.

**This is a test market.** Balances are test USDC with no value, and shares are not
securities. Selling real shares to the public needs licensing (crowdfunding portal or
broker-dealer), investor checks and offering filings in almost every country. Turning this into a real market
is a legal project first.

## Pages

| Route | What it is |
|---|---|
| `/market` | Terminal: market watch, candlestick chart (M1–D1), order ticket, order book, recent trades, positions / open orders / history |
| `/market/:ticker` | Company page: offering, treasury on Solana, financial reports, dividends, payments, shareholder register, founder tools |
| `/market/list` | List a startup, optionally opening an offering in the same step |

## Where every number comes from

| Figure | Source | Label in the UI |
|---|---|---|
| Prices, candles, volume | Trades matched by BuildProof's order book (`shared/market.ts`) | Test market |
| Balances, positions, dividends | Off-chain bookkeeping in test USDC | Test market |
| Revenue, expenses, profit, bank statements | Uploaded by the founder | **Self-reported** |
| Report integrity | SHA-256 of the report + its documents, written to Solana in a Memo transaction (`buildproof:report:v1:<hash>`) | On-chain, checked in the browser |
| Treasury balance | `getBalance` + devnet USDC token accounts of the treasury wallet | On-chain, checked in the browser |
| Payments | Solana transaction signature; the browser checks it exists, succeeded, and moved money in or out of the treasury in the recorded direction | On-chain, checked in the browser |

Demo startups use a placeholder treasury and have no real transactions. Their reports and
payments are marked Demo, and the UI never shows a fake signature as verified.

## Prices are never generated

Candles are built only from executed trades. On demo startups, three labeled bot accounts
(`demo:bot-*`, marked "Demo bot" in the shareholder register) quote and trade so the chart
moves. They only trade demo startups, they got a fixed share allocation from the founder (so
the register always sums to the company's total shares), and they don't receive dividends.
Real startups trade only when people place orders.

## Engine

- Price-time priority, limit and market orders, no self-trades.
- Buy limits hold `price × quantity`; sells hold the shares. Cancels release holds.
- Market buys stop when the account runs out of test USDC; unfilled market remainders are cancelled.
- Offerings sell the founder's shares at a fixed price; proceeds go to the company account
  (`startup:<id>`), which also pays dividends.
- Money is integer cents. Tests check cash and shares are conserved (`tests/market.test.ts`).

## Storage and live updates

- Trades older than 2 hours (or beyond the newest 1,500 per startup) are folded into 5-minute
  OHLCV bars built from those same trades. A test checks the candles are identical before
  and after compaction. Bars are kept 14 days.
- The server runs a market tick every `MARKET_BOT_INTERVAL_MS` (default 10 s; `0` turns it
  off): demo bots plus compaction. In demo mode the browser runs the same tick every 3 s.
- Market pages refresh state every 3 s; charts load from `GET /api/market/:startupId/candles?tf=M15`.
- In public state, trades never include buyer or seller IDs, only your own side.

## Commands

`claimTestFunds`, `listStartup`, `updateStartup`, `openOffering`, `closeOffering`,
`buyOffering`, `placeOrder`, `cancelOrder`, `publishReport`, `anchorReport`,
`declareDividend`, `recordPayment`. `marketBotTick` is internal and refused over HTTP.

## Supabase

Migration `20261129020000_buildproof_market.sql` adds the market collections to the
`bp_records` check constraint. No new tables; same service-role-only access.
