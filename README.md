# Proof Trading SDK

### Atomic financial evidence (TypeScript 4.2)

`client.queryFinancialState({ markets: [1], owners: [ownerHex] })` reads one
finalized-store snapshot through the gateway only. Select 1–8 markets and 1–8
owners; inputs are copied, sorted and canonicalized, with duplicates rejected.
The response includes exact selected market fee/funding settings, raw account
balances and positions, the fee pool, selected markets' insurance pools, and
optional PLP configuration. The PLP account is automatically included once.
All integers retain precision and absent stored values remain `null`; at most
2048 positions total and a one-MiB HTTP response are accepted, within five seconds.
A framing-only preflight also bounds nesting and aggregate value slots before
the maintained MessagePack decoder allocates containers; values are not decoded
by a second codec.

This is not equity, accrued-funding valuation, solvency or trading/withdrawal
authorization. `feesAccrued` is a lifetime fee/rebate counter, not cash.
`plp.bootstrapBalance` is a historical baseline, not additional PLP funds;
actual PLP cash is only its account balance. Do not double-count either field.
Other endpoints must be bracketed at the same `finalizedHeight` for cross-read
comparisons; the method does not claim a historical-height query parameter.

`queryFinancialStateV2({ markets, owners })` reads `GET /v2/financial/state`:
the same selection, keyed by field name, with each account's `feeOverrideSeq`,
the highest seq a quorum `SetAccountFeeOverride` has accepted. A new proposal
must name a higher seq. It is `{ reported: true, seq }` (`seq` is `null` when
none was accepted) or `{ reported: false }` when the node predates the field, so
"never set" and "not reported" cannot be read as the same value. Python:
`financial_state_v2(markets, owners)`.

`queryAccountV2(ownerHex?)` reads map-encoded valuation, including exact
`valuationPrice` and nullable `bookRestricted`, as `{ height, account }`. See [account valuation](docs/account-valuation.md)
for compatibility and Python/Rust equivalents.

`queryAccountState(ownerHex?)` reads exact finalized settled balance and raw
positions through the gateway, without oracle valuation. Its bigint values are
not equity, accrued funding, available collateral or authorization. When
`queryAccount` fails closed during unsafe oracle conditions, show valuation as
unavailable; do not substitute this raw cash balance as healthy equity. Match
`finalizedHeight` across bracketed reads for a coherent economic snapshot.

TypeScript SDK for the [Proof Exchange](https://proof.trade): Ed25519 signing,
MessagePack codec, timestamp-nonce allocation, and gateway/CometBFT submission
for every exchange action.

**Quickest way to try it:**

```bash
npx tsx examples/connect-and-trade.ts
```

The example connects to the public devnet, queries markets, and optionally funds
an account via the dev faucet. Set `PROOF_FAUCET_TOKEN` to run the full
generate-key → fund → place-order → cancel flow.

## Install

```bash
npm install @proof-labs/trading-sdk
```

To test an unreleased SDK in a consumer PR, pin an exact version of the
preview package under the stable import name:

```bash
npm install --save-exact '@proof-labs/trading-sdk@npm:@proof-labs/trading-sdk-next@<exact-preview-version>'
```

List available versions with `npm view @proof-labs/trading-sdk-next versions`.
Commit the updated lockfile and check that no peer or transitive dependency
loads the stable SDK alongside the preview. The two copies have distinct
runtime types. Replace the alias with the stable version when it ships.

## Connect to the devnet

The SDK ships configured for the Proof devnet out of the box:

| Parameter   | Default                          |
| ----------- | -------------------------------- |
| Gateway URL | `https://api.dev.proof.trade`    |
| Chain ID    | `exchange-devnet-1`              |
| Faucet URL  | `https://faucet.dev.proof.trade` |

**Key generation (no server needed):**

```typescript
import {
  generateKeypair,
  pubkeyToOwner,
  ownerToHex,
} from "@proof-labs/trading-sdk";

const { publicKey, privateKey } = generateKeypair();
const address = pubkeyToOwner(publicKey);
console.log(`0x${ownerToHex(address)}`); // your new address
```

**Fund your address** via the devnet faucet:

```bash
curl -X POST https://faucet.dev.proof.trade/drip \
  -H "Authorization: Bearer <token>" \
  -H "Content-Type: application/json" \
  -d '{"address": "0x<your-hex-address>"}'
```

Each address receives ~10,000 USDC (10,000,000,000 µUSDC) with a 24 h cooldown.

> **Paper-trading competition participant?** Do not use the flow above — it
> needs a privileged faucet token you will not have. You receive a
> pre-funded private key by redeeming an access code. See
> [PAPER-TRADING.md](PAPER-TRADING.md).

## Quick Start

Use the key you funded above, or as a competition participant the key from
[PAPER-TRADING.md](PAPER-TRADING.md): a fresh key has no balance, and every
order from it is refused with `InsufficientBalance` (11).

```typescript
import { ExchangeClient, Side } from "@proof-labs/trading-sdk";

// Continues "Connect to the devnet": `address` and `privateKey` are the
// funded key's.
const addressHex = ownerToHex(address);

const client = new ExchangeClient({
  chainId: "exchange-devnet-1",
});
client.setPrivateKey(privateKey);

// Query
const book = await client.queryOrderbook(1);
const account = await client.queryAccount(addressHex);

// Trade
const result = await client.submitTx({
  type: "PlaceOrder",
  data: {
    market: 1,
    owner: address,
    side: Side.Buy,
    price: 500_000_000_000n, // $500,000.00 in micro-USDC (6 dp)
    quantity: 1n,
  },
});

if (result.ok) {
  console.log(`placed in ${result.hash}`);
} else {
  // outcome: "engine" (refused, `code`/`error` say why), "transport", ...
  console.log(result.outcome, result.code, result.error?.name ?? result.log);
}
```

### Withdraw

A withdrawal is requested on chain, then paid out on Solana by the bridge.
The request's `withdraw_requested` event carries the id to follow:

```typescript
const req = await client.submitTxCommit({
  type: "WithdrawRequest",
  data: {
    owner: address,
    amount: 100_000_000n, // $100
    solanaDestination, // 32-byte Solana wallet public key
  },
});
const idText = req.events
  ?.find((e) => e.type === "withdraw_requested")
  ?.attributes.find((a) => a.key === "withdrawal_id")?.value;
if (!req.ok || idText === undefined)
  throw new Error(`not requested: ${req.log}`);
const id = BigInt(idText);

// "Pending" until the payout lands, then "Completed" (or "Failed", refunded).
const record = await client.queryWithdrawal(id);
console.log(record?.status);
```

Only an account's own key withdraws. A master trades for its sub-accounts but
cannot withdraw from them (refused with code 20): move the funds to the master
with `SubAccountTransfer`, then withdraw from the master.

> Reads decode MessagePack through the same WASM core as signing (a strict,
> type-preserving preflight runs before the value decode), so even a read-only
> client loads the WASM module on its first read. `await client.ready()`
> remains optional and additionally pre-resolves the chain-id binding.

## Unit Conventions

| Field               | Unit                 | Example                       |
| ------------------- | -------------------- | ----------------------------- |
| Prices              | micro-USDC (6 dp)    | `66_752_340_000` = $66,752.34 |
| Balances / amounts  | MicroUSDC (6 dp)     | `100_000_000_000` = $100,000  |
| Fees / margin rates | Basis points         | `500` = 5%                    |
| Addresses           | 20-byte `Uint8Array` | `pubkeyToOwner(publicKey)`    |

All prices and quantities are `u64` (BigInt) — never floats.

## API

### Client

```typescript
class ExchangeClient {
  constructor(opts: ExchangeClientOptions);

  // Keys
  setPrivateKey(key: Uint8Array): void;
  getAddress(): Uint8Array | null;
  getAddressHex(): string | null;

  // Chain
  ready(): Promise<void>;
  status(): Promise<{ latestHeight: number; latestAppHash: string }>;

  // Trading
  submitTx(action: Action): Promise<TxResult>;
  submitTxCommit(action: Action): Promise<TxResult>;
  awaitPendingVerifies(): Promise<TxResult[]>;
  // ^ Against a gateway that answers synchronously (api-gateway#90), both
  //   submit paths return the chain's own result — `code`, `height`, `events` —
  //   in ONE round-trip. `submitTxCommit` no longer polls `/tx?hash=` for it,
  //   and `submitTx` spawns no background verifier. See "Transaction results".

  // External signers — no key loaded in the client. Build the envelope with
  // signingMessage() → sign anywhere (hardware key, CLI signer) →
  // encodeSignedTx(), then submit the bytes byte-exact (never re-encoded).
  // Semantics mirror the pair above: submitSignedTx is fire-and-forget with
  // background reconciliation; submitSignedTxCommit waits for the final
  // chain verdict (scoped to the call — use it when the caller must know
  // definitively whether the tx landed, e.g. operator/multisig actions).
  submitSignedTx(txBytes: Uint8Array): Promise<TxResult>;
  submitSignedTxCommit(txBytes: Uint8Array): Promise<TxResult>;

  // Reads
  queryOrderbook(market: number): Promise<Orderbook>;
  queryFunding(market: number): Promise<FundingInfo>;
  queryOpenOrders(addressHex?: string): Promise<OpenOrder[]>;
  queryOrderStatus(orderId: bigint): Promise<OpenOrder | null>;
  queryMarkets(): Promise<MarketConfig[]>;
  queryMarketListing(): Promise<MarketListing>; // markets row by row: field counts and refused rows
  queryEventListing(): Promise<EventListing>; // events row by row, with refused rows
  queryMarketsSnapshot(): Promise<MarketsSnapshot>;
  queryAccount(addressHex?: string): Promise<AccountInfo | null>;
  queryAccountV2(addressHex?: string): Promise<AccountSnapshot | null>;
  queryFinancialStateV2(selection: FinancialStateSelection): Promise<FinancialStateView>;
  queryHealth(): Promise<{ status: string; height: number }>;
  queryOraclePermissions(market: number): Promise<OraclePermissions>;
  queryWithdrawal(id: bigint): Promise<WithdrawalRecord | null>;
  queryPositionTriggers(addressHex?: string): Promise<PositionTriggerInfo[]>;
  // Deprecated: GET /v1/triggers/status is deleted upstream; see below.
  queryTriggerStatus(): Promise<TriggerStatus>;
  queryPositionTriggerHistory(addressHex?: string, filters?: PositionTriggerHistoryFilters): Promise<PositionTriggerHistoryPage>;
  queryTriggerMarketHistory(market: number, filters?: TriggerMarketHistoryFilters): Promise<TriggerMarketHistoryPage>;
  queryLiquidationConfig(): Promise<LiquidationConfigInfo>;
  // USDC deposit address on Solana (address = deposit authority). The gateway
  // answers once the address exists; default deadline
  // DEPOSIT_ADDRESS_TIMEOUT_MS. Success is HTTP 200 with status "ready".
  // Refusals throw GatewayHttpError with errorCode when it is a
  // DepositAddressErrorCode (Paused while deposits are paused); the body's
  // retryAfterMs stays in error.response.
  queryDepositAddress(account: string, opts?: { signal?: AbortSignal; timeoutMs?: number }): Promise<DepositAddressReady>;

  // Owner defaults to signer; version-active agents pass delegated owner.
  setPositionTriggers(params: Omit<SetPositionTriggers, "owner"> & { owner?: Uint8Array }): Promise<TxResult>;
  cancelPositionTriggers(market: number, expectedPositionEpoch: bigint, owner?: Uint8Array): Promise<TxResult>;

  // History
  queryHistoryDeposits(...): Promise<HistoryCashFlow[]>;
  queryHistoryWithdrawals(...): Promise<HistoryCashFlow[]>;
  queryHistoryResolutions(...): Promise<HistoryResolution[]>;
  queryHistoryPositions(...): Promise<HistoryPositionSnapshot[]>;
  queryHistoryPositionsPage(...): Promise<HistoryPositionsPage>;
  queryLiquidationHistory(addressHex?: string, filters?: LiquidationHistoryFilters): Promise<LiquidationHistoryPage>;
  queryOrderSummaries(addressHex?: string, filters?: OrderSummaryFilters): Promise<OrderSummaryPage>;
  queryHoldingSteps(owners: readonly string[], filters: HoldingStepFilters): Promise<HoldingStepPage>;

  // Blocks
  getBlock(height?: number): Promise<Record<string, unknown>>;
  getBlockResults(height: number): Promise<Record<string, unknown>>;

  // Streams (gateway-native)
  subscribeAccount(onFrame: (f: AccountFrame) => void, opts?: { owner?: string; auth?: false; recover?: boolean; onRecovery?: (s: AccountRecoveryStatus) => void }): () => void;
  subscribeOrderbook(market: number, onFrame: (f: OrderbookFrame) => void): () => void;
  subscribeTrades(market: number, onFrame: (f: TradeFrame) => void): () => void;
  orderbookSnapshot(market: number, timeoutMs?: number): Promise<OrderbookSnapshotFrame>;
  disconnect(): void;
}
```

For chain-pinned, atomic committed market inventory, see
[the snapshot guide](docs/market-snapshot.md). The optional Rust `gateway`
feature additionally provides committed-time and exact-hash receipt reads plus
one-shot submission of already-signed bytes. It does not manage a caller's
durable journal, nonce allocation, retries or cutover authority.

`queryOraclePermissions(market)` reads one underlying perp's committed oracle
policy, calendar epoch and verdict at an exact finalized height. It preserves
u64 values as `bigint`; with no committed verdict the read is `Unavailable`
with an `Unavailable` permission. `Satisfied` covers only this oracle dependency, not all
portfolio dependencies or other trading checks. It never reads provider/observer
health; feeder freshness is a separate operational read, described below.

The verdict carries the `selected` slot (`"Primary"` or `"Fallback"`) and a
`diagnostics` bitset (`diagnosticFlags`: `OnFallback`,
`PrimaryRefusedDivergence`, `DivergenceUnchecked`, `FallbackUnusable`), which
are monitoring signals rather than faults. `faults` follows
`ORACLE_FAULT_BITS`, named in `faultReasons`; `Disagreement` and
`PairTimeMismatch` keep their bits but are no longer produced.

### Withdrawal accounting from saved history

Use `projectWithdrawalHistoryEffects(owner, events)` on one owner's saved
`queryHistoryAccountEventsPage` rows. Collect all pages for the report's time
window without an event-type filter before projecting them. A
`withdrawal_accounted` row gives an exact `bigint` delta in micro-USDC:
net plus the frozen fee, negative for a debit and positive for a refund.
It counts even if its companion request or failure is missing. A companion
from the same transaction does not count again.
An unmatched legacy request or failure reports its principal and a `null`
delta, not a zero fee. The helper rejects duplicate withdrawal rows and
conflicting accounting amounts.

The helper cannot tell whether the saved rows are complete or whether the
indexer has caught up. It does not change `queryHistoryWithdrawals`, which is
a bounded history read, not an accounting report.

### Resting order fields

`queryOpenOrders(owner)` and Python `open_orders(owner)` read the gateway's
`POST /info` `openOrders` response through the same Rust decoder.
`queryOrderStatus(orderId)` reads one order by id (`POST /info` `orderStatus`)
with the same fields, or `null` when the engine no longer holds it. An
answer naming another order is refused; the request names no owner, so the
order's owner is returned, not checked. TypeScript
returns camelCase fields; Python returns snake_case fields.

| TypeScript                           | Python                                 | Value                                                              |
| ------------------------------------ | -------------------------------------- | ------------------------------------------------------------------ |
| `id`, `price`, `quantity`            | same                                   | Exact `bigint` / `int`; quantity is remaining size                 |
| `market`, `owner`, `side`            | same                                   | Market number, 20-byte `Uint8Array` / `bytes`, `Buy` or `Sell`     |
| `clientOrderId`                      | `client_order_id`                      | Exact `bigint` / `int`, or `null` / `None`; stored zero stays zero |
| `originalQuantity`, `filledQuantity` | `original_quantity`, `filled_quantity` | Exact `bigint` / `int`                                             |
| `createdAtMs`, `queuePriority`       | `created_at_ms`, `queue_priority`      | Exact `bigint` / `int`                                             |
| `timeInForce`                        | `time_in_force`                        | `Gtc`, `Ioc` or `Fok`; currently only `Gtc` rests                  |
| `postOnly`, `reduceOnly`             | `post_only`, `reduce_only`             | Booleans                                                           |

Legacy six-field records default to an absent client ID, zero metadata, `Gtc`,
and false flags. Zero placement time means unrecorded; zero queue priority is
legacy metadata whose effective priority falls back to `id`.

Malformed or wrong-owner responses, duplicate/out-of-order IDs, zero remaining
quantity, and decoded payloads over 1 MiB throw (`Error` in TypeScript,
`CodecError` in Python). A valid empty list returns `[]`. This read sends no
`limit`, and the gateway refuses a response body over 1 MiB rather than returning
a shorter list, so a very large account gets an error. The read does not verify a
finalized witness.

### Open-order migration

This change requires the next TypeScript MAJOR release. Code that constructs
`OpenOrder` objects (including test fixtures) must supply these eight added fields.
For fixtures representing legacy six-field records, use:

```typescript
const order: OpenOrder = {
  ...legacyOrder, // id, market, owner, side, price, quantity
  clientOrderId: null,
  originalQuantity: 0n,
  filledQuantity: 0n,
  createdAtMs: 0n,
  queuePriority: 0n,
  timeInForce: "Gtc",
  postOnly: false,
  reduceOnly: false,
};
```

Preserve actual metadata when it is available; these defaults describe legacy
records, not newly placed orders.

Handle read failures separately from an empty account in both SDKs. A valid
empty response still returns `[]`, but malformed or wrong-owner data now raises
an error. Remove fallbacks such as `.catch(() => [])` that disguise a failed read
as an account with no orders. TypeScript callers must also stop passing an empty
owner string: `queryOpenOrders("")` now throws.

### Trading No on an event's binary book

Each event has one binary book, priced in Yes (`EventInfo.ebyMarket`). Buying
No at `q` is selling Yes at `$1 − q`, so the SDK places No orders as their Yes
mirror:

```typescript
await client.buyNo({ market: event.ebyMarket, price: 400_000n, quantity: 10n }); // Yes sell at 0.60
await client.sellNo({
  market: event.ebyMarket,
  price: 300_000n,
  quantity: 10n,
  reduceOnly: true,
}); // reduce-only Yes buy at 0.70
```

`stopLoss`/`takeProfit` take No trigger prices and keep their role on the
mirrored Yes position (a stop at No 0.30 becomes a stop at Yes 0.70); their
`maxSlippageBps` applies to the Yes price. A No price of 0 or `$1` has no Yes
mirror and throws `BinaryPriceError` before anything is sent. `yesOrder`,
`yesLimb` and `binaryPositionView` expose the same translation, and the view
reads a short Yes position as No at `$1 − entry`. All of it is pinned against
the Rust core by `conformance/binary.ndjson`.

### How event positions are valued and booked

Read this before setting risk limits or reconciling cash on an account that
holds event positions.

- **Equity is per outcome.** Each event the account holds is a Yes/No branch,
  and margin must hold in every combination. `equity`, `totalMm` and `totalIm`
  come from the binding outcome (lowest equity to maintenance), named in
  `bindingScenario`. When the binding outcome changes, equity can step with no
  trade.
- **Conditional marks** are the book's impact mid, the median of the last
  three end-of-block samples. A book too thin or too wide to sample holds its
  mark and only lets takers reduce until three samples stand again.
- **Binary positions count in equity, not cash.** A buy moves `balance` by the
  fee only; the payoff or maximum loss sits in each outcome's equity. At
  resolution the payoff is booked to cash (`prediction_settled`).
- **Closing a conditional pays no cash.** The realized P&L is issued as a
  position on the event's binary book, which you hold to resolution or sell. A
  close can leave a small binary position.
- **At resolution** the branch that fires converts into the underlying perp at
  the settlement price (`condition_met`) and the other is removed
  (`condition_not_met`). Both name each position's branch, not the outcome.

Fills alone don't reconcile an event account: read its positions and balance
from the account, not by summing fills.

### Oracle freshness for trading UIs

```typescript
const response = await client.reads().oracleHealth({ market: 3, signal });
const health = await response.json();
```

With `market`, a 10.3.0+ gateway returns the same object cut to that market's
row (~1 KB instead of the full feeder state); omit it for every market. Older
gateways do not accept the query. The cut drops `failover` and `inventory`, and
its `status` is the feeder's 60-second rule, not the engine's per-market age
gate: use it for a UI freshness poll, and the bare path for monitoring and
maker guards.

This forwards `GET /v1/oracle/health` through the configured gateway, preserving
the response body, HTTP errors and cancellation. The Web-UI uses feeder freshness
for its existing delay warnings and order guards. Thresholds and display policy
remain in the application; `status: "ok"` alone does not mean fresh data, and
`embedded_feeder: false` must remain unavailable. This is operational evidence,
not trading authorization. Like every other gateway interaction, admin calls
included, it goes through the SDK
([ADR 0003](docs/adr/0003-every-gateway-interaction-through-the-sdk.md)).

### Markets with their status

```typescript
const snapshot = await client.reads().marketsSnapshotView();
const halted = snapshot.markets.filter((market) => market.status === "Halted");
```

One read of `GET /v2/markets-snapshot` at one height, bound to the configured
`chainId`: every market with its status (`"Trading"`, `"ReduceOnly"`,
`"Halted"`, `"Delisted"`, or `"Unknown"`, which must never be read as
trading), every event and each market's open interest. It carries no witness.
See [docs/market-snapshot.md](docs/market-snapshot.md).

### Insurance fund observations

```typescript
const page = await client
  .reads()
  .insuranceFundHistory(
    { poolId: 2, stream: "balances", limit: 50 },
    { timeoutMs: 5000 },
  );
// Pass page.nextCursor unchanged to fetch an older page. "" means no next page.
```

Use `stream: "activity"` for funding, withdrawal and takeover event attributes.
Every request goes through the configured gateway transport, with a bounded
body and deadline. Values are exact `bigint`s. Balance history is **net cash
(cash minus debt), not equity or profit**. The coverage bounds name the first
and last retained observations; they do not prove continuous ingestion, a
complete lifetime history, or a finalized same-state view. Missing history
remains an error, and an empty observed page must not be presented as zero
lifetime activity. This requires the indexer insurance-history projection and
the gateway history proxy.

### Indexed Explorer history

```typescript
const reads = client.reads();
const status = await (await reads.historyStatus({ signal })).json();
const page = await (
  await reads.historyBlocks({ limit: 20 }, { signal })
).json();
if (page.next_cursor) {
  const nextPage = await (
    await reads.historyBlocks(
      { limit: 20, cursor: page.next_cursor },
      { signal },
    )
  ).json();
}
const block = await (await reads.historyBlock("2244103", { signal })).json();
if (block.transactions.length) {
  const tx = await (
    await reads.historyTransaction(block.transactions[0].hash, { signal })
  ).json();
}
```

These read `/v1/history/status`, `/v1/history/blocks`,
`/v1/history/blocks/{height-or-hash}` and `/v1/history/txs/{hash}` through the
configured gateway. They return unmodified `Response` objects and preserve
HTTP errors and cancellation. Block pages contain `blocks` and opaque
`next_cursor`; block details include ordered `transactions`. There is no global
transaction list. Transaction detail preserves `code` (zero is success) and
`raw_tx` (base64 committed signed bytes).

Indexer backfill and freshness are distinct from chain progress.
`historyStatus()` bypasses HTTP caches; check it before presenting an empty
history as definitive, since an indexer that has not caught up returns empty
pages too. Use the status response and block timestamps to present delay; a missing indexed record remains
HTTP 404, and unavailable history remains an error. These reads never fabricate
blocks or replace errors with empty results.

### Candle and order-book mid history

```typescript
const reads = client.reads();
const window = { market: 7400, resolution: "5m", limit: 1500 };
const trades = await (await reads.candles(window, { signal })).json();
const mid = await (await reads.bbo(window, { signal })).json();
```

`candles()` reads `/v1/history/candles` (trade-price OHLC); `bbo()` reads
`/v1/history/bbo`, the same candles envelope built from the indexer's stored
best-bid/offer samples: OHLC of `(bid + ask) / 2`, each bucket also carrying
its closing `bid` and `ask`. A bucket with no two-sided sample is absent, so a
mid series can have gaps a trade series does not. Both take
`CandleHistoryParams` (`market`, `resolution`, optional ISO `from` / `to`,
`limit`, opaque `cursor`), return unmodified `Response` objects and preserve
HTTP errors and cancellation.

### Loaded engine identity

For operational artifact evidence, `await client.reads().version({ signal })`
forwards `GET /v1/version` with `cache: "no-store"`. The raw response includes
the upstream node's reported loaded engine version and library hash. A missing
route, authentication failure or transport failure stays an error; there is no
direct-node fallback. This identifies only the responding upstream, not every
validator, and does not prove consensus compatibility or authorize a rollout. Use
`queryNodeVersion()` for a decoded `NodeVersion`.

### Optional native Rust gateway transport

Rust `proof-trading-sdk` 4.2.0 exposes `gateway::GatewayClient` with the optional
`gateway` feature. Default codec/WASM builds do not acquire an HTTP transport.
Its six explicit operations are `chain_identity`, `oracle_permissions`,
`account_valuation`, `submit_signed_bytes`, `submit_signed_bytes_with_evidence`
and `committed_receipt`. They use only the existing gateway routes, with no
direct-node fallback, signing, nonce allocation or hidden retry. The crate's own
[README](crates/proof-trading-sdk/README.md) covers the codec, signing and read
decoding for Rust integrators. For a trading bot, use the async
[`proof-sdk-rs`](crates/proof-sdk-rs/README.md) crate on
top of it: nonces, order helpers, receipts and typed reads.

Configure an HTTPS origin (HTTP requires a URL-normalized loopback IP, not a DNS
name; numeric IPv4 aliases that normalize to loopback are allowed), a
1ms–60s total request deadline and a response cap no larger than 1MiB. Defaults
are 10 seconds and 256KiB. Redirects, environment proxies and automatic retries
are disabled. An optional API key is sent only in `X-Api-Key` and is redacted
from diagnostics. Signed input is limited to 12,276 bytes, fitting the gateway's
default JSON body cap after base64 encoding. These are client resource bounds,
not production admission policy.

`SubmissionOutcome` distinguishes committed execution, CheckTx rejection,
pending execution and explicit pre-admission rejection. A transport/error body
or hash mismatch retains `GatewayError.reconcile_hash`: the transaction may
have landed, so retain its exact bytes and reconcile rather than re-sign.
`committed_receipt` requires the requested hash and a positive committed height;
not-found/not-indexed errors never clear pending state. A code-zero receipt is
execution success, **not** an oracle permission certificate. Retry-After remains
an exact delay, an absolute HTTP date, or explicitly `Invalid`; callers must not
discard an invalid header and retry immediately.

`submit_signed_bytes_with_evidence` adds strict **per-attempt** refusal evidence
without changing the original method's behaviour. It returns
`SubmissionEvidence`, a `Submission<PreAdmissionRefusal>`: every outcome keeps
the locally calculated hash, and only `RejectedBeforeAdmission` carries the
typed `refusal`, so a refusal cannot disagree with its outcome. The original
method returns `Submission`, whose `RejectedBeforeAdmission` carries
`refusal: ()`. The gateway's `status` states where the submission ended
(`ok`, `error`, `refused`, `pending`) and the SDK reads only that: a
`refused` answer is a refusal, named by its `errorCode` (authorization, rate
limiting, maintenance, admission overload/verifier disconnection, unreadable
request). `error` text is never read, and nothing is inferred from which
fields are present. A body that states none of the four, a `refused` answer
with an `errorCode` this SDK does not know, or one that contradicts itself
(a `txHash` or `code` on a refusal) remains unresolved. Maintenance requires
the `paused` or `cancel-only` mode. These contracts are checked against
api-gateway 7.0.0 ([api-gateway#220](https://github.com/Proof-labs/api-gateway/pull/220);
`src/server.rs`, `src/exchange.rs`, `src/types/exchange_response.rs`). Qualify
the actual deployed gateway image against that contract before using the
evidence operationally; a loopback fixture is not deployment qualification.

A refusal describes **this one request only**. The SDK does not know a
journal's earlier attempts: preserve any previous ambiguity, and retire an
entry on this evidence only after independently establishing the sole-attempt
condition. Neither method retries, re-signs, allocates a nonce or changes live
state beyond the caller-requested POST. Receipts remain exact-hash reads;
not-found is never proof that the transaction cannot execute.

The evidence method retains a `Retry-After` header even if it is invalid or
duplicated. Only an absent header uses JSON `retryAfterMs`, rounding **up** to
the existing whole-second representation without overflow or shortening. Null,
negative, fractional, non-numeric, duplicate or overflowing JSON delay values
are invalid, not an absent hint; invalid rate-limit bodies do not qualify as
pre-admission evidence. The caller owns its quiet period and reconciliation;
this SDK performs no sleep or automatic resubmission.

For a deliberately read-only local contract probe, with no signing/key inputs:

```sh
cargo run -p proof-trading-sdk --features gateway --example gateway_oracle_probe -- \
  http://127.0.0.1:9080 EXPECTED_CHAIN 1
```

It checks chain identity before the permission read and reports both heights;
sequential reads are not a single atomic snapshot. Neither a successful probe
nor a committed market permission authorizes a portfolio action or release.

Position triggers are exact-position-generation brackets. For an existing
bracket, `queryPositionTriggers()` returns its epoch; first attach must use the
epoch on the canonical account position read and must never guess `1`. Submit
action `0x25` (`SetPositionTriggers`) or `0x26`
(`CancelPositionTriggers`). A set replaces the whole bracket atomically,
requires at least one limb, and each limb carries an explicit IOC collar of
`1..=ENGINE_TRIGGER_SLIPPAGE_CEILING_BPS` (currently 1000) basis points under
the engine admission rule; clamp to that constant. The SDK wire validators
retain the wider `1..=9999` range for compatibility; encoding does not guarantee
engine admission. Owner defaults to the loaded signer; a version-active trading agent
passes the delegated owner explicitly and the engine verifies the grant.

The legacy `queryTriggerMarketConfigs()` read and `SetTriggerMarketConfig`
submission API have been removed. Delete policy lookups and enabled checks before
placing TP/SL; no replacement availability lookup is needed. Use the current
position epoch and an explicit per-limb IOC collar. The engine validates the
request; successful placement does not guarantee a fill.

Historical retired-action (`SetTriggerMarketConfig`) proposal decoding and
content hashes remain available; the policy-registry decoders for
`/v1/triggers/markets` are removed. `DecodedAdminAction`
and `DecodedAction` include retired actions for inspection. Use the exported
`isSubmittableAction(decoded.action)` guard before passing a decoded transaction
to a typed submission API. The guard excludes retired governance actions; it
does not assert engine admission or signing authority. Low-level encoding and
signing retain the wire contract; the engine rejects retired proposals and approvals.
Proposal content hashes remain available for historical verification.

Before upgrading, remove retired trigger-policy methods from capability probes
and read tests. Governance consumers must handle historical
`SetTriggerMarketConfig` proposals as read-only: retain their detail rendering,
remove creation and approval paths, and narrow `proposal.action` before assigning
it to `AdminAction`. The Python removals also require a Python major release;
update callers of `trigger_market_configs()` and the retired builder together.

`queryTriggerStatus()` is deprecated: `GET /v1/triggers/status` is deleted
upstream (the node dropped it with its activation gates, exchange#619,
genesis-first; the gateway drops it in gateway 4.0.0, api-gateway#175). Trigger
actions are permanently active, so there is nothing to read, and the call
rejects with an `API error` once a gateway or node stops serving the route. It
will be removed in the next major version.
`queryPositionTriggerHistory()` returns immutable owner-bearing lifecycle
events; `queryTriggerMarketHistory()` returns the shared market
deferred/resumed stream. Both history methods always use the gateway, return an
opaque filter-bound cursor, and preserve every coordinate/id as a decimal
string—pass those strings and the cursor through unchanged.

### Actions

The `Action` type is a discriminated union. Every action is:

```typescript
type Action = TraderAction | OperatorAction | GovernanceAction;

type TraderAction =
  | { type: "PlaceOrder"; data: PlaceOrder }
  | { type: "PlaceOrders"; data: PlaceOrders }
  | { type: "CancelOrder"; data: CancelOrder }
  | { type: "CancelOrders"; data: CancelOrders }
  | { type: "CancelAllOrders"; data: CancelAllOrders }
  | { type: "CancelReplaceOrder"; data: CancelReplaceOrder }
  | { type: "MarketOrder"; data: MarketOrder };
// … more trader actions — see src/types.ts
```

Trading integrations use `TraderAction` and can type their calls against it to
keep operator actions out of autocomplete. `submitTx` still accepts the full
`Action` union.

#### Placing and cancelling orders

Orders and cancels go in batches of 1 to `MAX_ORDERS_PER_BATCH` (100) under
one signature; `placeOrder`, `marketOrder`, `cancelOrder` and the other
single-order calls send a batch of one and return the same `{ tx, orders }`.
A rejected order does not fail the batch: each order's outcome is `resting`,
`executed` (with `requestedQuantity`, `filledQuantity` and the `unfilled`
reason) or `rejected` with its code; a cancel is `cancelled` or `refused`.
A non-zero `tx.code` means the batch was refused as a whole before any order
ran (for example an agent without authority for the owner): nothing applied
and `orders` is `null`. A batch of 0 or more than 100 orders is refused by the
SDK before signing. A trading rule (tick, lot, margin,
reduce-only, market status, unknown order) rejects only its order, in a
transaction with code 0, so check each outcome, not `tx.code`. An
`atomicBasketOrder` is all or nothing: a failed leg fails the transaction and
every leg is reported `rejected` with that code.

```typescript
const { tx, orders } = await client.placeOrders([
  { market: 1, side: Side.Buy, price: 66_740_000_000n, quantity: 50n },
  {
    kind: "market",
    market: 1,
    side: Side.Sell,
    quantity: 50n,
    worstPrice: 66_500_000_000n,
  },
]);
for (const o of orders ?? []) {
  if (o.outcome === "rejected") console.log(o.code, o.error?.name);
}
```

`orders` is `null` when `tx` has no executed verdict: refused as a whole
(`tx.error`), pending (reconcile with `waitForDelivery(tx)`, then
`placementsOf`), or `outcome: "unreadable"`: it executed but its order event
did not decode, so reconcile by hash and never resubmit.

`closePosition(market)` sends a reduce-only market order against the position
it reads and returns `{ kind: "sent", tx, order }` (the close can be
`rejected`: 12 unaffordable, 35 already flat), or `{ kind: "nothingToClose" }`
on a flat account.

#### SetUserMarketLeverage availability

SDK encoding support is retained, but ordinary-account submission is unsupported
in exchange revision `5f172568`: [node admission rejects action `0x16`](https://github.com/Proof-labs/exchange/blob/5f1725688bc4034ddf58547b9fb1ac939048dacb/exchange-node/check_tx.go#L466-L492).
The separate governed [`ExecInsuranceFund` path](https://github.com/Proof-labs/exchange/blob/5f1725688bc4034ddf58547b9fb1ac939048dacb/exchange-core/src/engine/governance/insurance_action.rs#L21-L70)
permits it for the pool's insurance account.

The setting affects **initial margin only**: `max(market.im_bps, user_im_bps)`,
with `0` using the market default. [Maintenance margin and liquidation thresholds are unchanged](https://github.com/Proof-labs/exchange/blob/5f1725688bc4034ddf58547b9fb1ac939048dacb/exchange-core/src/scenario_margin.rs#L168-L181).
Ordinary-account support remains deferred in [#360](https://github.com/Proof-labs/trading-sdk/issues/360).

#### Operator actions (privileged)

`OperatorAction` covers oracle-feeder, oracle-key and bridge-operator actions —
e.g. `SubmitOracleObservation`, `ResolveEvent`, `VoteDeposit`. Markets are created and
changed only through governance (`CreateMarket` and `UpdateMarketFees` inside
`ProposeAdminAction`). **A trading
integration never needs these.** Each is gated by a dedicated engine allowlist
or the market's oracle policy, so codec availability grants nothing without an
operator-provisioned key. See [AGENTS.md](AGENTS.md) → "Operator actions".
Porting a harness off the retired `OracleUpdate`, `OracleUpdateComposite`,
`RunFundingTick` or `/testing` surfaces: see the
[operator harness migration guide](docs/operator-harness-migration.md).

The SDK's Squads-index payout helpers are for legacy direct transfers from the
Squads payout vault. Do not use `RecordWithdrawalPayout`, `VoteWithdrawalPaid`,
or `VoteWithdrawalPayoutDead` for hot-vault withdrawals. This SDK does not
provide the versioned terminal votes for the hot-vault route.

On the planned hot-vault route, a finalized `Executed` Squads proposal
establishes queue admission, not payment. The Solana bridge program pays the
recipient from the hot vault. Each Paid voter must independently verify the finalized
canonical Solana withdrawal record in state `Paid`. The DevNet plan calls for
three matching votes from a roster of four bridge operators. The engine requires
at least three matching votes, or the active operator receipt registry's
threshold if that is higher (DEC-325).

Rely on the refusal behavior below only after verifying that the active
engine build includes the [Exchange refusal handler for funded Paid votes](https://github.com/Proof-labs/exchange/blob/4e82b302e17e7599f58613cefce65abbdc915a6c/exchange-core/src/engine/bridge_votes/terminal_withdrawal.rs#L201-L212).

Proof checks an otherwise valid `RecordWithdrawalSettlement` Paid vote against
the operator's live vote in the current registry epoch. Different evidence
yields `ConflictingEvidence` in the execution log. The same evidence with
the same or an older signing time yields `DuplicateOperator`. Both use
[code 146 (`BridgeVoteInvalid`)](https://github.com/Proof-labs/exchange/blob/4e82b302e17e7599f58613cefce65abbdc915a6c/exchange-wire/src/types.rs#L6180).
Use the code to classify the refusal and the log for diagnostics.

The planned refund paths require different finalized Solana evidence:

- An admitted withdrawal requires a finalized `Cancelled` withdrawal record.
- A never-admitted withdrawal requires finalized exclusion after its request
  deadline. The active hot authority records permanent exclusion at the same
  canonical withdrawal address used for admission. Neither an absent record
  nor an expired attempt proves exclusion.

Proof refunds only after a quorum of bridge operators votes on the same
finalized evidence. Neither refund path is available in this SDK.

#### Governance actions (admin multisig)

`GovernanceAction` covers the signer-registry multisig:

```typescript
type GovernanceAction =
  | { type: "ProposeAdminAction"; data: ProposeAdminAction }
  | { type: "ApproveAdminAction"; data: ApproveAdminAction }
  | { type: "RejectAdminAction"; data: RejectAdminAction }
  | { type: "EmergencyAdminAction"; data: EmergencyAdminAction };
```

`ProposeAdminAction` and `ApproveAdminAction` carry one `AdminAction` (create a
market, attach a conditional, schedule an upgrade, and the rest);
`EmergencyAdminAction` carries one single-signer `EmergencyAction`. Each is
refused unless the signer is in the current admin signer registry.

### Options

```typescript
interface ExchangeClientOptions {
  gatewayUrl?: string; // default: https://api.dev.proof.trade — the single endpoint
  chainId?: string; // default: "exchange-devnet-1"
  useGateway?: boolean; // default: true — route ALL traffic through the gateway
  apiKey?: string; // gateway API key (optional)

  // Internal direct-node overrides — only consulted when useGateway: false
  // (in-cluster tools, scenario harness). Derived from gatewayUrl when
  // omitted (local gateway 9080 → 26657 / 8080).
  rpcUrl?: string;
  apiUrl?: string;
  wsUrl?: string;
}
```

`gatewayUrl` is the single source of truth: under the default
`useGateway: true` everything — submission, reads, transaction-status polling,
chain status/blocks (`/v1/status`, `/v1/block`, `/v1/block_results`), chain-id
resolution, and the WebSocket feed — goes through it. External clients should
set only this.

When `chainId` is omitted, the SDK auto-resolves it on first submit from the
gateway's `/v1/status` (or `${rpcUrl}/status` on the direct-node path). Pinning
`chainId` explicitly is still recommended for production — it keeps signatures
deterministic across SDK rebuilds.

For a local development stack, point the client at your local gateway; the
node URLs are derived from it (override `rpcUrl` / `apiUrl` if your ports
differ from the 26657 / 8080 convention):

```typescript
const client = new ExchangeClient({
  gatewayUrl: "http://localhost:9080",
  chainId: "proof-dev",
});
```

## Transaction results

`POST /exchange` on the gateway is **synchronous on the on-chain result**
([api-gateway#90](https://github.com/Proof-labs/api-gateway/pull/90)): it parks the
response on the CometBFT tx hash and answers with the chain's own `code`, `log`,
`height` and per-tx `events`. So a submit costs **one round-trip**, not a submit plus
a poll loop — the original complaint (`exchange-issues-2026-06-08` H14) measured that
loop at 9 s+ under load.

The SDK reads that shape and stops working for it:

| Gateway answers                                               | `TxResult`                                                                               | Does the SDK poll?                                                                                                                                                                                                             |
| ------------------------------------------------------------- | ---------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| HTTP 200 engine verdict with `code` and `height`              | `ok` / `engine`, with `height` + `events`                                                | **No** — execution is known.                                                                                                                                                                                                   |
| HTTP 200 `status: error`, nonzero numeric `code`, no `height` | `engine`                                                                                 | **No** — a terminal rejection.                                                                                                                                                                                                 |
| `status: pending`                                             | `timeout`                                                                                | **Yes** — the gateway broadcast it but couldn't report the outcome in time (park deadline, duplicate in flight, unreadable result). The tx may still commit, so it is reconciled by hash — **not** reported as a rejection     |
| Valid `status: refused` envelope                              | `transport` (code 1 for HTTP 200, else the HTTP status), gateway `errorCode` and message | **No** — this attempt was not admitted. Correct `InvalidRequest`; `EncodingError` is a gateway failure. Any later retry depends on the reason, not HTTP status alone. Earlier ambiguous attempts still require reconciliation. |
| Malformed or contradictory refusal                            | `timeout`, local transaction hash                                                        | **Yes** — the response does not prove non-admission.                                                                                                                                                                           |
| Other legacy or proxy response                                | Compatibility decoding or HTTP fallback                                                  | Only unresolved submissions are reconciled; an HTTP error is not an engine verdict.                                                                                                                                            |

A legacy HTTP 200 `{status:"ok"}` without `code` or `height` remains a CheckTx
acknowledgement, not proof of execution, so inclusion is still polled.

Python raises `PreAdmissionRefusal` for validated admission refusals and internal
`EncodingError` refusals, including HTTP 500. Catch it for those responses rather
than treating them as ambiguous submissions or unstructured transport errors;
its `error_code`, `message` and
`status_code` preserve the gateway reason. Refusals at HTTP 401, 403, 429 and other
5xx responses, including `Maintenance` and `Unavailable`, keep their existing
exceptions. `SubmissionPending.tx_hash` is the
hash to reconcile when a refusal is malformed or contradictory.

**Read `code` from the field, not from the message.** The gateway still sends the
long-standing `"<code>: <message>"` format in `error` (so older clients that parse the
code back out of it keep working), and `log` carries the chain's message verbatim. New
code should read the structured `code` field: it is authoritative and needs no parsing.

### Engine upgrade retries

Code `152` (`UpgradeMaintenanceWindow`) without a block height means the node
refused this submission before execution. The `log` gives the planned upgrade
height. Check `client.status()` and retry once `latestHeight` reaches that
height. Order cancels can also receive this refusal.

The maintenance refusal does not cache the signed transaction or consume
its nonce. If the signed bytes are still within the action's nonce window,
you can resend them with `submitSignedTxCommit`. If an earlier submission of
the same transaction had an unknown outcome, reconcile its hash before
signing a replacement.

### Order of actions within a block

Every cancel (`CancelOrders`, `CancelClientOrders`, `CancelAllOrders`) in a
block runs before every order-placing action (`PlaceOrders`, `AmendOrder`,
`CancelReplaceOrder`, `AtomicBasketOrder`),
whatever their `seq`. A cancel sent in the same block as the order it targets
finds nothing to cancel; send it after the order lands.

### Basket slippage

`AtomicBasketOrder`'s `maxSlippageBps` bounds the basket's **net** slippage:
each leg is measured from its own mark just before it fills, adverse slippage
counts against the budget and price improvement counts for it, weighted by
notional. A leg that fills better than its mark can't trip the budget, so use
each leg's limit price to cap how far that leg sweeps.

## Rate limits

A request must pass two token buckets. Over either, the gateway answers 429
with `Retry-After` (and `retryAfterMs` in the body); wait that long.

| Limit       | Applies to                                     | Devnet           |
| ----------- | ---------------------------------------------- | ---------------- |
| Per IP      | every request from one IP, all routes together | 150/s, burst 100 |
| Per account | signed submissions, keyed on the signing key   | 100/s, burst 200 |

Orders and cancels draw on separate per-account buckets, so a burst of
cancels is not slowed by order traffic. An agent key has its own budget,
separate from its owner's. On a WebSocket, subscribe and unsubscribe messages
have a per-connection budget of 64/s, burst 256; pushed data is never limited.

## WebSocket streams

The SDK exposes the gateway's native multiplexed feed on `/ws`. Account
events, trades and the orderbook are channels on that one shared connection
(`subscribeAccount`, `subscribeTrades`, `subscribeOrderbook`). The connection
auto-reconnects and re-subscribes; every subscription returns an unsubscribe
function, and `disconnect()` closes the feed.

The gateway pings every 30 s and closes a socket that hasn't answered within
60 s. The SDK clients answer pings automatically.

The WS base URL defaults to `gatewayUrl` with its scheme swapped to `ws`/`wss`.
If your local stack serves WebSockets on a separate port, set `wsUrl`
explicitly (e.g. `ws://localhost:9091`).

```typescript
// Account events: a snapshot frame, then live event frames
// (`orderUpdate`, `fill`, `positionUpdate`, liquidation events, ...).
// Defaults to the connected signer's address; pass `owner` to watch another.
const unsub = client.subscribeAccount((frame) => {
  if (frame.type === "snapshot") return;
  console.log(frame.type, frame.eventType, frame.payload);
});

// Orderbook: a `snapshot` frame (`bids` / `asks` levels), then one `update`
// frame per changed level (a zero `totalQuantity` empties the level).
const unsubBook = client.subscribeOrderbook(1, (frame) => {
  console.log(frame);
});

// One-shot snapshot over a connection of its own (never a cached book);
// rejects with FeedSubscriptionError when the gateway refuses the market:
const book = await client.orderbookSnapshot(1);

// later:
unsub();
unsubBook();
client.disconnect(); // closes everything
```

**Reconnect recovery.** A reconnect restores the account snapshot and, by
default, the account events missed while disconnected: the SDK reads
`/v1/history/account-events` back to the last event it delivered (or to the
previous snapshot's `height` when none was delivered), delivers the newer rows
in history order (marked `backfilled: true`), then the live frames that
arrived meanwhile, skipping any that history already delivered. It retries
while `/v1/history/status` shows history has not indexed up to the new
snapshot's `height`. Events are matched on `height` + `txHash` +
`eventIndex` + `eventType` + `txIndex`, a missing position matching any,
since history serves `tx_position` only when one block carries the same
transaction hash more than once. The settlement names
`conditional_settled` /
`conditional_voided` read as their canonical history names `condition_met` /
`condition_not_met`. A snapshot marked `snapshot: "resent"` (sent because
another listener joined) is not a reconnect. `onRecovery` reports each
reconnect's outcome once: `backfilled`, `unverified` (the snapshot carries no
`height`, so history's coverage cannot be checked), `unsupported` (a gateway
older than 7.9.0 sends no `txHash` / `eventIndex`; live delivery carries on),
`boundaryNotFound`, `historyBehind` or `failed`. Pass `recover: false` to turn
it off. Python's `AccountEventStream` does the same (`recover`,
`on_recovery`, `RecoveryStatus`); build it with
`client.account_event_stream(owner)` so its history reads use the gateway URL
even when `/ws` is on its own port.

**Auth.** Account subscriptions require auth only when the gateway runs with
`--api-key`. Because a browser `WebSocket` cannot send the `X-Api-Key` header,
the SDK uses the gateway's signed subscription auth: with a private key or
external signer connected it signs the stream-auth message and adds
`public_key` / `signature` / `timestamp_ms` to the `accountEvents` subscribe
message automatically, re-signing on every reconnect. Pass `auth: false` for an
unsigned watch-only subscription; devnet refuses an unsigned `accountEvents`
subscribe with 401.

## Wire Format

Transactions are MessagePack positional arrays:

```
[2, action_type, seq, payload, pubkey(32B), signature(64B)]
```

The signature covers
`DOMAIN_PREFIX(16B) || chain_id(32B) || action_type(1B) || seq(8B BE) || payload`.
The 32-byte `chain_id` binding closes the cross-chain replay vector.

A key registered on chain with `RegisterKey` (Ed25519, ML-DSA-65 or FN-DSA-512) signs a
version 3 envelope, which names the key's address instead of carrying the key:

```
[3, action_type, seq, address(20B), payload, signature]
```

Its signature covers
`"ProofExchange-v4"(16B) || chain_id(32B) || 3(1B) || action_type(1B) || seq(8B BE) || address(20B) || payload`.
To sign everything with one, make it the client's signer:

```ts
await client.ready();
const key = generateRegisteredKey(KeyScheme.MlDsa65); // keep key.seed secret
client.setRegisteredKey(key);
await client.submitTx({
  type: "RegisterKey",
  data: { key: registeredPublicKey(key) },
});
// The key signs any action from the next block; the account is
// client.getAddressHex(). To approve it as an agent, pass that 20-byte
// address as `agentPubkey`.
```

An ML-DSA-65 key signs one order, cancel or amend at a time: the engine refuses
a longer list or basket with `BatchNotAllowed` (162). To batch, use an FN-DSA-512
or Ed25519 key, or approve one as the account's agent.

`signAndEncodeRegistered` and `submitRegisteredTx` sign a single transaction
with a registered key and leave the client's signer alone.

`seq` is a timestamp nonce — a millisecond Unix timestamp chosen by the client.
The SDK allocates via `max(now_ms, last_nonce + 1)`. The engine validates
against a sliding window and rejects replays with code 21.

The full action set and payload layouts are defined in `src/types.ts` and
`src/codec.ts` — these are the wire contract.

## Layout

| Path                            | Contents                                             |
| ------------------------------- | ---------------------------------------------------- |
| `src/client.ts`                 | `ExchangeClient` — submit, queries, nonce allocation |
| `src/codec.ts`                  | MessagePack encode/decode, signed-envelope assembly  |
| `src/crypto.ts`                 | Ed25519 sign/verify, keypair + owner derivation      |
| `src/types.ts`                  | Action types and payload shapes (wire contract)      |
| `src/errors.ts`                 | Typed engine/gateway error surface                   |
| `examples/connect-and-trade.ts` | End-to-end example                                   |
| `src/scenarios/`                | Matching/liquidation scenario tests                  |

## Test

```bash
npm test        # vitest: codec round-trips, signing, client, scenarios
npm run build   # tsc -> dist/
```

## Agent / Claude integration

See [AGENTS.md](AGENTS.md) for guidance on using this SDK with AI agents
(Claude, Cursor, Copilot, etc.).

## License

Apache-2.0.

### Rolling market statistics (F23/UI18)

```typescript
import { queryMarketStats } from "@proof-labs/trading-sdk";

const snapshot = await queryMarketStats(client.reads(), [1, 2], { signal });
```

The batch accepts 1–50 distinct market IDs (0–2147483647) and uses
`GET /v1/history/market-stats` through the configured gateway. The raw
`client.reads().marketStats({ markets: [1, 2] }, { signal })` read preserves the
upstream `Response`; the helper validates the response and requested market
coverage. It returns a true trailing 24-hour window, including the start and
excluding the end, together with the indexer's committed frontier and freshness.

All numeric quantities remain strings: prices are integer micro-USDC; volume
is available both as raw contracts and exact decimal USDC **dollars** already
adjusted for the market's `sz_decimals`. Open interest is raw contracts **per
side**, so divide each side by `10 ** sz_decimals` for base units; adding long
and short double-counts matched exposure. Price change is signed decimal basis
points relative to the last trade at or before the window start. A missing
baseline leaves change null, even when volume is available. Treat null as
unavailable, never zero. Top-level status describes frontier freshness; inspect
market status, `unavailable_reason` and `open_interest_unavailable_reason` too.
The server freshness budget is `stale_after_seconds`; the application must age
cached responses and label stale data. None of these reads authorize trading.
