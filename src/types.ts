import type { ExecErrorInfo } from "./errors.js";
import type {
  OrderPlacement,
  OrdersCancelledEvent,
  OrdersPlacedEvent,
} from "./order-lists.js";

/** 20-byte account address (derived from Ed25519 public key). */
export type Address = Uint8Array;

/** Order side. */
export enum Side {
  /** Buy / long. */
  Buy = 1,
  /** Sell / short. */
  Sell = 2,
}

/**
 * Time-in-force policy for a limit order. Controls how unmatched
 * quantity is handled after crossing the book.
 *
 * Wire encoding: msgpack enum variant (`Gtc`, `Ioc`, `Fok`).
 */
export enum TimeInForce {
  /** Good-Till-Cancelled: unmatched quantity rests on the book. The default. */
  Gtc = 0,
  /** Immediate-Or-Cancel: unmatched quantity is dropped after crossing. */
  Ioc = 1,
  /** Fill-Or-Kill: fully fill immediately or reject without mutation. */
  Fok = 2,
}

// ---------------------------------------------------------------------------
// Action type constants (wire bytes 0x01–0x0D)
// ---------------------------------------------------------------------------

/**
 * Wire-format action type identifiers. Each value is a single byte.
 * Retired, never reassigned: 0x01 `PlaceOrder`, 0x02 `CancelOrder`, 0x03
 * `OracleUpdate`, 0x04 `MarketOrder`, 0x05 `Deposit`, 0x06 `Withdraw`, 0x07
 * `CreateMarket`, 0x09
 * `ConfirmDeposit`, 0x0A `ConfirmWithdrawal`, 0x0B `FailWithdrawal`, 0x10
 * `UpdateMarketFees`, 0x12 `RunFundingTick`, 0x13 `SetAccountFeeOverride`,
 * 0x14 `OracleUpdateComposite`, 0x15 `FailDeposit`, 0x17 `ClosePosition`,
 * 0x18 `CancelClientOrder`, 0x22 `ConfirmWithdrawalReceipt`, 0x23
 * `FailWithdrawalReceipt`, 0x24 `AuthorizeWithdrawal` and 0x2E
 * `ClaimWithdrawalPayout`. Order batches are on 0x35-0x37; the single-order
 * names stay as aliases of the batch byte they encode on. Bridge operators
 * vote instead of submitting receipts, and markets are created and changed
 * only through the admin quorum (`ProposeAdminAction`).
 */
export const ActionType = {
  /** Place 1 to {@link MAX_ORDERS_PER_BATCH} limit or market orders for one
   *  account. */
  PlaceOrders: 0x35,
  /** One limit order: a `PlaceOrders` of one. */
  PlaceOrder: 0x35,
  /** One market order: a `PlaceOrders` of one market entry. */
  MarketOrder: 0x35,
  /** Cancel 1 to {@link MAX_ORDERS_PER_BATCH} resting orders by order ID. */
  CancelOrders: 0x36,
  /** One cancel by order ID: a `CancelOrders` of one. */
  CancelOrder: 0x36,
  /** Cancel 1 to {@link MAX_ORDERS_PER_BATCH} resting orders by client order ID. */
  CancelClientOrders: 0x37,
  /** One cancel by client order ID: a `CancelClientOrders` of one. */
  CancelClientOrder: 0x37,
  /** Amend 1 to {@link MAX_ORDERS_PER_BATCH} resting orders in place. */
  AmendOrders: 0x38,
  /** Oracle-policy source observation relayed by the feeder. */
  SubmitOracleObservation: 0x2d,
  /** User requests a USDC withdrawal to a Solana address. */
  WithdrawRequest: 0x08,
  /** Owner requests a funded withdrawal with finalized Solana Clock evidence. */
  RequestFundedWithdrawal: 0x3d,
  /** Atomically replace a whole-position stop-loss/take-profit bracket. */
  SetPositionTriggers: 0x25,
  /** Cancel the bracket attached to an exact position generation. */
  CancelPositionTriggers: 0x26,
  /** Approve a delegate agent wallet to trade on the owner's behalf. */
  ApproveAgent: 0x0c,
  /** Revoke a previously approved agent wallet. */
  RevokeAgent: 0x0d,
  /** Register a public key under its address (0x39), so it can sign
   *  version 3 envelopes. Signed in a version 3 envelope by that key. */
  RegisterKey: 0x39,
  /** Resolve an event with a YES/NO outcome (0x27). */
  ResolveEvent: 0x27,
  /** Create a derived sub-account under the signing master (0x28). */
  CreateSubAccount: 0x28,
  /** Move balance between a master and one of its sub-accounts (0x29). */
  SubAccountTransfer: 0x29,
  /** One operator-registry member's vote to settle a pending withdrawal as
   *  `Paid` (0x30). Each member submits its own vote; the engine aggregates
   *  distinct signatures and settles at the roster's threshold. */
  VoteWithdrawalPaid: 0x30,
  /** One bridge operator's signed record of the Squads vault payout it
   *  proposed for a pending withdrawal (0x31); the first record fills the
   *  withdrawal's payout slot. */
  RecordWithdrawalPayout: 0x31,
  /** One operator-registry member's vote to credit one observed Solana
   *  deposit (0x32). Aggregated and settled like `VoteWithdrawalPaid`. */
  VoteDeposit: 0x32,
  /** One operator's vote to pause the bridge (0x33); the roster threshold
   *  pauses it, and only the admin quorum unpauses. */
  VotePauseBridge: 0x33,
  /** One operator's vote that a recorded payout is dead (0x34); the roster
   *  threshold clears the withdrawal's payout slot. */
  VoteWithdrawalPayoutDead: 0x34,
  /** User picks a per-market initial-margin override capped by the
   *  market's risk floor. `user_im_bps == 0` clears the override.
   *  Engine takes max(market.im_bps, user_im_bps) on every IM check.
   *  BE-16. */
  SetUserMarketLeverage: 0x16,
  /** Cancel all resting orders for an owner, optionally market-scoped. */
  CancelAllOrders: 0x19,
  /** Atomically cancel one resting order and place its replacement. */
  CancelReplaceOrder: 0x1a,
  /** Amend one resting order in place while preserving its exchange order ID. */
  AmendOrder: 0x1b,
  /** Native all-or-revert multi-leg basket order. */
  AtomicBasketOrder: 0x1c,
  /** Signed admin-multisig governance proposal. */
  ProposeAdminAction: 0x1e,
  /** Signed admin-multisig governance approval (carries full proposal context). */
  ApproveAdminAction: 0x1f,
  /** Signed admin-multisig governance rejection. */
  RejectAdminAction: 0x20,
  /** Signed single-signer emergency action (pause/halt/reduce-only). */
  EmergencyAdminAction: 0x21,
} as const;

/** Union of all valid action type byte values. */
export type ActionTypeValue = (typeof ActionType)[keyof typeof ActionType];

// ---------------------------------------------------------------------------
// Action data types (field order matches Rust struct → MessagePack wire layout)
// ---------------------------------------------------------------------------

/** Place a limit order on the order book. */
export interface PlaceOrder {
  /** Market identifier (unique integer). */
  market: number;
  /** Account address of the order owner (20 bytes). */
  owner: Address;
  /** Order side: Buy (1) or Sell (2). */
  side: Side;
  /** Limit price in micro-USDC (6 decimal places, e.g., 66752340000 = $66,752.34). */
  price: bigint;
  /** Order quantity in contracts (integer lots). */
  quantity: bigint;
  /** Optional client-assigned order ID for tracking. */
  clientOrderId?: bigint | null;
  /** When true, the engine rejects the order if it would cross the book on
   *  placement (PostOnlyWouldCross, code 34). For makers who require
   *  maker-side fills. Defaults to false. */
  postOnly?: boolean;
  /** When true, the order may only reduce an existing position. Same-side
   *  orders, and orders with no position to reduce, are rejected
   *  (ReduceOnlyRefused, code 35); over-closing
   *  is clamped to the position size. Defaults to false. */
  reduceOnly?: boolean;
  /**
   * Time-in-force policy. Defaults to `TimeInForce.Gtc` for backward
   * compat. `TimeInForce.Ioc` drops any unfilled quantity after crossing
   * the book (no resting order). `TimeInForce.Fok` rejects unless the
   * visible crossing book can fill the whole order immediately.
   */
  timeInForce?: TimeInForce;
  /**
   * Optional whole-position SL/TP bracket attached at placement time
   * (pre-fill trigger). Installed on the position resulting from this
   * order's first fill; discarded if the order terminates without filling.
   * Encodes as the trailing `stop_loss`/`take_profit` wire fields (nil
   * when absent) added by proof-wire 2.1.0.
   */
  stopLoss?: TriggerLimb | null;
  /** Optional take-profit limb; see {@link PlaceOrder.stopLoss}. */
  takeProfit?: TriggerLimb | null;
}

/** Cancel an existing resting order by its engine-assigned ID. */
export interface CancelOrder {
  /** Engine-assigned order ID to cancel. */
  orderId: bigint;
  /** Account address of the order owner (20 bytes). Must match the order's owner. */
  owner: Address;
}

/** Cancel an existing resting order by the caller's client-assigned ID. */
export interface CancelClientOrder {
  /** Account address of the order owner (20 bytes). */
  owner: Address;
  /** Client-assigned order ID to cancel. */
  clientOrderId: bigint;
}

/** Most orders one batch (`PlaceOrders`, `CancelOrders`,
 *  `CancelClientOrders`) carries; the wire refuses 0 or more than this. */
export const MAX_ORDERS_PER_BATCH = 100;

/** A limit order of a {@link PlaceOrders}: a {@link PlaceOrder} without its
 *  owner. `kind` may be omitted. */
export type LimitOrderEntry = Omit<PlaceOrder, "owner"> & { kind?: "limit" };

/** A market order of a {@link PlaceOrders}: a {@link MarketOrder} without its
 *  owner. */
export type MarketOrderEntry = Omit<MarketOrder, "owner"> & { kind: "market" };

/** One order of a {@link PlaceOrders}, limit or market. */
export type OrderEntry = LimitOrderEntry | MarketOrderEntry;

/** 1 to {@link MAX_ORDERS_PER_BATCH} limit or market orders for one account
 *  under one signature and nonce (action `0x35`). Each runs in turn as its
 *  own order would and stands or is refused on its own; the transaction
 *  succeeds and `orders_placed` reports every order. */
export interface PlaceOrders {
  /** Account every order is placed for (20 bytes). */
  owner: Address;
  /** The orders, run in this order. */
  orders: OrderEntry[];
}

/** Cancel 1 to {@link MAX_ORDERS_PER_BATCH} resting orders by order ID (action
 *  `0x36`); each cancel stands or is refused on its own. */
export interface CancelOrders {
  /** Account address of the orders' owner (20 bytes). */
  owner: Address;
  /** Engine-assigned order IDs to cancel, in order. */
  orderIds: bigint[];
}

/** Cancel 1 to {@link MAX_ORDERS_PER_BATCH} resting orders by client order ID
 *  (action `0x37`); each cancel stands or is refused on its own. */
export interface CancelClientOrders {
  /** Account address of the orders' owner (20 bytes). */
  owner: Address;
  /** Client-assigned order IDs to cancel, in order. */
  clientOrderIds: bigint[];
}

/** One entry of an {@link AmendOrders} batch. Either field may be omitted to
 *  keep the resting order's current value. */
export interface AmendEntry {
  /** Engine-assigned order ID to amend. */
  orderId: bigint;
  /** New limit price in microUSDC; omit/null to keep the current price. */
  newPrice?: bigint | null;
  /** New total quantity (including filled); omit/null to keep the current quantity. */
  newQuantity?: bigint | null;
}

/** Amend 1 to {@link MAX_ORDERS_PER_BATCH} resting orders in place (action
 *  `0x38`); each amend stands or is refused on its own. */
export interface AmendOrders {
  /** Account address of the orders' owner (20 bytes). */
  owner: Address;
  /** The amends, run in this order. */
  amends: AmendEntry[];
}

/** Cancel all resting orders for an account, optionally scoped to one market. */
export interface CancelAllOrders {
  /** Account address whose resting orders should be cancelled. */
  owner: Address;
  /** Optional market scope; omit/null to cancel across all markets. */
  market?: number | null;
}

/** Atomically cancel a resting order and place its replacement. */
export interface CancelReplaceOrder {
  /** Account address whose order should be cancelled/replaced. */
  owner: Address;
  /** Engine-assigned order ID to cancel. Mutually exclusive with `cancelClientOrderId`. */
  cancelOrderId?: bigint | null;
  /** Owner-scoped client order ID to cancel. Mutually exclusive with `cancelOrderId`. */
  cancelClientOrderId?: bigint | null;
  /** Replacement order market. */
  market: number;
  /** Replacement order side. */
  side: Side;
  /** Replacement limit price. */
  price: bigint;
  /** Replacement quantity. */
  quantity: bigint;
  /** Optional client-assigned ID for the replacement order. */
  clientOrderId?: bigint | null;
  /** Replacement post-only flag. Defaults to false. */
  postOnly?: boolean;
  /** Replacement reduce-only flag. Defaults to false. */
  reduceOnly?: boolean;
  /** Replacement time-in-force policy. Defaults to GTC. */
  timeInForce?: TimeInForce;
  /**
   * Optional whole-position SL/TP bracket for the replacement order
   * (pre-fill trigger; see {@link PlaceOrder.stopLoss}). The replaced
   * order's pending payload is always discarded — replacement is a full
   * payload replacement.
   */
  stopLoss?: TriggerLimb | null;
  /** Optional take-profit limb; see {@link CancelReplaceOrder.stopLoss}. */
  takeProfit?: TriggerLimb | null;
}

/** Amend a resting order without changing its exchange order ID. */
export interface AmendOrder {
  /** Account address whose order should be amended. */
  owner: Address;
  /** Engine-assigned order ID to amend. */
  orderId: bigint;
  /** Optional replacement price. Omit/null to keep the existing price. */
  newPrice?: bigint | null;
  /** Optional new total order quantity. Omit/null to keep the existing quantity. */
  newQuantity?: bigint | null;
}

/** Place a market order that crosses immediately against resting orders:
 *  immediate-or-cancel, sized level by level to what the account can afford. */
export interface MarketOrder {
  /** Market identifier. */
  market: number;
  /** Account address of the order owner (20 bytes). */
  owner: Address;
  /** Order side: Buy (1) or Sell (2). */
  side: Side;
  /** Order quantity in contracts (integer lots). */
  quantity: bigint;
  /** Optional client-assigned order ID for tracking. */
  clientOrderId?: bigint | null;
  /**
   * Optional whole-position SL/TP bracket attached at placement time
   * (pre-fill trigger; see {@link PlaceOrder.stopLoss}). A market order
   * has no limit price, so the bracket's placement mark is the current
   * mark. Encodes as the trailing wire fields added by proof-wire 2.1.0.
   */
  stopLoss?: TriggerLimb | null;
  /** Optional take-profit limb; see {@link MarketOrder.stopLoss}. */
  takeProfit?: TriggerLimb | null;
  /** Optional worst price: stops the walk through the book at this price.
   *  Bounds fills, not admission. */
  worstPrice?: bigint | null;
  /** When true, only reduces the position: refused with no position or on
   *  its side (code 35), clamped to the position's size. Defaults to false. */
  reduceOnly?: boolean;
}

/** Register a new perpetual market with its risk and fee parameters: the
 *  payload of the admin action `CreateMarket`, which the quorum authorizes. */
export interface CreateMarket {
  /** Market identifier (unique integer). */
  market: number;
  /** Initial margin requirement in basis points (e.g., 1000 = 10% = 10x max leverage). */
  imBps: number;
  /** Maintenance margin requirement in basis points (e.g., 500 = 5%). */
  mmBps: number;
  /** Taker fee rate in basis points (e.g., 5 = 0.05%). */
  takerFeeBps: number;
  /** Maker fee rate in basis points (e.g., 2 = 0.02%). */
  makerFeeBps: number;
  /** Funding interval in milliseconds (0 = funding disabled). */
  fundingIntervalMs: bigint;
  /** Maximum absolute funding rate per interval in basis points. */
  maxFundingRateBps: number;
  /**
   * Bad-debt pool the market belongs to. Markets in different pools are
   * insulated from each other's liquidation cascades. Optional — defaults
   * to 0 on the wire (matches the engine's `serde(default)`), so omitting
   * the field keeps a market in the shared pool 0.
   */
  poolId?: number;
  /**
   * Published size scale: order/position `quantity` is in units of
   * 10^-szDecimals of the base asset; the engine divides notional, fees and
   * margin by 10^szDecimals. MANDATORY: the engine struct has no `serde(default)`
   * for this field, so a payload that omits it is rejected at decode. The
   * scale is fixed at creation and immutable thereafter. Use 0 for
   * integer-unit sizing.
   */
  szDecimals: number;
  /**
   * Human-readable ticker / short symbol (e.g. `BTC`). Display/metadata only
   * — the engine never reads it. MANDATORY on the wire (no serde(default)).
   * 1 to 24 bytes of A-Z, 0-9 and '-', starting with A-Z (see
   * `validateTicker`); the SDK refuses any other value before signing.
   * Fixed at creation and immutable thereafter.
   */
  ticker: string;
  /**
   * Aggregate market open-interest cap in contracts. Omitted, null, and 0 all
   * mean uncapped and encode identically as the canonical 13-field payload
   * with an explicit 0 cap.
   */
  maxOpenInterest?: bigint | null;
  /**
   * Price grid in micro-USDC: order prices must be multiples of it. MANDATORY
   * and non-zero; the engine refuses creation with 0.
   */
  tickSize: bigint;
  /**
   * Quantity grid in contracts: order quantities must be multiples of it.
   * MANDATORY and non-zero; the engine refuses creation with 0.
   */
  lotSize: bigint;
}

/** User requests a USDC withdrawal to a Solana address. Debits balance immediately. */
export interface WithdrawRequest {
  /** Account address requesting the withdrawal (20 bytes). */
  owner: Address;
  /** Withdrawal amount in microUSDC (6 decimal places). */
  amount: bigint;
  /** Solana destination public key (Ed25519, 32 bytes). */
  solanaDestination: Uint8Array; // 32 bytes
}

/** Finalized Solana Clock observation shared by the withdrawal's operators. */
export interface ClockObservation {
  chainId: Uint8Array;
  solanaGenesisHash: Uint8Array;
  deploymentId: Uint8Array;
  finalizedBlockhash: Uint8Array;
  clockDigest: Uint8Array;
  finalizedSlot: bigint;
  unixTimestamp: bigint;
  registryEpoch: bigint;
}

/** One registry operator's signature over the withdrawal Clock observation. */
export interface WithdrawalClockShare {
  signer: Uint8Array;
  signature: Uint8Array;
}

/** Owner-signed debit using Clock evidence supplied by the bridge operators. */
export interface RequestFundedWithdrawal {
  owner: Address;
  /** Net withdrawal amount in microUSDC. */
  amount: bigint;
  /** Solana owner of the recipient token account. */
  destination: Uint8Array;
  observation: ClockObservation;
  shares: readonly WithdrawalClockShare[];
}

/**
 * Position of a USDC transfer inside its Solana transaction: the top-level
 * instruction index plus, for a transfer nested under a CPI, the inner
 * instruction index (`null`/omitted when the transfer is the top-level
 * instruction). Two transfers in one transaction share a signature and differ
 * only here. Encodes as a positional 2-element array `[topIndex, innerIndex]`.
 */
export interface DepositLocator {
  topIndex: number;
  innerIndex?: number | null;
}

/** Lifecycle status of a withdrawal record. Title-case strings are
 *  serde's default for unit variants — wire format is locked. */
export type WithdrawalStatus = "Pending" | "Completed" | "Failed" | "Unknown";

/** On-chain withdrawal record returned by `queryWithdrawal`. Mirrors
 *  `exchange-core::types::WithdrawalRecord` field-for-field. */
export interface WithdrawalRecord {
  /** Engine-assigned withdrawal id. */
  id: bigint;
  /** Account address that requested the withdrawal (20 bytes). */
  owner: Address;
  /** Withdrawal amount in microUSDC. */
  amount: bigint;
  /** Solana destination public key (Ed25519, 32 bytes). */
  solanaDestination: Uint8Array;
  /** Pending → Completed or Pending → Failed; never reverses. */
  status: WithdrawalStatus;
  /** Block height at which the request was admitted. */
  requestHeight: bigint;
  /** A quarantined withdrawal holds a payout record no operator vote can
   *  settle, so it refuses payout records until operators resolve it. Set
   *  by the `/v2/bridge/*` reads only. */
  quarantined?: boolean;
}

// ---------------------------------------------------------------------------
// Bridge custody reads (`/v2/bridge/*`)
// ---------------------------------------------------------------------------

/** The bridge's state (`/v2/bridge/status`): paused, active with the
 *  pending withdrawal count at or above the alert level
 *  (`WithdrawalBacklog`, an alert, never a refusal), or active. */
export type BridgeStatus = "Active" | "Paused" | "WithdrawalBacklog";

/** The governed Squads payout vault and its rent collector
 *  (`/v2/bridge/payout-config`): what every operator checks the on-chain
 *  multisig against before proposing or approving a payout. */
export interface BridgePayoutConfig {
  /** The Squads vault withdrawals pay from (32 bytes). Every payout record
   *  must name it. */
  payoutMultisig: Uint8Array;
  /** The wallet the vault's rent refunds go to (32 bytes). */
  opsWallet: Uint8Array;
}

/** One bridge operator: its ed25519 key, the operator's only identity. It
 *  signs the operator's votes, pause votes and payout records. */
export interface OperatorMember {
  /** The operator's 32-byte ed25519 verification key. */
  key: Uint8Array;
}

/** The operator receipt registry at one epoch
 *  (`/v2/bridge/registry[/{epoch}]`): the roster every vote and payout
 *  record verifies against. */
export interface OperatorRegistry {
  /** The deployment every vote and payout record must name (32 bytes). */
  deploymentId: Uint8Array;
  /** The epoch this roster was pinned to. */
  epoch: bigint;
  /** *m*: distinct operators required. */
  threshold: number;
  /** The roster, in registry index order. */
  members: OperatorMember[];
}

/** What an operator attests about a withdrawal's recorded payout.
 *  `Unknown` is a verdict this SDK does not name. */
export type PayoutVerdict = "Paid" | "Dead" | "Unknown";

/** One operator's vote on a pending withdrawal's recorded payout, with the
 *  key and signature, so a reader can re-verify it without trusting the
 *  aggregation. */
export interface WithdrawalPayoutVote {
  /** The operator's 32-byte ed25519 verification key. */
  voter: Uint8Array;
  registryEpoch: bigint;
  verdict: PayoutVerdict;
  /** The payout's Squads vault (32 bytes). */
  vault: Uint8Array;
  squadsTransactionIndex: number;
  /** The Unix time in milliseconds the operator signed at; the signature
   *  covers it. */
  signedAtMs: bigint;
  /** The operator's 64-byte signature over the vote message. */
  signature: Uint8Array;
}

/** A Squads payout a Dead threshold cleared from a withdrawal's slot. It
 *  can still have executed, so operators may vote it Paid. */
export interface ClearedPayout {
  /** The payout's Squads vault (32 bytes). */
  vault: Uint8Array;
  squadsTransactionIndex: number;
}

/** The Squads payout an operator recorded for a pending withdrawal. */
export interface WithdrawalPayoutReport {
  /** The registry key that signed the record (32 bytes). */
  recorder: Uint8Array;
  /** The Squads vault the payout pays from (32 bytes). */
  vault: Uint8Array;
  /** The recorded Squads vault-transaction index. */
  squadsTransactionIndex: number;
  /** The registry epoch the payout proposal was made under. */
  registryEpoch: bigint;
  /** Engine block time of the record, in Unix milliseconds. Operators
   *  approve only after it, so the payout's execute is never older. */
  recordedAtMs: bigint;
}

/** A pending withdrawal with what an operator needs to act on it: the
 *  record, the recorded payout, the votes so far and the payouts a Dead
 *  threshold cleared (`/v2/bridge/pending-withdrawals`). */
export interface PendingWithdrawal {
  withdrawal: WithdrawalRecord;
  /** The recorded Squads payout, if any. */
  payout?: WithdrawalPayoutReport;
  /** Votes on the recorded payout, and Paid votes on cleared ones. */
  votes: WithdrawalPayoutVote[];
  /** Payouts a Dead threshold cleared; a Paid vote may still name one that
   *  executed. */
  clearedPayouts: ClearedPayout[];
}

/** One page of the pending-withdrawals read. `nextCursor` is the id to
 *  resume after (the last scanned withdrawal id); `null` once exhausted. */
export interface PendingWithdrawalPage {
  rows: PendingWithdrawal[];
  /** Pass back as the route's `cursor` to continue; `null` = exhausted. */
  nextCursor: bigint | null;
}

/** One operator's vote on a pending deposit: the credit it observed. */
export interface PendingDepositVote {
  /** The operator's 32-byte ed25519 verification key. */
  voter: Uint8Array;
  registryEpoch: bigint;
  /** The receiving engine account (20 bytes). */
  owner: Address;
  amountMicroUsdc: bigint;
  /** The Unix time in milliseconds the operator signed at; the signature
   *  covers it. */
  signedAtMs: bigint;
  /** The operator's 64-byte signature over the vote message. */
  signature: Uint8Array;
}

/** A pending deposit: one transfer identity and every operator's vote on
 *  it (`/v2/bridge/pending-deposits`). Votes for different credits mean
 *  the operators currently disagree; the first credit to reach the roster
 *  threshold is agreed. */
export interface PendingDeposit {
  /** The transfer's Solana signature (64 bytes), half of the identity. */
  solanaTxSig: Uint8Array;
  /** Transfer instruction locator, the other half; absent is the legacy
   *  identity. */
  locator?: DepositLocator | null;
  votes: PendingDepositVote[];
}

/** A deposit the operator threshold agreed on whose credit is held, because
 *  it would pass a `SetDepositReceiptLimit` cap (error 151) or the bridge
 *  is paused. */
export interface AgreedDeposit {
  /** The receiving engine account (20 bytes). */
  owner: Address;
  amountMicroUsdc: bigint;
  /** The transfer's Solana signature (64 bytes). */
  solanaTxSig: Uint8Array;
  locator?: DepositLocator | null;
  /** The registry epoch whose roster agreed. */
  registryEpoch: bigint;
  agreedHeight: bigint;
  /** Engine block time of the agreement, in Unix milliseconds. */
  agreedAtMs: bigint;
}

/** A queued agreed deposit and its place in the credit queue. */
export interface QueuedDeposit {
  sequence: bigint;
  deposit: AgreedDeposit;
}

/** One page of the agreed-deposit credit queue
 *  (`/v2/bridge/agreed-deposits`), oldest first. `nextCursor` is the last
 *  scanned sequence; `null` once exhausted. */
export interface QueuedDepositPage {
  rows: QueuedDeposit[];
  nextCursor: bigint | null;
}

/** Why an agreed deposit is parked: its amount is over the per-deposit
 *  maximum or over the window cap, so no window can admit it, or the
 *  owner's balance cannot hold it (`BalanceOverflow`). `Unknown` is a cause
 *  this SDK does not name. */
export type ParkCause =
  "OverPerReceiptMax" | "OverWindowCap" | "BalanceOverflow" | "Unknown";

/** An agreed deposit no receipt window can admit. */
export interface ParkedDeposit {
  deposit: AgreedDeposit;
  cause: ParkCause;
  parkedHeight: bigint;
}

/** One page of parked deposits (`/v2/bridge/parked-deposits`).
 *  `nextCursor` is already in the route's cursor form (lowercase hex);
 *  `null` once exhausted. Pass it back verbatim. */
export interface ParkedDepositPage {
  rows: ParkedDeposit[];
  nextCursor: string | null;
}

/** One page of the pending-deposits read. `nextCursor` is the last scanned
 *  transfer identity, already in the route's cursor form (lowercase hex);
 *  `null` once exhausted. Pass it back verbatim. */
export interface PendingDepositPage {
  rows: PendingDeposit[];
  /** Pass back as the route's `cursor` to continue; `null` = exhausted. */
  nextCursor: string | null;
}

/** One optional limb of a whole-position protection bracket. */
export interface TriggerLimb {
  /** Trigger threshold in micro-USDC; must be non-zero. */
  triggerPrice: bigint;
  /** IOC execution collar in basis points. Engine admission accepts
   * `1..=ENGINE_TRIGGER_SLIPPAGE_CEILING_BPS`; wire validation retains
   * `1..=9999` for compatibility. */
  maxSlippageBps: number;
  /** Optional non-zero client correlation id for this limb. */
  clientTriggerId?: bigint | null;
}

/** Atomically replace the owner's complete stop-loss/take-profit bracket. */
export interface SetPositionTriggers {
  market: number;
  owner: Address;
  /** Current position generation read from `/v1/triggers/{owner}`. */
  expectedPositionEpoch: bigint;
  stopLoss?: TriggerLimb | null;
  takeProfit?: TriggerLimb | null;
  /** Optional non-zero idempotency/correlation id for the whole bracket. */
  clientGroupId?: bigint | null;
}

/** Cancel the active bracket for one exact position generation. */
export interface CancelPositionTriggers {
  market: number;
  owner: Address;
  expectedPositionEpoch: bigint;
}

/** Legacy admin tag 5 value; the current engine rejects this retired action. */
export interface RetiredTriggerMarketConfig {
  market: number;
  expectedCurrentVersion?: bigint | null;
  enabled: boolean;
  maxTriggerSlippageBps: number;
  maxMarkAgeMs: bigint;
  maxFuturePublishSkewMs: bigint;
  maxActiveBrackets: bigint;
}

/**
 * Approve a delegate keypair ("agent wallet") to trade on the owner's behalf.
 * The agent can place/cancel orders but CANNOT withdraw or move funds.
 */
export interface ApproveAgent {
  /** Account address granting the delegation (20 bytes). */
  owner: Address;
  /** Ed25519 public key of the agent wallet (32 bytes). */
  agentPubkey: Uint8Array; // 32 bytes
}

/** Revoke a previously approved agent wallet. */
export interface RevokeAgent {
  /** Account address revoking the delegation (20 bytes). */
  owner: Address;
  /** Ed25519 public key of the agent wallet to revoke (32 bytes). */
  agentPubkey: Uint8Array; // 32 bytes
}

/** Signature scheme of a registered key. The byte is the first byte of every
 *  address the scheme's keys own. */
export enum KeyScheme {
  /** 32-byte public key, 64-byte signature. */
  Ed25519 = 0x01,
  /** ML-DSA-65 (FIPS 204): 1,952-byte public key, 3,309-byte signature. */
  MlDsa65 = 0x02,
}

/** One validator of the set consensus runs (`GET /v2/validators`). */
export interface Validator {
  /** The address its key is registered under (20 bytes). */
  address: Address;
  scheme: KeyScheme;
  /** The registered public key; its length matches `scheme`. */
  key: Uint8Array;
  /** Voting power. */
  power: bigint;
}

/** A public key and its scheme; the length matches the scheme. */
export interface RegisteredPublicKey {
  scheme: KeyScheme;
  bytes: Uint8Array;
}

/**
 * Registers `key` under its address,
 * `scheme || keccak256(scheme || key)[..19]`, so it can sign version 3
 * envelopes from the next block. Sign it with `signAndEncodeRegistered`
 * using the key it registers; the engine refuses it in a version 2 envelope.
 * Registering a key again changes nothing.
 */
export interface RegisterKey {
  key: RegisteredPublicKey;
}

/** Branch of a binary event. */
export enum Branch {
  Yes = 1,
  No = 2,
}

/** Outcome of an event. */
export enum Outcome {
  Yes = 1,
  No = 2,
  Void = 3,
}

/**
 * BE-54: comparison operator used by the auto-resolve oracle modes.
 * `YES` fires iff `oracle_price <comparison> strike_price` (e.g.
 * `GreaterThan` means the event resolves YES when the oracle reading is
 * strictly greater than the strike). Equality on the boundary is
 * distinguished by the `OrEqual` variants. Mirrors the engine's
 * `PriceComparison` enum exactly.
 */
export type PriceComparison =
  "GreaterThan" | "LessThan" | "GreaterThanOrEqual" | "LessThanOrEqual";

/**
 * How an event's YES/NO outcome is determined at settlement. Carried
 * optionally on `CreateEvent`; `undefined` (the wire `nil`) means
 * `QuorumAttested`, the default: the admin quorum's `SettleEvent` names the
 * outcome. The two auto-resolve modes derive YES/NO from an on-chain oracle
 * reading and make the resolver's outcome a verifiable assertion (engine
 * recomputes and rejects on mismatch). Use `QuorumAttested` for events that
 * have no on-chain price (e.g. "did Apple announce X?").
 */
export type EventOracleSource =
  | {
      kind: "UnderlyingPriceVsStrike";
      strikePrice: bigint;
      comparison: PriceComparison;
    }
  | {
      kind: "MarketOracle";
      market: number;
      strikePrice: bigint;
      comparison: PriceComparison;
    }
  | { kind: "QuorumAttested" };

/**
 * Attach a conditional to an existing event (admin-actions inner tag `0x0a`):
 * the YES conditional book at `childMarketBase` and the NO book at +1, on
 * `underlyingMarket`, recorded on the event's attachment list and settling
 * through the event's two binaries. Governance-only: the quorum authorizes.
 */
export interface AttachConditional {
  eventId: number;
  /** An existing perpetual, not yet attached to this event. */
  underlyingMarket: number;
  /** `childMarketBase` = CPY, +1 = CPN; both ids must be free. */
  childMarketBase: number;
  imBps: number;
  mmBps: number;
  takerFeeBps: number;
  makerFeeBps: number;
  /** Open-interest cap for each conditional book, in the underlying's size
   * scale. The current engine requires a nonzero value. */
  maxOpenInterest?: bigint;
  /** Q, in microUSDC: each conditional book marks at the average of the
   *  prices to buy and to sell this notional against its book (DEC-293);
   *  `undefined` or `0n` marks at the underlying (encodes as 0). */
  /** Impact notional for each conditional book, in micro-USDC. The current
   * engine requires a nonzero value; omission encodes the wire default 0. */
  impactNotional?: bigint;
}

/** Create a derived sub-account under the signing master (0x28). */
export interface CreateSubAccount {
  /** The master account (20-byte address). */
  owner: Address;
  /** Non-zero id, unique per master. */
  subAccountId: number;
  /** 32-byte display name, zero-padded. */
  name: Uint8Array;
}

/** Move balance between a master and one of its sub-accounts (0x29). One
 *  side must be the master; the other a derived child. */
export interface SubAccountTransfer {
  owner: Address;
  from: Address;
  to: Address;
  /** Micro-USDC, greater than zero. */
  amount: bigint;
}

/** One bridge operator's record of a proposed legacy direct payout (0x31).
 *  Do not submit this action for a hot-vault withdrawal or its queue admission.
 *  On the legacy route, one bridge operator proposes and records the Squads
 *  transfer. The other bridge operators verify it against the engine's
 *  withdrawal record, approve and execute it, then vote `Paid`. The first
 *  record fills the payout slot, and a threshold of dead votes clears it.
 *  The operator's registry key signs the record, so any envelope signer may
 *  submit it. Build it with `signRecordWithdrawalPayout`. */
export interface RecordWithdrawalPayout {
  withdrawalId: bigint;
  /** The Squads vault the payout pays from (32 bytes); must equal the
   *  governed `payoutMultisig`. */
  vault: Uint8Array;
  /** The Squads vault-transaction index of the payout proposal. */
  squadsTransactionIndex: number;
  /** The bridge deployment, as the registry names it (32 bytes). */
  deploymentId: Uint8Array;
  /** The chain id the envelope is signed for (32 bytes). */
  chainId: Uint8Array;
  /** The registry epoch the proposal was made under: at most the current
   *  one, judged by that epoch's roster while it is retained. */
  registryEpoch: bigint;
  /** Unix ms the operator signed at, in the signed tail: no later than the
   *  executing block, within the vote lifetime, and after the bridge's last
   *  unpause; a vote counts for its lifetime from here. */
  signedAtMs: bigint;
  /** The recording operator's 64-byte ed25519 signature over the record
   *  message. */
  signature: Uint8Array;
}

/** One operator's vote to pause the bridge (0x33). The roster threshold of
 *  votes pauses it; only the admin quorum's `UnpauseBridge` lifts it. Build
 *  it with `signVotePauseBridge`. */
export interface VotePauseBridge {
  deploymentId: Uint8Array;
  chainId: Uint8Array;
  /** Must be the current registry epoch. */
  registryEpoch: bigint;
  /** Unix ms the operator signed at, in the signed tail: no later than the
   *  executing block, within the vote lifetime, and after the bridge's last
   *  unpause; a vote counts for its lifetime from here. */
  signedAtMs: bigint;
  signature: Uint8Array;
}

/**
 * One registry member's vote to settle a legacy direct withdrawal as `Paid`
 * (0x30). Do not submit this vote for a hot-vault withdrawal. The Squads
 * transaction index cannot attest finalized bridge execution.
 * Individually submittable — no combined proof: the engine aggregates
 * distinct member signatures and settles at the roster's threshold.
 * `signature` is a 64-byte ed25519 signature over the canonical vote
 * message (`PROOF_BRIDGE_VOTE_V1 || kind || …`), not the envelope signing
 * convention: the envelope signer is an untrusted courier. Build it with
 * `signVoteWithdrawalPaid`.
 */
export interface VoteWithdrawalPaid {
  /** Engine-assigned withdrawal ID. */
  withdrawalId: bigint;
  /** Payout vault bound by the vote (32 bytes). */
  vault: Uint8Array;
  /** Squads transaction index bound by the vote. */
  squadsTransactionIndex: number;
  /** The bridge deployment the withdrawal belongs to (32 bytes); rides the
   *  signed message, so a captured vote cannot settle on another
   *  deployment. */
  deploymentId: Uint8Array;
  /** The signing chain's id (32 bytes); rides the signed message, so a
   *  captured vote cannot replay on a second chain. */
  chainId: Uint8Array;
  /** The registry epoch the vote is bound to; must be the current one, so
   *  a rotation invalidates in-flight votes. */
  registryEpoch: bigint;
  /** Unix ms the operator signed at, in the signed tail: no later than the
   *  executing block, within the vote lifetime, and after the bridge's last
   *  unpause; a vote counts for its lifetime from here. */
  signedAtMs: bigint;
  /** 64-byte ed25519 signature over the canonical vote message; any other
   *  length does not decode. */
  signature: Uint8Array;
}

/** One registry member's vote that a recorded legacy direct payout was rejected
 *  on Squads (0x34). The roster threshold clears the payout slot.
 *  Do not submit this vote for a hot-vault withdrawal. */
export interface VoteWithdrawalPayoutDead {
  withdrawalId: bigint;
  vault: Uint8Array;
  squadsTransactionIndex: number;
  deploymentId: Uint8Array;
  chainId: Uint8Array;
  registryEpoch: bigint;
  /** Unix ms the operator signed at, in the signed tail: no later than the
   *  executing block, within the vote lifetime, and after the bridge's last
   *  unpause; a vote counts for its lifetime from here. */
  signedAtMs: bigint;
  signature: Uint8Array;
}

/**
 * One registry member's vote to credit one observed Solana deposit (0x32),
 * the vote-model replacement for the retired single-signer `ConfirmDeposit`
 * (0x09). Aggregated and settled exactly like
 * {@link VoteWithdrawalPaid}; the signature is over the canonical vote
 * message carrying the full credit identity and the signing time, so two
 * members voting on the same observation sign the same credit identity.
 */
export interface VoteDeposit {
  /** The receiving engine account the credit pays (20 bytes). */
  owner: Address;
  /** The observed USDC amount in micro-USDC. */
  amountMicroUsdc: bigint;
  /** The observed Solana transfer signature — half of the deposit dedup
   *  identity. Exactly 64 bytes. */
  solanaTxSig: Uint8Array;
  /** Instruction locator, the other half of the dedup identity; `null` is
   *  the LEGACY reading (top-level instruction 0, no inner index). */
  locator?: DepositLocator | null;
  /** The bridge deployment the transfer belongs to (32 bytes); rides the
   *  signed message. */
  deploymentId: Uint8Array;
  /** The signing chain's id (32 bytes); rides the signed message. */
  chainId: Uint8Array;
  /** The registry epoch the vote is bound to; must be the current one. */
  registryEpoch: bigint;
  /** Unix ms the operator signed at, in the signed tail: no later than the
   *  executing block, within the vote lifetime, and after the bridge's last
   *  unpause; a vote counts for its lifetime from here. */
  signedAtMs: bigint;
  /** 64-byte ed25519 signature over the canonical vote message. */
  signature: Uint8Array;
}

/** Resolve a standalone event (0x27). YES/NO only — the engine rejects `Void`.
 *  Signed by an oracle key (code 13 otherwise), and only for an event its
 *  `MarketOracle` rule decides: any other event is refused with code 159
 *  (`EventSettlesByQuorum`) and settles through the admin quorum's
 *  `SettleEvent` or `VoidEvent`. */
export interface ResolveEvent {
  eventId: number;
  outcome: Outcome;
  signer: Address;
}

/**
 * Create a standalone event (admin-actions v2 inner tag `0x09`): one
 * prediction-binary book (EBY at `childMarketBase`) under one
 * `EventInfo`, no underlying perp and no conditional legs. The quorum is
 * the authorization, so the payload names no signer.
 */
export interface CreateEvent {
  eventId: number;
  childMarketBase: number;
  poolId: number;
  question: string;
  settlementMs: bigint;
  resolutionWindowMs: bigint;
  takerFeeBps: number;
  makerFeeBps: number;
  /** How YES/NO is determined; `undefined` (wire `nil`) = `QuorumAttested`. */
  oracleSource?: EventOracleSource;
  /** Optional body text; encodes as "" when absent (`serde(default)`). */
  description?: string;
  /** Optional resolution criteria; encodes as "" when absent. */
  rules?: string;
  /** Open-interest cap for the event's binary book, in
   *  contracts; `undefined` or `0n` = uncapped (encodes as 0). */
  maxOpenInterest?: bigint;
}

/** One conditional attached to an event: the underlying perpetual and the
 *  YES/NO conditional books that settle against it. */
export interface AttachedConditional {
  underlyingMarket: number;
  cpyMarket: number;
  cpnMarket: number;
}

/** The events listing (`GET /v1/events`) decoded row by row. A row that does
 *  not decode is reported in `refusedRows` instead of refusing every event,
 *  when it names an event of its own; any other undecodable row refuses the
 *  whole listing. */
export interface EventListing {
  /** The rows that decode as the pinned `EventInfo`, in listing order. */
  events: EventInfo[];
  /** The rows that do not decode (an oracle source kind or event status the
   *  pinned wire does not know, a value out of range), in listing order. */
  refusedRows: RefusedEventRow[];
}

/** A row of the events listing the decoder refused. */
export interface RefusedEventRow {
  /** Position of the row in the listing. */
  index: number;
  /** The event the row names (its first field): non-zero, and named by no
   *  other row. A row that cannot be tied to an event refuses the whole
   *  listing instead, so an event is never lost without being named here. */
  eventId: number;
  /** Fields in the row. */
  fieldCount: number;
  /** Why the row was refused (the wire decoder's message). */
  error: string;
}

/** Stored record for an event — the `get_event` read model: its binary book
 *  and every conditional attached to it. */
export interface EventInfo {
  eventId: number;
  /** The event's binary book, priced in Yes. */
  ebyMarket: number;
  question: string;
  settlementMs: bigint;
  resolutionWindowMs: bigint;
  status: EventStatus;
  createdMs: bigint;
  resolvedMs: bigint;
  /** `undefined` (wire `nil`) means `QuorumAttested`. */
  oracleSource?: EventOracleSource;
  /** Every attachment, in attachment order; empty for a binary-only event. */
  attachedConditionals: AttachedConditional[];
}

/**
 * The settings a quorum `UpdateMarketFees` (`QuorumUpdateMarketFees`) sets
 * on `market`. Every tunable is optional; `null`/`undefined` leaves the
 * current value untouched. The quorum is the authorization, so the change
 * names no signer. `kind` and `szDecimals` remain immutable.
 */
export interface MarketSettingsChange {
  market: number;
  /** New taker fee in basis points. Omit to leave unchanged. */
  takerFeeBps?: number | null;
  /** New maker fee in basis points. Omit to leave unchanged. */
  makerFeeBps?: number | null;
  /** New max funding rate cap in basis points per interval. 0 = disable funding. */
  maxFundingRateBps?: number | null;
  /** New funding interval in ms. Omit to leave unchanged. */
  fundingIntervalMs?: bigint | null;
  /** New per-account position cap in contracts. 0 = disable cap. */
  maxPositionSize?: bigint | null;
  /**
   * New default order TTL in milliseconds. Omit to leave unchanged.
   * 0 disables the end-of-block order-expiry sweep for this market.
   * Added 2026-04-23 (see `run_order_expiry` in the engine): gives
   * operators a live lever to auto-cancel stale MM quotes instead of
   * requiring `make repair`.
   */
  defaultTtlMs?: bigint | null;
  /**
   * Flip net-delta portfolio margin on this market. Omit to leave
   * unchanged. true = firing legs with the same underlying group into
   * a single net position for MM/IM (|Σ signed_size| × settle ×
   * weighted_bps); false = per-leg scenario margin. See
   * `MarketConfig.netDeltaMargin` and `docs/margin-engine.md §6`.
   * Safe to flip on at any time; flipping off can push accounts
   * under MM.
   */
  netDeltaMargin?: boolean | null;
  /**
   * New tick size in micro-USDC. Omit (or null) to leave unchanged.
   * 0 means no tick gate (any price accepted); a market that has one
   * cannot be set back to 0. BE-48.
   */
  tickSize?: bigint | null;
  /**
   * New lot size in contracts. Omit (or null) to leave unchanged.
   * 0 means no lot gate (any quantity accepted); a market that has one
   * cannot be set back to 0. BE-48.
   */
  lotSize?: bigint | null;
  /**
   * Primary oracle signer for this market. Omit (or null) to leave
   * unchanged. Pass an all-zero address (20 zero bytes) to
   * clear the primary signer; setting `oracleStalenessMs` to 0 only
   * temporarily disables the fallback gate while preserving the configured
   * primary. BE-50.
   */
  primaryOracleSigner?: Address | null;
  /**
   * Oracle staleness threshold in ms. Omit (or null) to leave
   * unchanged. Only consulted when `primaryOracleSigner` is set on
   * the market. 0 disables the gate. BE-50.
   */
  oracleStalenessMs?: bigint | null;
  /**
   * Mark-price source mode (0 = OracleOnly, 1 = Median). Omit to leave
   * unchanged. Stored on the market config; the engine no longer reads it.
   */
  markSourceMode?: 0 | 1 | null;
  /**
   * Thin-book spread cap in bps for the Median mark mode. Omit to leave
   * unchanged. Stored on the market config; the engine no longer reads it.
   */
  maxMarkSpreadBps?: number | null;
  /**
   * Max age in ms of the retired composite price source. Omit to leave
   * unchanged. Stored on the market config; the engine no longer reads it.
   */
  cexCompositeStalenessMs?: bigint | null;
  /**
   * Replace the rolling-volume fee-tier table. Omit to leave unchanged;
   * [] clears volume tiers and falls back to flat taker/maker bps.
   */
  feeTiers?: FeeTier[] | null;
  /**
   * New initial margin ratio in basis points, 1 to 10,000. Omit to leave
   * unchanged.
   */
  imBps?: number | null;
  /**
   * New maintenance margin ratio in basis points. Omit to leave unchanged.
   * Positive and no greater than the resulting `imBps`.
   */
  mmBps?: number | null;
  /**
   * New aggregate open-interest cap in contracts. Omit to leave unchanged.
   * Must be greater than 0: the cap cannot be removed.
   */
  maxOpenInterest?: bigint | null;
  /**
   * New impact notional Q in micro-USDC for a conditional book. Omit to leave
   * unchanged; 0 marks at the underlying.
   */
  impactNotional?: bigint | null;
  /** Funding dead-band half-width in basis points (at most 3,000). */
  fundingDeadBandBps?: number | null;
  /** Signed funding interest rate per 8h in units of 1e-8 (1 bps = 10,000). */
  fundingInterestRate?: number | null;
}

/** Lifecycle status of an event: `Trading` until its settlement time,
 *  `Resolved(outcome)` once settled. */
export type EventStatus =
  | { kind: "Trading" }
  | { kind: "PreResolution" }
  | { kind: "Resolved"; outcome: Outcome };

// ---------------------------------------------------------------------------
// Action union type
// ---------------------------------------------------------------------------

/** Pick a per-account override on the initial-margin ratio for one
 *  market. Engine takes max(market.imBps, userImBps), so users can
 *  deleverage but not exceed the market's risk floor. `userImBps == 0`
 *  clears the override. User-signed (signer == owner). BE-16. */
export interface SetUserMarketLeverage {
  /** Account address picking the override (20 bytes). Must equal the
   *  envelope signer's derived address. */
  owner: Address;
  /** Market identifier the override applies to. */
  market: number;
  /** Initial margin in basis points. `0` clears the override;
   *  otherwise must be `>= market.imBps` (engine rejects with
   *  `UserLeverageBelowMarketIm`, code 38). */
  userImBps: number;
}

/** One leg of a native all-or-revert basket. The engine executes every leg as
 *  a fill-or-kill limit order; if any leg cannot fully fill at `price` or
 *  better, the whole transaction rolls back. */
export interface AtomicBasketLeg {
  /** Market identifier for this leg. */
  market: number;
  /** Leg side: Buy or Sell. */
  side: Side;
  /** Worst acceptable execution price in micro-USDC. Buy legs will not pay
   *  above this; sell legs will not sell below it. */
  price: bigint;
  /** Leg quantity in contracts (integer lots). */
  quantity: bigint;
  /** Optional client-assigned order ID echoed in events for correlation. */
  clientOrderId?: bigint | null;
  /** When true, this leg may only reduce an existing position. */
  reduceOnly?: boolean;
}

/** Native all-or-revert multi-leg basket order (action `0x1c`). Every leg fills
 *  fully or the entire transaction reverts through the tx overlay. */
export interface AtomicBasketOrder {
  /** Account address of the basket owner (20 bytes). Must equal the envelope
   *  signer's derived address. */
  owner: Address;
  /** Ordered legs; each executes as a fill-or-kill limit order. */
  legs: AtomicBasketLeg[];
  /** Basket-wide slippage budget in basis points. The engine enforces each
   *  leg's explicit price limit; this value is emitted for auditability and
   *  client/UI reconciliation. Encodes as 0 when absent (NOT nil). */
  maxSlippageBps?: number;
}

/**
 * Trading actions — the surface a normal integration (market maker, bot,
 * trader) uses. User-signed: each is authorized by the account that owns the
 * order/position/funds it touches. This is the union you want by default.
 */
export type TraderAction =
  | { type: "PlaceOrder"; data: PlaceOrder }
  | { type: "CancelOrder"; data: CancelOrder }
  | { type: "CancelClientOrder"; data: CancelClientOrder }
  | { type: "PlaceOrders"; data: PlaceOrders }
  | { type: "CancelOrders"; data: CancelOrders }
  | { type: "CancelClientOrders"; data: CancelClientOrders }
  | { type: "AmendOrders"; data: AmendOrders }
  | { type: "CancelAllOrders"; data: CancelAllOrders }
  | { type: "CancelReplaceOrder"; data: CancelReplaceOrder }
  | { type: "AmendOrder"; data: AmendOrder }
  | { type: "AtomicBasketOrder"; data: AtomicBasketOrder }
  | { type: "MarketOrder"; data: MarketOrder }
  | { type: "WithdrawRequest"; data: WithdrawRequest }
  | { type: "RequestFundedWithdrawal"; data: RequestFundedWithdrawal }
  | { type: "ApproveAgent"; data: ApproveAgent }
  | { type: "RevokeAgent"; data: RevokeAgent }
  | { type: "RegisterKey"; data: RegisterKey }
  | { type: "SetUserMarketLeverage"; data: SetUserMarketLeverage }
  | { type: "SetPositionTriggers"; data: SetPositionTriggers }
  | { type: "CancelPositionTriggers"; data: CancelPositionTriggers }
  | { type: "CreateSubAccount"; data: CreateSubAccount }
  | { type: "SubAccountTransfer"; data: SubAccountTransfer };

/**
 * Operator actions — privileged infrastructure submitted by the oracle
 * feeder, the oracle key or bridge operators, **not** by a trading
 * integration. Each is gated
 * by a dedicated engine allowlist or the market's oracle policy; a normal
 * trader's signer is rejected. They are part of
 * the public wire contract (so operator tooling has one SDK), but a trading
 * consumer should never need them. See the "Operator actions" section in
 * AGENTS.md / README.md.
 */
export type OperatorAction =
  | { type: "SubmitOracleObservation"; data: SubmitOracleObservation }
  | { type: "ResolveEvent"; data: ResolveEvent }
  | { type: "VoteWithdrawalPaid"; data: VoteWithdrawalPaid }
  | { type: "RecordWithdrawalPayout"; data: RecordWithdrawalPayout }
  | { type: "VoteDeposit"; data: VoteDeposit }
  | { type: "VotePauseBridge"; data: VotePauseBridge }
  | { type: "VoteWithdrawalPayoutDead"; data: VoteWithdrawalPayoutDead };

/**
 * Discriminated union of every exchange action. Equals
 * {@link TraderAction} ∪ {@link OperatorAction}. `submitTx` accepts this full
 * union — trading integrations can narrow to `TraderAction` to keep operator
 * actions out of autocomplete.
 */
// ---------------------------------------------------------------------------
// Admin-multisig governance actions
// ---------------------------------------------------------------------------

/**
 * Replacement admin signer roster. The engine assigns the next registry
 * version; members are validated (sorted, duplicate-free) on-chain.
 */
export interface UpdateAdminSignerRegistry {
  /** Approvals the replacement roster will require. */
  newThreshold: number;
  /** Members of the replacement roster (each a 20-byte address). */
  newMembers: Address[];
}

/**
 * One item of a governance `Batch` — a CLOSED, non-recursive subset of
 * `AdminAction` (market-creation shapes only, mirroring the engine's
 * `AdminBatchItem`). A batch can never contain another batch or a
 * registry change; the type makes that unrepresentable, exactly as the
 * engine's enum does. Variant names are wire-identical to the
 * `AdminAction` arms of the same name.
 */
export type AdminBatchItem =
  | { kind: "CreateMarket"; value: CreateMarket }
  | { kind: "AttachConditional"; value: AttachConditional };

/**
 * Governance cancel of every resting order one account holds, optionally
 * confined to one market (inner tag `0x08`). A one-shot sweep at quorum,
 * not a freeze: the engine emits one `OrderCancelled` per order with reason
 * `admin_force`. A zero `owner` is refused at propose; a `market` that does
 * not exist fails the proposal at execution.
 */
export interface CancelAllOrdersForAccount {
  /** The account whose resting orders are cancelled (20-byte address). */
  owner: Address;
  /** Confine the cancel to one market; omit to sweep every market. */
  market?: number | null;
}

/** The operator-authority allowlist an `UpdateAuthoritySet` action targets.
 *  Externally tagged on the wire, so the domain arrives as this bare
 *  string, never a numeric discriminant. The oracle list is the only one
 *  left; lists 2 to 6 are retired and no longer decode. */
export type AuthorityDomain = "Oracle";

/**
 * Governance addition/removal of members in one privileged authorization
 * set (inner tag `0x07`). `add` and `remove` are each canonically sorted,
 * duplicate-free, and disjoint; the engine refuses a proposal that would
 * leave the domain's net set empty.
 */
export interface UpdateAuthoritySet {
  domain: AuthorityDomain;
  /** Addresses to add to the domain (each a 20-byte address). */
  add: Address[];
  /** Addresses to remove from the domain (each a 20-byte address). */
  remove: Address[];
}

/** Update oracle safety bounds through multisig governance (inner tag 13).
 * Omitted/null fields stay unchanged; clearing either guard is not permitted. */
export interface SetOracleGuards {
  market: number;
  /** Positive u64 milliseconds; omit to leave unchanged. */
  markPriceMaxOracleAgeMs?: bigint | null;
  /** Integer basis points in 1..=10_000; omit to leave unchanged. */
  maxOracleDeviationBps?: number | null;
}

/** Schedule a coordinated engine upgrade through multisig governance (inner
 * tag 14). `major`/`minor` is the successor's engine release, which must
 * exceed the running one; `successorSha256` pins the library bytes. */
export interface ScheduleUpgrade {
  /** First height the successor engine runs. */
  targetHeight: bigint;
  major: number;
  minor: number;
  /** SHA-256 of the successor engine library (32 bytes). */
  successorSha256: Uint8Array;
}

/** Cancel the pending upgrade plan, named by its target height (inner tag 15). */
export interface CancelUpgrade {
  targetHeight: bigint;
}

/**
 * Per-account fixed withdrawal window (CU-06, inner tag 19). A cap of 0 is
 * the deliberate off-switch; `window_secs >= 1` (production 86_400). The
 * window anchors at the account's own first withdrawal after the previous
 * one expires, so the cap cannot be doubled by timing across a calendar
 * edge. Enforcement lives in the engine's withdrawal path (S39).
 */
export interface SetWithdrawalLimit {
  /** Max aggregate (amount + fee) per account per window, microUSDC; 0 disables. */
  perAccountCapMicroUsdc: bigint;
  /** Fixed window length in seconds; >= 1. */
  windowSecs: number;
}

/**
 * The operator receipt registry (inner tag 20, DEC-112): the epoch-pinned
 * named operator set the vote-model payout gates and votes verify against.
 * The epoch must strictly exceed the stored one — a rotation, never a
 * rewrite — and the roster is re-validated at the store seam on execution
 * (ed25519 validity, duplicates, threshold range, cap 128).
 */
export interface SetOperatorReceiptRegistry {
  /** `bridge_core::DeploymentId` bytes every vote and payout report must match. */
  deploymentId: Uint8Array;
  /** Registry epoch the votes pin to; strictly increases per rotation. */
  epoch: bigint;
  /** *m* — distinct operator members required; 2..=roster length. The
   *  engine refuses a threshold below its signature floor of two at propose
   *  (code 61, DEC-254), so the SDK refuses one before signing. A proposal
   *  read still decodes 1..=roster length. */
  threshold: number;
  /** The *n* operators' ed25519 verification keys (32 bytes each), in
   *  registry index order. Each is one operator's only identity: it signs
   *  the operator's votes, pause votes and payout records. At least two
   *  (the signature floor) and duplicate-free. */
  operatorKeys: Uint8Array[];
}

/** The governed Squads payout vault (inner tag 0x21). Every payout record
 *  must name `payoutMultisig`, so no withdrawal can be voted `Paid` until it
 *  is set. */
export interface SetBridgePayoutConfig {
  /** The Squads v4 vault withdrawals pay from (32 bytes): the multisig the
   *  registry's operators jointly control. */
  payoutMultisig: Uint8Array;
  /** The wallet that collects the vault's rent refunds (32 bytes); must
   *  differ from `payoutMultisig`. */
  opsWallet: Uint8Array;
}

/** The protocol withdrawal policy (inner tag 37): the flat fee every
 *  withdrawal pays and the smallest net amount one may withdraw. While unset
 *  the engine applies a $1 fee and a $1 minimum. */
export interface SetWithdrawalPolicy {
  /** Flat fee in micro-USDC, committed in the signed withdrawal
   *  authorization. */
  feeMicroUsdc: bigint;
  /** Minimum net withdrawal in micro-USDC; never below `feeMicroUsdc`. */
  minWithdrawalMicroUsdc: bigint;
}

/** Custody identity, debit limits and finalized Clock bounds for funded withdrawals. */
export interface SetFundedWithdrawalPolicy {
  /** Bridge deployment bound to the authorized receipt registry (32 bytes). */
  deployment: Uint8Array;
  /** Receipt registry epoch authorized to attest to Clock observations. */
  registryEpoch: bigint;
  /** Solana custody program public key (32 bytes). */
  program: Uint8Array;
  /** Proof genesis fingerprint (32 bytes). */
  proofGenesis: Uint8Array;
  /** Genesis hash of the Solana cluster providing Clock observations (32 bytes). */
  solanaGenesis: Uint8Array;
  /** Net minimum set by the custody program, in micro-USDC. */
  bridgeMinimum: bigint;
  /** Fee and net minimum for new funded debits. */
  withdrawal: SetWithdrawalPolicy;
  /** Maximum age of the observation relative to Proof consensus time. */
  maxAgeSeconds: bigint;
  /** Maximum lead of the observation relative to Proof consensus time. */
  maxFutureSkewSeconds: bigint;
  /** Positive interval added to the observed Solana time to derive the deadline. */
  admissionBudgetSeconds: bigint;
}

/** One validator in a `SetValidators`: a registered key address and its
 *  voting power. */
export interface ValidatorPower {
  /** Registered key address (20 bytes). */
  address: Address;
  /** Voting power, at least 1. */
  power: bigint;
}

/** Replaces the whole validator set (inner tag 0x26) with the keys
 *  registered under these addresses, each at its own power. Every address
 *  needs a registered key; the set is non-empty, duplicate-free and at most
 *  100, and the powers add up to at most 2^60 - 1 (CometBFT's limit). */
export interface SetValidators {
  validators: ValidatorPower[];
}

/** The caps on what operator votes may credit through `VoteDeposit`
 *  (inner tag 0x22). A deposit over a cap stays queued or parked, never
 *  credited. */
export interface SetDepositReceiptLimit {
  /** Largest single vote-credited deposit in micro-USDC; 0 disables it. */
  perReceiptMaxMicroUsdc: bigint;
  /** Most all vote-credited deposits may add in any rolling `windowSecs`,
   *  in micro-USDC; 0 disables it. */
  windowCapMicroUsdc: bigint;
  /** Rolling-window length in seconds; at least 1. */
  windowSecs: number;
}

/** One insurance pool's share of a funding or withdrawal transfer. */
export interface InsuranceFundAllocation {
  /** Insurance pool id (`u8`). */
  poolId: number;
  /** Micro-USDC moved for this pool; positive, and the transfer total stays within `i64::MAX`. */
  amount: bigint;
}

/** Moves cash from an account into insurance pools. */
export interface FundInsuranceFund {
  /** Engine replay key: a funding id executes at most once. */
  fundingId: bigint;
  /** Account debited; non-zero. */
  source: Address;
  /** 1..=8 pool allocations in strictly ascending `poolId` order. */
  allocations: InsuranceFundAllocation[];
}

/** Moves cash out of insurance pools to a recipient account. */
export interface WithdrawInsuranceFund {
  /** Engine replay key: a withdrawal id executes at most once. */
  withdrawalId: bigint;
  /** Account credited; non-zero. */
  recipient: Address;
  /** 1..=8 pool allocations in strictly ascending `poolId` order. */
  allocations: InsuranceFundAllocation[];
}

/** An action the admin quorum executes as the insurance account of
 *  `poolId` (inner tag 26). */
export interface ExecInsuranceFund {
  poolId: number;
  /** Canonical MessagePack encoding of one `Action`. */
  action: Uint8Array;
}

/** One perpetual/conditional pair a margin offset credits. */
export interface MarginOffsetPair {
  perpetual: number;
  conditional: number;
  /** The pair's own perpetual. */
  settlementReference: number;
  /** Basis points of the legs' combined charge credited; 1..=9_999. */
  rate: number;
  resolution: "RemoveOnResolution";
}

/** Replaces the stored margin-offset policy (inner tag 27). Pairs ascend by
 *  `conditional`; the engine assigns the new sequence. */
export interface SetMarginOffsetPolicy {
  /** Sequence being replaced; `null` when no policy is stored yet. */
  predecessor: bigint | null;
  pairs: MarginOffsetPair[];
}

/** Settles an unresolved event on the outcome the quorum names (inner tag
 *  30): a price event (`MarketOracle`) once its resolution window has
 *  closed and, on an engine whose `SettleEvent` accepts it, an event without
 *  an oracle rule (`QuorumAttested`, or no source) from its settlement time;
 *  an older engine refuses that event as not a price event. `Yes` or `No`
 *  only: the encoder and the engine refuse `Void`. */
export interface SettleEvent {
  eventId: number;
  outcome: Outcome;
}

/** A market's governed status. */
export type MarketStatus = "Trading" | "ReduceOnly" | "Halted" | "Delisted";

/** Moves a market's status (inner tag 31); also lifts a `PauseMarket`
 *  halt. Delisting settles every open position at the last certified
 *  price. */
export interface SetMarketStatus {
  market: number;
  status: MarketStatus;
}

/** Changes a live market's settings through the admin quorum (inner tag 35).
 *  The engine refuses the proposal with code 155 (`MarketSettingsChanged`)
 *  unless `predecessor` is the market's settings sequence when it is
 *  proposed, and fails it with 155 at execution if another settings change
 *  landed in between. */
export interface QuorumUpdateMarketFees {
  /** The market's settings sequence when proposed (`MarketSettingsSequence`
   *  in proof-wire): `settingsSequence` in the version 2 markets snapshot
   *  (`MarketView`). */
  predecessor: bigint;
  change: MarketSettingsChange;
}

/** Sets one account's taker and maker fee through the admin quorum (inner
 *  tag 36): the per-account fee tier a market maker trades at. The quorum is
 *  the authorization, so the change names no signer. The engine refuses a
 *  fee above 10,000 basis points that is not the revert sentinel
 *  `0xFFFF_FFFF` (code 42), and a `seq` at or below the account's stored one
 *  (code 43), at proposal and again at execution. */
export interface AccountFeeOverrideChange {
  /** The account whose fees change (20-byte address). */
  account: Address;
  /** Taker fee in basis points, `0..=10_000`, or `0xFFFF_FFFF` to return
   *  the account's taker fills to the market's fee. */
  takerFeeBps: number;
  /** Maker fee in basis points, `0..=10_000`, or `0xFFFF_FFFF` to return
   *  the account's maker fills to the market's fee. */
  makerFeeBps: number;
  /** Replay guard: must exceed the account's stored sequence. */
  seq: bigint;
}

/** Voids an event (inner tag 29): every binary and conditional on it
 *  settles in cash at `yesPrice`. */
export interface VoidEvent {
  eventId: number;
  /** Yes price in micro-USDC per share, `0..=1_000_000`. */
  yesPrice: bigint;
}

/**
 * The liquidation settings shared by every market. Collar width is not a
 * field: it is each market's maintenance margin fraction.
 */
export interface LiquidationConfig {
  /** Equity-to-maintenance ratio a partial liquidation sizes toward, in
   *  basis points of maintenance margin; above 10_000. */
  targetRatioBps: number;
  /** Exact equity-to-maintenance ratio `numerator / denominator` below
   *  which an account is closed in full; strictly between 0 and 1. */
  fullCloseThreshold: { numerator: number; denominator: number };
  /** Penalty on each partial-liquidation fill, in basis points of the
   *  fill's notional; at most 100. */
  partialPenaltyBps: number;
  /** Book orders one owner's liquidation may walk per leg in a block;
   *  non-zero. */
  maxBookOrders: number;
  /** Fills one owner's liquidation may commit in a block; non-zero. */
  maxCommittedFills: number;
  /** Discount the insurance fund takes over an insolvent position at, in
   *  basis points; at most 100. Omitted means the engine's 50. */
  takeoverDiscountBps?: number;
  /** The most gross notional a pool's insurance fund holds after a
   *  takeover, in basis points of its equity. Omitted means the engine's
   *  10_000 over all markets and 5_000 on one. */
  fundLimits?: FundLimits;
}

/** A pool insurance fund's gross notional limits, in basis points of its
 *  equity. `marketBps` is above zero and at most `grossBps`. */
export interface FundLimits {
  /** Over all its markets. */
  grossBps: number;
  /** On any one market. */
  marketBps: number;
}

/**
 * Replaces the global liquidation configuration (inner tag 17). Executes
 * only when `predecessor` is the stored configuration's sequence, and
 * `sequence` must exceed it.
 */
export interface SetLiquidationConfig {
  /** Sequence of the configuration this update replaces. */
  predecessor: bigint;
  /** Sequence of the new configuration. */
  sequence: bigint;
  config: LiquidationConfig;
}

/** `GET /v1/liquidation-config`: the stored global liquidation configuration. */
export interface LiquidationConfigInfo {
  /** Position of the configuration in its update sequence: the
   *  `predecessor` a `SetLiquidationConfig` names to replace it, and the
   *  `configSequence` liquidation events carry. */
  sequence: bigint;
  config: LiquidationConfig;
}

/**
 * Closed, typed set of operations executable through the multisig.
 * Governance supplies the authorization: no admin action names a signer.
 *
 * `Batch` executes its items atomically in order against one overlay:
 * all succeed or the proposal fails with no partial state. Admitted on
 * chain only once admin-actions v2 activates; `CreateEvent` and
 * `AttachConditional` ride the standalone-events activation. The engine
 * refuses every tag below its activation height.
 */
export type AdminAction =
  | { kind: "FundInsuranceFund"; value: FundInsuranceFund }
  | { kind: "WithdrawInsuranceFund"; value: WithdrawInsuranceFund }
  | { kind: "ExecInsuranceFund"; value: ExecInsuranceFund }
  | { kind: "SetMarginOffsetPolicy"; value: SetMarginOffsetPolicy }
  | { kind: "VoidEvent"; value: VoidEvent }
  | { kind: "SettleEvent"; value: SettleEvent }
  | { kind: "SetMarketStatus"; value: SetMarketStatus }
  | { kind: "UpdateMarketFees"; value: QuorumUpdateMarketFees }
  | { kind: "SetAccountFeeOverride"; value: AccountFeeOverrideChange }
  | { kind: "SetOracleGuards"; value: SetOracleGuards }
  | { kind: "CancelAllOrdersForAccount"; value: CancelAllOrdersForAccount }
  | { kind: "ConfigureOraclePolicy"; value: ConfigureOraclePolicy }
  | { kind: "CreateMarket"; value: CreateMarket }
  | { kind: "UpdateAdminSignerRegistry"; value: UpdateAdminSignerRegistry }
  | { kind: "CreateEvent"; value: CreateEvent }
  | { kind: "AttachConditional"; value: AttachConditional }
  | { kind: "Batch"; value: AdminBatchItem[] }
  | { kind: "SetWithdrawalLimit"; value: SetWithdrawalLimit }
  | { kind: "SetOperatorReceiptRegistry"; value: SetOperatorReceiptRegistry }
  | { kind: "SetLiquidationConfig"; value: SetLiquidationConfig }
  // Unit variants: no fields; each serializes as its bare name. The
  // quorum pauses or unpauses the bridge; operators can also pause it by
  // vote (`VotePauseBridge`), but only the quorum unpauses.
  | { kind: "PauseBridge" }
  | { kind: "UnpauseBridge" }
  | { kind: "SetBridgePayoutConfig"; value: SetBridgePayoutConfig }
  | { kind: "SetDepositReceiptLimit"; value: SetDepositReceiptLimit }
  | { kind: "SetWithdrawalPolicy"; value: SetWithdrawalPolicy }
  | { kind: "SetFundedWithdrawalPolicy"; value: SetFundedWithdrawalPolicy }
  | { kind: "SetValidators"; value: SetValidators }
  | { kind: "UpdateAuthoritySet"; value: UpdateAuthoritySet }
  | { kind: "ScheduleUpgrade"; value: ScheduleUpgrade }
  | { kind: "CancelUpgrade"; value: CancelUpgrade };

/** A retired governance action: still decodable from historical proposals,
 * never submittable. Narrow with `isSubmittableAdminAction()`. */
export type RetiredAdminAction = {
  kind: "SetTriggerMarketConfig";
  value: RetiredTriggerMarketConfig;
};

/** Historical proposals may contain retired actions; these cannot be submitted. */
export type DecodedAdminAction = AdminAction | RetiredAdminAction;

/** Authenticated relay attestation, not a cryptographic provider-proof verifier.
 * Price and confidence are integers in the policy's normalized micro unit. */
export interface SubmitOracleObservation {
  market: number;
  policyVersion: bigint;
  sourceId: number;
  publishTimeMs: bigint;
  priceMicro: bigint;
  confidenceMicro: bigint | null;
  evidenceDigest: Uint8Array;
  signer: Address;
}

/** The complete canonical policy must be independently decoded and reviewed
 * before signing. A digest alone is not permission to approve opaque bytes. */
export interface ConfigureOraclePolicy {
  effectiveHeight: bigint;
  bundle: Uint8Array;
}

/**
 * Immediate single-signer action. `PauseMarket` halts one market; a
 * multisig `SetMarketStatus` lifts it.
 */
export type EmergencyAction = {
  kind: "PauseMarket";
  value: { marketId: number };
};

/** Signed governance proposal (action 0x1e). */
export interface ProposeAdminAction {
  /** Address authorizing the proposal (20 bytes). */
  proposer: Address;
  /** Registry version under which the proposal is submitted. */
  registryVersion: bigint;
  /** Admin operation proposed for multisig execution. */
  action: AdminAction;
}

/**
 * Signed governance approval (action 0x1f). Carries the complete immutable
 * proposal context so a signer commits to — and can independently render —
 * exactly what they approve, never an id+hash alone.
 */
export interface ApproveAdminAction {
  /** Address authorizing the approval (20 bytes). */
  approver: Address;
  /** Identifier of the proposal being approved. */
  proposalId: bigint;
  /** Registry version captured when the proposal was created. */
  registryVersion: bigint;
  /** Required approval count captured when the proposal was created. */
  threshold: number;
  /** Address that created the proposal (20 bytes). */
  proposer: Address;
  /** Block height at which the proposal was created. */
  createdHeight: bigint;
  /** Block timestamp at which the proposal was created, in milliseconds. */
  createdMs: bigint;
  /** Block timestamp after which the proposal expires, in milliseconds. */
  expiryMs: bigint;
  /** Typed admin operation being approved. */
  action: AdminAction;
  /** Domain-separated commitment to the immutable proposal context (32 bytes). */
  contentHash: Uint8Array;
}

/** Signed governance rejection (action 0x20). */
export interface RejectAdminAction {
  /** Address authorizing the rejection (20 bytes). */
  rejecter: Address;
  /** Identifier of the proposal being rejected. */
  proposalId: bigint;
  /** Domain-separated commitment of the proposal being rejected (32 bytes). */
  contentHash: Uint8Array;
}

/** Signed single-signer emergency action (action 0x21). */
export interface EmergencyAdminAction {
  /** Registry member authorizing the action (20 bytes). */
  signer: Address;
  /** Immediate loss-reducing operation to execute. */
  action: EmergencyAction;
}

/**
 * Governance actions — admin-multisig propose/approve/reject and the
 * single-signer emergency action. Authorized on-chain against the versioned
 * signer registry; a normal trader's signer is rejected.
 */
export type GovernanceAction =
  | { type: "ProposeAdminAction"; data: ProposeAdminAction }
  | { type: "ApproveAdminAction"; data: ApproveAdminAction }
  | { type: "RejectAdminAction"; data: RejectAdminAction }
  | { type: "EmergencyAdminAction"; data: EmergencyAdminAction };

export type Action = TraderAction | OperatorAction | GovernanceAction;

/** Read-only transaction shape, including retired governance actions. */
export type DecodedAction =
  | Exclude<Action, { type: "ProposeAdminAction" | "ApproveAdminAction" }>
  | {
      type: "ProposeAdminAction";
      data: Omit<ProposeAdminAction, "action"> & { action: DecodedAdminAction };
    }
  | {
      type: "ApproveAdminAction";
      data: Omit<ApproveAdminAction, "action"> & { action: DecodedAdminAction };
    };

// ---------------------------------------------------------------------------
// Governance read model (GET /v1/admin/signer-registry, GET /v1/proposals)
//
// Mirrors of the engine's read-model structs, not of its wire actions above.
// Decoded by governance-query.ts, which is pinned to golden bytes from the
// engine's own serializer — see that module for the encoding facts these
// shapes depend on.
// ---------------------------------------------------------------------------

/** The pending protocol-upgrade plan (`GET /v1/upgrades`). */
export interface PendingUpgradePlan {
  targetHeight: bigint;
  /** `major` and `minor` are both 0 for a plan an earlier engine stored,
   *  which named no release. A plan scheduled now always has `major > 0`. */
  major: number;
  minor: number;
  successorSha256: Uint8Array;
  scheduledHeight: bigint;
}

/** One executed activation from the append-only ledger. */
export interface ExecutedUpgrade {
  activatedHeight: bigint;
  major: number;
  minor: number;
}

/** `GET /v1/upgrades`: the one pending plan, if any, and every activation. */
export interface UpgradesInfo {
  plan: PendingUpgradePlan | null;
  executed: ExecutedUpgrade[];
}

/** `GET /v1/version`: the answering node's binary and loaded engine. Node-local,
 *  not consensus. */
export interface NodeVersion {
  node: string;
  engine: string;
  engineAbiVersion: number;
  engineMajor: number;
  engineMinor: number;
  engineLibSha256: string;
}

/** The installed admin signer roster. Absent (a `null` read) means multisig
 *  administration is INACTIVE — never an empty roster. */
export interface AdminSignerRegistry {
  /** Monotone, starts at 1, never reused; a rotation assigns +1. */
  version: bigint;
  /** The roster's single approval count. From the engine release with
   *  exchange #1593, each proposal takes its own threshold from its action's
   *  severity (stop 1, low impact 2, high impact 3, with low and high never
   *  below this count, and never more than the roster has members) and
   *  carries it as `ProposalDisplayInfo.threshold`. */
  threshold: number;
  /** Canonically sorted, duplicate-free roster (each a 20-byte address). */
  members: Address[];
}

/**
 * The engine's oracle authority set, as read from
 * `GET /v1/admin/authorities`: a list of 20-byte addresses. An empty list is
 * a real chain state: no signer holds that authority. The engine's response
 * keeps five retired slots around the oracle list, empty from protocol 20;
 * they are validated and dropped.
 */
export interface AuthoritiesSnapshot {
  oracle: Address[];
}

/** Why a pending proposal expired. */
export type ExpiryReason = "Ttl" | "RegistryChanged";

/**
 * Status of an admin proposal. Terminal states carry the payload the engine
 * committed with them, so a caller never has to re-derive WHY a proposal
 * ended: `Failed` carries the unnarrowed `ExecError` code, `Rejected` the
 * member whose rejection was decisive, `Expired` the reason.
 */
export type ProposalStatus =
  | { kind: "Pending" }
  | { kind: "Executed" }
  | { kind: "Failed"; code: number }
  | { kind: "Rejected"; by: Address }
  | { kind: "Expired"; reason: ExpiryReason };

/**
 * One proposal, shaped by the engine for display AND offline verification.
 *
 * The context fields plus `actionCanonicalBytes` are exactly what an
 * approving signer needs to rebuild an `ApproveAdminAction` locally, without
 * trusting anything a user interface rendered — which is the point: an
 * approval is a commitment to specific bytes, so the bytes must be
 * reconstructible from chain state alone.
 */
export interface ProposalDisplayInfo {
  proposalId: bigint;
  /** Status as written by the handlers. */
  statusStored: ProposalStatus;
  /**
   * Status with the engine's own lazy-expiry rule already applied: a stored
   * `Pending` past its `expiryMs` reads as `Expired { Ttl }`. The `status`
   * query filter matches THIS field, so no two readers can disagree by
   * applying different client-side staleness rules — prefer it for display.
   */
  statusEffective: ProposalStatus;
  /** Registry version the proposal was created under. */
  registryVersion: bigint;
  /** Approvals this proposal needs, resolved from its action's severity
   *  when it was made. Proposals in one registry can need different counts,
   *  so use this, not the registry's `threshold`. */
  threshold: number;
  proposer: Address;
  /** Distinct approving members. The proposer counts as approval #1. */
  approvals: Address[];
  rejections: Address[];
  createdHeight: bigint;
  createdMs: bigint;
  /** Block time after which the proposal expires. */
  expiryMs: bigint;
  /** Engine-owned discriminant of `action`, committed by the content hash. */
  actionTag: number;
  /** Typed decode of the proposed operation. `null` when it cannot be read:
   *  the engine reports `null` for stored bytes that predate a breaking change
   *  to that action's shape, and the SDK reports `null` for an action its
   *  wire cannot read (stored under another wire layout, or a variant it does
   *  not have). Render `null` as an unreadable operation; `actionTag`,
   *  `actionCanonicalBytes` and `contentHash` stay for offline checks. */
  action: DecodedAdminAction | null;
  /** Why this SDK could not read `action`: the core's decode error. `null`
   *  when `action` decoded or the engine itself reported none. */
  actionError: string | null;
  /** The EXACT stored engine-canonical bytes the content hash covers. */
  actionCanonicalBytes: Uint8Array;
  /** Domain-separated commitment to the immutable proposal context. */
  contentHash: Uint8Array;
}

/** A page of proposals, ascending by id. */
export interface ProposalPage {
  proposals: ProposalDisplayInfo[];
  /** Last-seen id; pass as `cursor` for the next page. `null` = last page. */
  nextCursor: bigint | null;
}

// ---------------------------------------------------------------------------
// Event types (emitted by engine, delivered via ABCI/WebSocket)
// ---------------------------------------------------------------------------

/** Retired: no longer emitted, replaced by `orders_placed`
 *  ({@link OrdersPlacedEvent}); kept so stored history reads. All string
 *  fields are stringified numbers. */
export interface OrderPlacedEvent {
  type: "OrderPlaced";
  /** Engine-assigned order ID. */
  orderId: string;
  /** Market identifier. */
  market: string;
  /** Hex-encoded owner address. */
  owner: string;
  /** Order side ("Buy" or "Sell"). */
  side: string;
  /** Limit price in micro-USDC (6 dp, e.g., "66752340000" = $66,752.34). */
  price: string;
  /** Order quantity in contracts (integer lots). */
  quantity: string;
  /** Client-assigned order ID, or "0" when absent. */
  clientOrderId: string;
}

/** Retired: no longer emitted, replaced by `orders_cancelled`
 *  ({@link OrdersCancelledEvent}); kept so stored history reads. */
export interface OrderCancelledEvent {
  type: "OrderCancelled";
  /** Engine-assigned order ID. */
  orderId: string;
  /** Market identifier. */
  market: string;
  /** Hex-encoded owner address. */
  owner: string;
  /** Cancellation reason; one of {@link CancelReason}. `"upgrade"` means an
   *  engine upgrade moved the order to another book and its converted
   *  order would have crossed it. */
  reason: string;
  /** Client-assigned order ID, or "0" when absent. */
  clientOrderId: string;
  /** Quantity originally accepted onto the book. */
  originalQuantity: string;
  /** Quantity still resting when cancelled. */
  remainingQuantity: string;
  /** Cumulative maker quantity filled before cancellation. */
  filledQuantity: string;
}

/** Why the engine cancelled an order (`OrderCancelledEvent.reason`).
 *  `"reduce_only"`: a resting reduce-only order had no position left to
 *  reduce. The last three cancel a resting maker order a fill could not
 *  use: `"unfunded"`, the maker could not pay its side;
 *  `"insufficient_margin"`, the fill would leave the maker below
 *  maintenance; `"maker_refused"`, the maker's own position cap refused it. */
export type CancelReason =
  | "user_requested"
  | "expired"
  | "admin_force"
  | "liquidation"
  | "upgrade"
  | "reduce_only"
  | "unfunded"
  | "insufficient_margin"
  | "maker_refused";

// ── Engine-upgrade journal events ──────────────────────────────────────────
// An upgrade's migration reports its effects as one group of events in the
// first block after activation; each carries the ABCI attribute
// `phase=upgrade`, which tells it apart from the block's own events
// (`phase=system`). Readers must ignore event types they do not know.

/**
 * Emitted in the first block after an engine upgrade that moved a resting
 * order to another book, keeping its id, owner, unfilled quantity and queue
 * place. On the move to one binary book per event, a No order at `q` becomes
 * the opposite Yes order at `$1 − q` on the event's book.
 */
export interface OrderMigratedEvent {
  type: "OrderMigrated";
  /** Engine-assigned order ID, unchanged by the move. */
  orderId: string;
  /** Hex-encoded owner address. */
  owner: string;
  /** The book the order left. */
  fromMarket: string;
  /** The book the order now rests on. */
  toMarket: string;
  /** Side on the new book ("Buy" or "Sell"). */
  side: string;
  /** Limit price on the new book in micro-USDC. */
  price: string;
}

/**
 * Emitted in the first block after an engine upgrade that moved a position
 * to another book. A No position at entry `e` is the opposite Yes position at
 * `$1 − e` (`side`, `entryPrice`, `size`); when it nets against the account's
 * Yes position, that position reports its own `PositionUpdated` or
 * `PositionClosed`.
 */
export interface PositionMigratedEvent {
  type: "PositionMigrated";
  /** Hex-encoded owner address. */
  owner: string;
  /** The book the position left. */
  fromMarket: string;
  /** The book the position moved to. */
  toMarket: string;
  /** Side of the moved position on the new book ("Buy" or "Sell"). */
  side: string;
  /** Entry price of the moved position in micro-USDC. */
  entryPrice: string;
  /** Size of the moved position in contracts. */
  size: string;
  /** Cash the netting credited (positive) or debited (negative), in micro-USDC. */
  cashDelta: string;
}

/** Emitted when a trade (fill) is executed between a maker and taker. */
export interface TradeExecutedEvent {
  type: "TradeExecuted";
  /** Unique fill identifier. */
  fillId: string;
  /** Market identifier. */
  market: string;
  /** Execution price in micro-USDC (6 dp). */
  price: string;
  /** Fill quantity in contracts (integer lots). */
  quantity: string;
  /** Engine-assigned order ID of the resting (maker) order. */
  makerOrderId: string;
  /** Maker client-assigned order ID, or "0" when absent. */
  makerClientOrderId: string;
  /** Hex-encoded maker address. */
  makerOwner: string;
  /** Maker's side ("Buy" or "Sell"). */
  makerSide: string;
  /** Hex-encoded taker address. */
  takerOwner: string;
  /** Taker client-assigned order ID, or "0" when absent. */
  takerClientOrderId: string;
  /** Taker fee in microUSDC. Current engine emits non-negative charges. */
  takerFee: string;
  /** Maker fee in microUSDC. Current engine emits non-negative charges. */
  makerFee: string;
}

/** Emitted alongside TradeExecuted to summarize fees for a fill. */
export interface FeesCollectedEvent {
  type: "FeesCollected";
  /** Market identifier. */
  market: string;
  /** Hex-encoded taker address. */
  takerOwner: string;
  /** Taker fee in microUSDC (signed). */
  takerFee: string;
  /** Hex-encoded maker address. */
  makerOwner: string;
  /** Maker fee in microUSDC (signed). */
  makerFee: string;
}

/** Emitted when USDC is deposited into an account. */
export interface DepositedEvent {
  type: "Deposited";
  /** Hex-encoded owner address. */
  owner: string;
  /** Deposited amount in microUSDC (6 dp). */
  amount: string;
  /** Balance after deposit in microUSDC (6 dp). */
  newBalance: string;
}

/** Emitted when USDC is withdrawn from an account. */
export interface WithdrawnEvent {
  type: "Withdrawn";
  /** Hex-encoded owner address. */
  owner: string;
  /** Withdrawn amount in microUSDC (6 dp). */
  amount: string;
  /** Balance after withdrawal in microUSDC (6 dp). */
  newBalance: string;
}

/** Emitted when a position is opened or its size/entry changes due to a fill. */
export interface PositionUpdatedEvent {
  type: "PositionUpdated";
  /** Hex-encoded owner address. */
  owner: string;
  /** Market identifier. */
  market: string;
  /** Position side ("Buy" = long, "Sell" = short). */
  side: string;
  /** Weighted-average entry price in micro-USDC (6 dp). */
  entryPrice: string;
  /** Absolute position size in contracts (integer lots). */
  size: string;
  /** Gross PnL this update realized, in microUSDC (signed): the closed part
   *  of a partial close or of an insurance-fund takeover netting, or a gain
   *  realized in place to pay a resolution deficit. Its closed funding debt
   *  is reported in `FundingSettled`. "0" when nothing is closed. */
  realizedPnl: string;
}

/** Emitted when a position is fully closed. */
export interface PositionClosedEvent {
  type: "PositionClosed";
  /** Hex-encoded owner address. */
  owner: string;
  /** Market identifier. */
  market: string;
  /** Realized PnL in microUSDC (signed; positive = profit). */
  realizedPnl: string;
}

/** Emitted when the oracle price is updated for a market. */
export interface PriceUpdatedEvent {
  type: "PriceUpdated";
  /** Market identifier. */
  market: string;
  /** New oracle price in micro-USDC (6 dp). */
  price: string;
}

/** Emitted when a new perpetual market is registered. */
export interface MarketCreatedEvent {
  type: "MarketCreated";
  /** Market identifier. */
  market: string;
  /** Initial margin requirement in basis points. */
  imBps: string;
  /** Maintenance margin requirement in basis points. */
  mmBps: string;
  /** Taker fee rate in basis points. */
  takerFeeBps: string;
  /** Maker fee rate in basis points. */
  makerFeeBps: string;
  /** Funding interval in milliseconds (0 = disabled). */
  fundingIntervalMs: string;
  /** Maximum absolute funding rate per interval in basis points. */
  maxFundingRateBps: string;
}

/** Emitted when an account is liquidated due to insufficient maintenance margin. */
export interface AccountLiquidatedEvent {
  type: "AccountLiquidated";
  /** Hex-encoded owner address. */
  owner: string;
  /** Market identifier. */
  market: string;
  /** Liquidated position side ("Buy" or "Sell"). */
  side: string;
  /** Liquidated position size in contracts (integer lots). */
  size: string;
  /** Mark price at liquidation in micro-USDC (6 dp). */
  markPrice: string;
  /** Realized PnL from liquidation in microUSDC (signed). */
  realizedPnl: string;
}

/**
 * Emitted when an insurance fund pool's balance changes (liquidation surplus
 * or deficit, Tier 1 of the bad-debt waterfall).
 */
export interface InsuranceFundUpdatedEvent {
  type: "InsuranceFundUpdated";
  /** Insurance pool id: "0" for the legacy/majors pool, "1"+ for newer pools. */
  poolId: string;
  /** Pool balance after the change in microUSDC (signed; negative when depleted). */
  balance: string;
  /** Change in microUSDC (signed; positive = inflow, negative = outflow). */
  delta: string;
}

/**
 * Emitted when a position is auto-deleveraged (Tier 3 of the bad-debt
 * waterfall): a profitable counterparty is force-closed at the liquidated
 * trader's bankruptcy price. One event per ADL'd position leg.
 */
export interface PositionAutoDeleveragedEvent {
  type: "PositionAutoDeleveraged";
  /** Hex-encoded address of the owner whose position was force-closed. */
  owner: string;
  /** Market identifier. */
  market: string;
  /** Side of the force-closed position ("Buy" or "Sell"). */
  side: string;
  /** Contracts force-closed in this leg; may be less than the full position. */
  size: string;
  /** Price the leg was closed at in micro-USDC (6 dp). */
  closePrice: string;
  /** Bankruptcy price the spec prescribes in micro-USDC (6 dp); currently equal to `closePrice`. */
  closePriceSpec: string;
  /** Realized PnL credited to the deleveraged owner in microUSDC (signed). */
  realizedPnl: string;
}

/** Emitted when periodic funding is applied to a market. */
export interface FundingAppliedEvent {
  type: "FundingApplied";
  /** Market identifier. */
  market: string;
  /** Funding rate in basis points (signed; positive = longs pay shorts). */
  fundingRateBps: string;
  /** Cumulative funding index after this application (signed). */
  cumulativeFunding: string;
  /** Block timestamp in milliseconds when funding was applied. */
  timestampMs: string;
}

/** Emitted when funding is settled for an individual position. */
export interface FundingSettledEvent {
  type: "FundingSettled";
  /** Hex-encoded owner address. */
  owner: string;
  /** Market identifier. */
  market: string;
  /** Funding payment in microUSDC (signed; positive = received, negative = paid). */
  payment: string;
}

/** Emitted when an agent wallet is approved for delegation. */
export interface AgentApprovedEvent {
  type: "AgentApproved";
  /** Hex-encoded owner address. */
  owner: string;
  /** Hex-encoded agent address (derived from agentPubkey). */
  agent: string;
  /** Hex-encoded Ed25519 public key of the agent (32 bytes). */
  agentPubkey: string;
}

/** Emitted when an agent wallet delegation is revoked. */
export interface AgentRevokedEvent {
  type: "AgentRevoked";
  /** Hex-encoded owner address. */
  owner: string;
  /** Hex-encoded agent address (derived from agentPubkey). */
  agent: string;
  /** Hex-encoded Ed25519 public key of the agent (32 bytes). */
  agentPubkey: string;
}

/**
 * Retired: no longer emitted. An order that never rests is an `executed`
 * entry of `orders_placed` ({@link OrdersPlacedEvent}) with the same
 * requested and filled quantity; kept so stored history reads.
 */
export interface MarketOrderProcessedEvent {
  type: "MarketOrderProcessed";
  market: string;
  /** Hex-encoded owner address. */
  owner: string;
  /** Side of the original market order ("Buy" or "Sell"). */
  side: string;
  /** Quantity originally requested (integer lots). */
  requestedQuantity: string;
  /** Quantity actually filled before IOC drop (integer lots). */
  filledQuantity: string;
  /** Client-assigned order ID of the IOC/market/close request, when present. */
  clientOrderId?: string;
}

/** Absolute post-mutation quantity at one orderbook price level. */
export interface OrderbookLevelUpdatedEvent {
  type: "OrderbookLevelUpdated";
  /** Market identifier. */
  market: string;
  /** Book side ("Buy" or "Sell"). */
  side: string;
  /** Price level in micro-USDC. */
  price: string;
  /** Total resting quantity at this price after the mutation. */
  totalQuantity: string;
  /** Resting order count at this price after the mutation. */
  orderCount: string;
}

/** Union of all exchange events. */
export type ExchangeEvent =
  | OrdersPlacedEvent
  | OrdersCancelledEvent
  | OrderPlacedEvent
  | OrderCancelledEvent
  | TradeExecutedEvent
  | FeesCollectedEvent
  | DepositedEvent
  | WithdrawnEvent
  | PositionUpdatedEvent
  | PositionClosedEvent
  | PriceUpdatedEvent
  | MarketCreatedEvent
  | AccountLiquidatedEvent
  | InsuranceFundUpdatedEvent
  | PositionAutoDeleveragedEvent
  | FundingAppliedEvent
  | FundingSettledEvent
  | AgentApprovedEvent
  | AgentRevokedEvent
  | MarketOrderProcessedEvent
  | OrderbookLevelUpdatedEvent
  | OrderMigratedEvent
  | PositionMigratedEvent;

// ---------------------------------------------------------------------------
// Result types
// ---------------------------------------------------------------------------

/**
 * What produced a {@link TxResult}. Lets callers separate an engine rejection
 * from a transport/timeout failure without reverse-engineering the numeric
 * `code` (engine codes and synthesized HTTP statuses share that field):
 *
 * - `"ok"`        — CheckTx accepted the tx (`code === 0`).
 * - `"engine"`    — the engine rejected it with an `ExecError` (`code` 1..53/255);
 *                   see {@link TxResult.error} for the decoded name/description.
 * - `"transport"` — a gateway/HTTP-level failure, or a structured
 *                   pre-admission refusal (`status: "refused"` at HTTP 200,
 *                   400, 401, 411, 413, 429, 500 or 503). `code` is synthetic (1 for HTTP
 *                   200), not an engine code; a refusal also carries the
 *                   gateway's own `errorCode`. Unrecognized 5xx responses
 *                   stay `timeout`.
 * - `"timeout"`   — no final chain verdict is available yet (`code === -1`):
 *                   either the gateway returned a hash-only ambiguous response
 *                   or inclusion polling expired. The tx may still land.
 * - `"unreadable"`: the tx executed with code 0 (`height` set), but its order
 *                   event did not decode (`code === -1`). What each order did
 *                   is unknown; reconcile by `hash` and never resubmit.
 */
export type TxOutcome =
  "ok" | "engine" | "transport" | "timeout" | "unreadable";

/**
 * The gateway's machine-readable `errorCode` on a refusal (`status:
 * "refused"`). The names the gateway sends, plus any other string so a
 * code the gateway adds later still types. `InvalidRequest` names a request
 * to correct; `EncodingError` is a gateway-internal encoding failure.
 */
export type GatewayRefusalCode =
  | "InvalidRequest"
  | "EncodingError"
  | "Unauthorized"
  | "RateLimited"
  | "Maintenance"
  | "Overloaded"
  | "Unavailable"
  | (string & {});

/** Result of submitting a transaction to the exchange. */
export interface TxResult {
  /**
   * True iff the tx passed CheckTx (engine `code === 0`). Primary discriminant —
   * prefer `if (!result.ok)` over `result.code !== 0`.
   */
  ok: boolean;
  /**
   * Category of the outcome — see {@link TxOutcome}. Distinguishes engine
   * rejections from transport/timeout failures that also surface via `code`.
   */
  outcome: TxOutcome;
  /**
   * Status code. `0` on success; the engine `ExecError` code on
   * `outcome === "engine"`; a synthesized HTTP status on `"transport"`; `-1` on
   * `"timeout"` and `"unreadable"`. Retained for back-compat with
   * `result.code === 0` checks.
   */
  code: number;
  /**
   * Decoded engine error, populated automatically (via `decodeExecError`) when
   * `outcome === "engine"` and the code is known — so callers get a typed
   * `{ name, description }` without decoding it themselves. `null` for success,
   * transport/timeout failures, and unknown engine codes.
   */
  error: ExecErrorInfo | null;
  /**
   * The gateway's machine-readable `errorCode` when it refused the request
   * before admitting it (`status: "refused"`): `InvalidRequest` means the
   * request must be corrected; `EncodingError` is an internal failure.
   * `Unauthorized`, `RateLimited`, `Maintenance`, `Overloaded` and `Unavailable` mean the
   * gateway is not admitting writes right now. Present with
   * `outcome === "transport"`; a refusal is terminal for this request and
   * nothing was broadcast, so there is nothing to poll for and no hash to
   * reconcile. Absent for an engine verdict or a plain transport failure.
   */
  errorCode?: GatewayRefusalCode;
  /** Transaction hash (hex-encoded). Empty string when the tx never got a hash. */
  hash: string;
  /** Block height at which the transaction was included. */
  height?: number;
  /** Human-readable log message (populated on error). */
  log?: string;
  /** Optional ABCI diagnostic info, preserved without interpretation. */
  info?: string;
  /** ABCI events emitted by the transaction. */
  events?: TxEvent[];
}

/** What `ExchangeClient.closePosition` did: `sent` carries the close's
 *  transaction and its order's outcome; `nothingToClose` means the account held no position on the
 *  market, so nothing was sent. */
export type CloseOutcome =
  | { kind: "sent"; tx: TxResult; order: OrderPlacement | null }
  | { kind: "nothingToClose" };

/** A single ABCI event with key-value attributes. */
export interface TxEvent {
  /** Event type string (e.g., "OrderPlaced", "TradeExecuted"). */
  type: string;
  /** Key-value attributes for the event. */
  attributes: { key: string; value: string }[];
}

// ---------------------------------------------------------------------------
// Query response types
// ---------------------------------------------------------------------------

/** A single price level in the order book. */
export interface OrderbookLevel {
  /** Price in micro-USDC (6 dp, e.g., 66752340000 = $66,752.34). */
  price: bigint;
  /** Total resting quantity at this level in contracts (integer lots). */
  totalQty: bigint;
  /** Number of resting orders at this level. */
  orderCount: number;
}

/** Aggregated order book snapshot for a market. */
export interface Orderbook {
  /** Bid (buy) levels, sorted best (highest) first. */
  bids: OrderbookLevel[];
  /** Ask (sell) levels, sorted best (lowest) first. */
  asks: OrderbookLevel[];
}

/** A canonical resting order from the gateway openOrders read. */
export interface OpenOrder {
  /** Engine-assigned order ID (globally monotonic). */
  id: bigint;
  /** Market ID. */
  market: number;
  /** 20-byte owner address. */
  owner: Uint8Array;
  /** Order side. */
  side: "Buy" | "Sell";
  /** Limit price in micro-USDC. */
  price: bigint;
  /** Resting quantity in contracts. */
  quantity: bigint;
  /** Client-assigned ID, or null when absent. Zero remains a stored ID. */
  clientOrderId: bigint | null;
  /** Quantity originally accepted; zero for legacy records. */
  originalQuantity: bigint;
  /** Cumulative quantity filled while resting as maker. */
  filledQuantity: bigint;
  /** Placement block timestamp in milliseconds; zero if unrecorded. */
  createdAtMs: bigint;
  /** FIFO priority; zero means legacy readers fall back to id. */
  queuePriority: bigint;
  /** Placement time in force; currently only Gtc orders rest. */
  timeInForce: "Gtc" | "Ioc" | "Fok";
  postOnly: boolean;
  reduceOnly: boolean;
}

export type TriggerKind = "StopLoss" | "TakeProfit";

/**
 * Any other string decodes too: names the engine adds later pass through
 * verbatim, so code that switches on these keeps a default branch.
 */
export type OpenLabel = string & {};

/** Engine-defined label: the known names, or any later one. */
export type TriggerLimbState =
  | "Armed"
  | "Filled"
  | "Partial"
  | "NoFill"
  | "Rejected"
  | "Cancelled"
  | "Invalidated"
  | OpenLabel;

/** Engine-defined label: the known names, or any later one. */
export type TriggerOutcomeReason =
  | "PositionClosed"
  | "PositionEpochChanged"
  | "PositionSideChanged"
  | "BelowMaintenance"
  | "IndeterminateAccount"
  | "MarketDisabled"
  | "MarkUnavailable"
  | "MarkStale"
  | "MarkFutureDated"
  | "NoEligibleLiquidity"
  | "SelfTradePrevention"
  | "WorkLimitReached"
  | "ExecutionRejected"
  | "OracleSessionClosed"
  | "OracleDisagreement"
  | "OracleExpiredSource"
  | "OraclePolicyMissing"
  | "NoTwoSidedQuote"
  | "InsufficientMargin"
  | "InsufficientBalance"
  | "ReduceOnlyWouldIncrease"
  | "PositionLimitExceeded"
  | "OpenInterestLimitExceeded"
  | "MarketClosed"
  | "EngineFault"
  | "MarketHalted"
  | OpenLabel;

/** Last deterministic evaluation of one stored trigger limb. */
export interface TriggerEvaluation {
  height: bigint;
  frozenMark: bigint;
  limitPrice: bigint | null;
  requestedQuantity: bigint;
  filledQuantity: bigint;
  residualQuantity: bigint;
  reason: TriggerOutcomeReason | null;
}

/** Engine-defined label: the known kinds, or any later one. */
export type StoredTriggerKind = TriggerKind | OpenLabel;

/** Engine-owned state for one stop-loss/take-profit limb. */
export interface StoredTriggerLimb {
  limbId: bigint;
  kind: StoredTriggerKind;
  triggerPrice: bigint;
  maxSlippageBps: number;
  clientTriggerId: bigint | null;
  state: TriggerLimbState;
  lastEvaluation: TriggerEvaluation | null;
}

/** Legacy stored trigger policy; not a current placement-availability check. */
export interface TriggerMarketConfig {
  version: bigint;
  enabled: boolean;
  maxTriggerSlippageBps: number;
  maxMarkAgeMs: bigint;
  maxFuturePublishSkewMs: bigint;
  maxActiveBrackets: bigint;
}

/** Engine-defined label: the known names, or any later one.
 * `ConfigurationMissing`, `MarketDisabled`, and `Deferred` are retained for
 * historical decoding; the engine no longer emits them after trigger-policy retirement.
 */
export type TriggerEffectiveAvailabilityKind =
  | "Available"
  | "TriggerActionsInactive"
  | "PendingActivation"
  | "MigrationIncomplete"
  | "ConfigurationMissing"
  | "MarketDisabled"
  | "Deferred"
  | OpenLabel;

/**
 * Why a stored bracket is or is not eligible at the finalized height.
 * `reason` is set when the engine attaches one to the kind (`Deferred`).
 */
export interface TriggerEffectiveAvailability {
  kind: TriggerEffectiveAvailabilityKind;
  reason?: TriggerOutcomeReason;
}

/** Current protected position generation and both optional limbs. */
export interface PositionTriggerBracket {
  groupId: bigint;
  owner: Address;
  market: number;
  positionEpoch: bigint;
  positionSide: "Buy" | "Sell";
  acceptedHeight: bigint;
  activeFromHeight: bigint;
  clientGroupId: bigint | null;
  stopLoss: StoredTriggerLimb | null;
  takeProfit: StoredTriggerLimb | null;
}

/** One owner/market row returned by `GET /v1/triggers/{owner}`. */
export interface PositionTriggerInfo {
  bracket: PositionTriggerBracket;
  /** @deprecated The engine returns null after trigger-policy retirement.
   * Retained for historical decoding; do not use it to gate TP/SL placement.
   */
  marketConfig: TriggerMarketConfig | null;
  availability: TriggerEffectiveAvailability;
}

/** Next-height admission predicate returned by `GET /v1/triggers/status`.
 *
 * @deprecated `GET /v1/triggers/status` is deleted upstream (exchange#619,
 * genesis-first; api-gateway#175, gateway 4.0.0). Trigger actions are
 * permanently active, so there is nothing to read. It will be removed in the
 * next major version. */
export interface TriggerStatus {
  finalizedHeight: bigint;
  admissionHeight: bigint;
  actionsActive: boolean;
}

/** Time-window spelling accepted by the trigger-history indexer. */
export type TriggerHistoryTime = string | number | bigint;

/** Filters bound into an owner-history cursor. */
export interface PositionTriggerHistoryFilters {
  market?: number;
  from?: TriggerHistoryTime;
  to?: TriggerHistoryTime;
  limit?: number;
  /** Opaque, non-empty token returned by the same filter set. */
  cursor?: string;
}

/** Filters bound into a shared market-history cursor. */
export interface TriggerMarketHistoryFilters {
  from?: TriggerHistoryTime;
  to?: TriggerHistoryTime;
  limit?: number;
  /** Opaque, non-empty token returned by the same filter set. */
  cursor?: string;
}

export type PositionTriggerHistoryEventType =
  | "position_triggers_set"
  | "position_triggers_cancelled"
  | "position_triggers_invalidated"
  | "position_trigger_activated"
  | "position_trigger_executed"
  | "position_trigger_deferred"
  | "pending_triggers_attached"
  | "pending_triggers_discarded";

/**
 * Why a pending (pre-fill) bracket left the live set without installing:
 * an engine-defined label, the known names or any later one.
 * `install_rejected` is the silent protection-loss path: the fill stands but
 * the bracket could not install.
 */
export type PendingTriggerDiscardReason =
  | "order_cancelled"
  | "order_expired"
  | "order_replaced"
  | "unfilled_terminal"
  | "install_rejected"
  | "position_closed"
  | "upgrade_discarded"
  | OpenLabel;

/** Engine-defined label: the known names, or any later one. */
export type TriggerHistoryLimbKind = "stop_loss" | "take_profit" | OpenLabel;

/** Engine-defined label: the known names, or any later one. */
export type TriggerExecutionResult =
  "filled" | "partial" | "no_fill" | "rejected" | "invalidated" | OpenLabel;

export type TriggerMarketHistoryEventType =
  "trigger_market_deferred" | "trigger_market_resumed";

export type TriggerHistoryEventType =
  PositionTriggerHistoryEventType | TriggerMarketHistoryEventType;

/** Raw canonical engine attributes retained losslessly by the indexer. */
export interface TriggerHistoryPayloadBase {
  readonly [key: string]: string;
  event_key: string;
  block_height: string;
  execution_ordinal: string;
  event_ordinal: string;
  market: string;
}

export interface OwnerTriggerHistoryPayloadBase extends TriggerHistoryPayloadBase {
  owner: string;
  position_epoch: string;
  group_id: string;
}

/**
 * The pending (pre-fill) lifecycle's own owner base: coordinates and owner as
 * usual, but the bracket is bound to a not-yet-filled order, so it carries
 * `order_id` and no position identity — an attach has no position yet.
 */
export interface PendingTriggerHistoryPayloadBase extends TriggerHistoryPayloadBase {
  owner: string;
  /** The live, unfilled order the bracket is bound to; never "0". */
  order_id: string;
}

export interface PendingTriggersAttachedHistoryPayload extends PendingTriggerHistoryPayloadBase {
  /** "0" = the order carried no client order id (the engine's flatten). */
  client_order_id: string;
  /**
   * The wire's limb render — `trigger_price=<u64>,max_slippage_bps=<u64>,
   * client_trigger_id=<u64|none>` — or the empty string when the limb is
   * absent. At least one limb is present on every attach.
   */
  stop_loss: string;
  /** See {@link PendingTriggersAttachedHistoryPayload.stop_loss}. */
  take_profit: string;
}

export interface PendingTriggersDiscardedHistoryPayload extends PendingTriggerHistoryPayloadBase {
  reason: PendingTriggerDiscardReason;
}

/**
 * Additive since schema 39: `source_order_id` — the placement order whose
 * first fill installed this bracket, "0" = none (the engine's sentinel).
 * Optional because rows projected before the attribute existed lack it.
 */
export type PositionTriggersSetHistoryPayload =
  OwnerTriggerHistoryPayloadBase & {
    client_group_id: string;
    stop_limb_id: string;
    stop_client_trigger_id: string;
    take_profit_limb_id: string;
    take_profit_client_trigger_id: string;
    accepted_height: string;
    active_from_height: string;
    replaced_group_id: string;
    source_order_id?: string;
  };

export type PositionTriggersCancelledHistoryPayload =
  OwnerTriggerHistoryPayloadBase;

/**
 * Additive since schema 39: `invalidation_reason` — the engine's u8
 * attribute, "0" = unspecified. Optional because rows projected before the
 * attribute existed lack it.
 */
export type PositionTriggersInvalidatedHistoryPayload =
  OwnerTriggerHistoryPayloadBase & {
    invalidation_reason?: string;
  };

export interface PositionTriggerActivatedHistoryPayload extends OwnerTriggerHistoryPayloadBase {
  limb_id: string;
  client_group_id: string;
  client_trigger_id: string;
  limb_kind: TriggerHistoryLimbKind;
  trigger_price: string;
  frozen_mark: string;
  limit_price: string;
  requested_quantity: string;
  execution_order_id: string;
}

export interface PositionTriggerExecutedHistoryPayload extends PositionTriggerActivatedHistoryPayload {
  filled_quantity: string;
  residual_quantity: string;
  /** Signed aggregate fee; kept as a decimal string. */
  total_fee: string;
  result: TriggerExecutionResult;
  /** Empty when the terminal outcome has no additional reason. */
  reason: string;
}

export interface PositionTriggerDeferredHistoryPayload extends OwnerTriggerHistoryPayloadBase {
  limb_id: string;
  client_group_id: string;
  client_trigger_id: string;
  limb_kind: TriggerHistoryLimbKind;
  trigger_price: string;
  frozen_mark: string;
  requested_quantity: string;
  /** Engine-defined label, passed through. */
  reason: string;
}

export interface TriggerMarketDeferredHistoryPayload extends TriggerHistoryPayloadBase {
  /** Engine-defined label, passed through. */
  reason: string;
}

export interface TriggerMarketResumedHistoryPayload extends TriggerHistoryPayloadBase {
  /** Engine-defined label, passed through. */
  previous_reason: string;
}

/** One immutable chain-coordinate-keyed trigger history event. */
export interface TriggerHistoryEvent<
  TType extends TriggerHistoryEventType,
  TOwner extends string | null,
  TPayload extends TriggerHistoryPayloadBase,
> {
  eventKey: string;
  blockHeight: string;
  executionOrdinal: string;
  eventOrdinal: string;
  blockTime: string;
  eventType: TType;
  owner: TOwner;
  market: string;
  payload: TPayload;
}

export type PositionTriggerHistoryEvent =
  | TriggerHistoryEvent<
      "position_triggers_set",
      string,
      PositionTriggersSetHistoryPayload
    >
  | TriggerHistoryEvent<
      "position_triggers_cancelled",
      string,
      PositionTriggersCancelledHistoryPayload
    >
  | TriggerHistoryEvent<
      "position_triggers_invalidated",
      string,
      PositionTriggersInvalidatedHistoryPayload
    >
  | TriggerHistoryEvent<
      "position_trigger_activated",
      string,
      PositionTriggerActivatedHistoryPayload
    >
  | TriggerHistoryEvent<
      "position_trigger_executed",
      string,
      PositionTriggerExecutedHistoryPayload
    >
  | TriggerHistoryEvent<
      "position_trigger_deferred",
      string,
      PositionTriggerDeferredHistoryPayload
    >
  | TriggerHistoryEvent<
      "pending_triggers_attached",
      string,
      PendingTriggersAttachedHistoryPayload
    >
  | TriggerHistoryEvent<
      "pending_triggers_discarded",
      string,
      PendingTriggersDiscardedHistoryPayload
    >;

export type TriggerMarketHistoryEvent =
  | TriggerHistoryEvent<
      "trigger_market_deferred",
      null,
      TriggerMarketDeferredHistoryPayload
    >
  | TriggerHistoryEvent<
      "trigger_market_resumed",
      null,
      TriggerMarketResumedHistoryPayload
    >;

export interface PositionTriggerHistoryPage {
  triggerEvents: PositionTriggerHistoryEvent[];
  /** Empty when exhausted; otherwise pass back unchanged. */
  nextCursor: string;
}

export interface TriggerMarketHistoryPage {
  triggerMarketEvents: TriggerMarketHistoryEvent[];
  /** Empty when exhausted; otherwise pass back unchanged. */
  nextCursor: string;
}

/** One row of the auto-deleveraging queue for a market. Returned sorted by
 *  `adlScore` desc (front of the queue first). Decoded from the msgpack
 *  6-tuple `[owner, market, side, size, upnlNow, adlScore]`. Endpoint:
 *  `GET /v1/adl/queue/{market}`. */
export interface AdlQueueEntry {
  /** 20-byte owner address. */
  owner: Uint8Array;
  market: number;
  /** Position side: "Buy" = long, "Sell" = short. */
  side: "Buy" | "Sell";
  /** Position size in contracts. */
  size: bigint;
  /** Unrealized PnL at the current mark, signed. Always positive here
   *  (only profitable positions are queued). */
  upnlNow: bigint;
  /** `max(0, upnlNow) × leverage_bps`. Higher = closer to the front of the
   *  ADL queue. */
  adlScore: bigint;
}

/** One-round-trip market summary. Returned by `GET /v1/ticker/{market}`. */
export interface Ticker {
  /** Market id as decimal string. */
  market: string;
  /** Last fill price in the 24h window (empty/"0" if no trades). */
  lastPrice: string;
  /** Σ quantity across the 24h window (integer contracts). */
  volume24hContracts: string;
  /** Signed 24h change in basis points. Empty/"0" if no trades. */
  change24hBps: string;
  /** Base64 msgpack FundingInfo (mark EWMA, oracle, funding rate, interval). */
  fundingMsgpackB64: string;
  /** Base64 msgpack OrderbookSnapshot at depth=1. Empty for fresh markets. */
  orderbookMsgpackB64: string;
  /** Null today — the engine doesn't track open interest yet. */
  openInterest: string | null;
}

/** Information about a single open position.
 *
 * Fields 0-5 are the raw `Position` state; fields 6-11 (the "now"/
 * "if_fires"/"if_dies"/"since" fields) are response-only enrichments
 * computed by `query_account` in the node. Indices are stable with
 * the msgpack wire tuple returned by `/v1/account/{address}` — older
 * SDK versions that only read indices 0-5 continue to work; indices
 * 6+ are undefined on older responses (gateway returns them as of
 * commit `[Sprint 1 Day 1]` / 2026-04-24).
 */
export interface PositionInfo {
  /** [0] Owner address (20 bytes). */
  owner: Uint8Array;
  /** [1] Market identifier. */
  market: number;
  /** [2] Position side: "Buy" (long) or "Sell" (short). */
  side: "Buy" | "Sell";
  /** [3] Weighted-average entry price in micro-USDC (6 dp). */
  entryPrice: bigint;
  /** [4] Absolute position size in contracts (integer lots). */
  size: bigint;
  /** [5] Cumulative funding index at the time the position was last settled. */
  lastFundingIndex: bigint;

  // ── Response-only enrichment (indices 6-11, absent on legacy responses) ──

  /** [6] Unrealized P&L at the current mark, unconditional. Perp + CP use
   * the oracle as the current mark; binaries return 0 (no deterministic
   * current mark — use pnlIfFires/pnlIfDies for binary payoffs). */
  upnlNow?: bigint;
  /** [7] Maintenance margin this position contributes when its firing
   * branch is active. For Perp = always; for CP/Binary = zero under
   * the non-firing branch. */
  mmNow?: bigint;
  /** [8] Initial margin contribution, same semantics as mmNow. */
  imNow?: bigint;
  /** [9] Position value if its branch fires (μ = 1):
   *   `sign(side) × (settle × size − entry × size)`
   * Perp always fires. CP fires when event resolves to its branch.
   * Binary fires + settles to BINARY_PRICE_MAX × size. */
  pnlIfFires?: bigint;
  /** [10] Position value if its branch does NOT fire (μ = 0):
   *   `sign(side) × (0 − entry × size)`
   * Perp: equal to upnlNow (perps never die; reported for UI column
   * symmetry). CP/Binary: the non-firing payoff. */
  pnlIfDies?: bigint;
  /** [11] Funding accrued since the position's last settled funding index.
   * Positive = credit, negative = debit.
   *   `-sign(side) × (cumulative − lastFundingIndex) × size / FUNDING_SCALE`
   */
  fundingSince?: bigint;
  /** [12] ADL queue score: `max(0, upnlNow) × leverage_used`. Higher
   *  = closer to the front of the auto-deleveraging queue (Tier 3 of
   *  the bad-debt waterfall). Only profitable positions have a
   *  non-zero score; losers are liquidated long before they're at
   *  risk of being ADL'd.
   *
   *  Formula: `(positiveUpnl × notional × 10_000) / imNow`, with the
   *  10_000 factor expressing leverage in basis points so the product
   *  fits in i64 cleanly. Returned as 0 for losing or non-firing
   *  positions.
   *
   *  UIs should rank positions by `adlScore` desc to compute a
   *  per-market percentile and warn at >90th percentile (the v3
   *  design-doc threshold). Added 2026-04-25. */
  adlScore?: bigint;
  /** [13] Persistent generation of this live position. This is the only
   * canonical first-attach input for `SetPositionTriggers`; absent means the
   * bounded legacy backfill has not reached this row and callers must refuse
   * trigger placement rather than guess `1`. */
  positionEpoch?: bigint;
}

/** One entry per active event the account touches through a conditional.
 * Tuple of (eventId, branch) where branch is "Yes" or "No". Ordering is
 * ascending by eventId (deterministic across nodes).
 *
 * See AccountInfo.bindingScenario for semantics. */
export interface BindingScenarioEntry {
  eventId: number;
  branch: "Yes" | "No";
}

/** One deposit/withdrawal event from owner- and event-filtered
 * `/v1/history/account-events` pages. */
export interface HistoryCashFlow {
  /** Original engine event kind. `deposited` and `withdrawn` are the
   *  retired direct credits and debits, served from history only. */
  kind:
    | "deposited"
    | "withdrawn"
    | "deposit_confirmed"
    | "withdraw_requested"
    | "withdrawal_confirmed"
    | "withdrawal_failed";
  /** 20-byte owner address as hex. */
  owner: string;
  /** Principal amount in micro-USDC. Custody requests/refunds omit fees.
   * Empty on owner-scoped confirmations from compatible deployments; the
   * current indexer omits ownerless withdrawal_confirmed events entirely. */
  amount: string;
  /** Exact event balance delta: deposit amount, negated direct withdrawal
   * amount, or "0" on confirmation. Empty on withdrawal request/failure:
   * their payloads omit the custody fee included in the actual debit/refund. */
  signedDelta: string;
  /** Post-event balance when emitted; empty when absent from the event. */
  newBalance: string;
  /** Present on custody withdrawal events (request, confirmed, failed). */
  withdrawalId: string;
  /** Present on deposit_confirmed + withdrawal_confirmed. */
  solanaTxSig: string;
  /** Present on withdraw_requested only. */
  solanaDestination: string;
  /** Present on withdrawal_failed only. */
  reason: string;
  /** Block height at which the event landed. */
  blockHeight: number;
  /** Unix milliseconds. */
  timestamp: number;
}

/** Why a winning conditional-perp position did not convert into a
 * perpetual position on its underlying, as the engine names it on
 * `condition_met`. The result is paid in cash either way. */
export type ConversionFallbackReason =
  | "maintenance_margin"
  | "position_size_cap"
  | "open_interest_cap"
  | "cannot_price_or_margin"
  | "insufficient_balance";

/** One row of the per-user position-at-resolution log. Covers four
 * kinds — see `kind` field. Feeds Portfolio Resolved tab + Impact /
 * Prediction resolved-state "your outcome" block.
 *
 * Returned by `GET /v1/history/resolutions/{address}` and the
 * `historyResolutions` InfoRequest. Shipped 2026-04-24 (see Jesse's
 * P2 #7 in docs/api-scope.md). */
export interface HistoryResolution {
  /** One of "condition_met" | "condition_not_met" | "prediction_settled" |
   *  "conditional_void_settled", the names the indexer serves resolution
   *  history under. */
  kind:
    | "condition_met"
    | "condition_not_met"
    | "prediction_settled"
    | "conditional_void_settled";
  /** Event the resolved position belonged to, as a decimal string. */
  eventId: string;
  /** Child market ID (CPY/CPN or EBY/EBN). */
  market: string;
  /** 20-byte owner address as hex. */
  owner: string;
  /** Position side at resolution: "Buy" = long, "Sell" = short. */
  side: string;
  /** Position size at resolution, integer lots. String to preserve BIGINT. */
  size: string;
  /** Weighted-average entry price of the resolved position. */
  entryPrice: string;
  /** Settlement price. condition_met → the underlying's oracle price
   *  at or after the event's settlement time;
   *  prediction_settled → payoff_per_share (BINARY_PRICE_MAX winner, 0 loser;
   *  on a `VoidEvent`, its Yes price);
   *  conditional_void_settled → the underlying's oracle price at the Void;
   *  condition_not_met → "" (no mark; void path returns margin, no cash movement). */
  settlementPrice: string;
  /** Signed µUSDC paid to the owner's balance at resolution.
   *  condition_met → (settlementPrice − entryPrice) × size signed by
   *  side, for a converted winner and a winner that fell back alike: a
   *  converted winner's perpetual opens at the settlement price and its
   *  result is paid in cash, exactly as a fallback's is;
   *  prediction_settled → the cash paid;
   *  conditional_void_settled → the payoff at settlementPrice, weighted by
   *  the Void's Yes price (its complement on a No book);
   *  condition_not_met → "0". */
  realizedPnl: string;
  /** Quantity, in integer lots, that became a perpetual position on the
   *  underlying, opened at the settlement price (`settlementPrice`): the
   *  whole `size` when a winner converted, "0" when it did not, and "0" on
   *  every other kind. Either way the result is paid in cash (`realizedPnl`). */
  convertedSize: string;
  /** Why a condition_met winner did not convert into a perpetual; ""
   *  when it converted and on every other kind. */
  fallbackReason: ConversionFallbackReason | "";
  /** Block height at which the resolution landed. */
  blockHeight: number;
  /** Unix milliseconds. */
  timestamp: number;
}

/** Compatibility row from queryHistoryPositions(). A zero size is a closed
 * position; absent side/entry price become empty strings and block time is
 * projected to milliseconds. Use queryHistoryPositionsPage() for exact times,
 * nullable fields and pagination. */
export interface HistoryPositionSnapshot {
  /** 20-byte owner address as hex. */
  owner: string;
  /** Market ID as a decimal string. */
  market: string;
  /** Position side as served; empty when a closed position has no side.
   * Use HistoryPosition for the nullable representation. */
  side: string;
  /** Entry price in micro-USDC, or empty when absent on a close. */
  entryPrice: string;
  /** Absolute position size in contracts. "0" = closed. */
  size: string;
  /** Block height at which the snapshot landed. */
  blockHeight: number;
  /** Unix milliseconds. */
  timestamp: number;
}

/** Indexer position snapshot with exact timestamp and absent close fields retained. */
export interface HistoryPosition {
  owner: string;
  market: number;
  side: string | null;
  /** Micro-USDC decimal text; null when the closed position has no entry price. */
  entryPrice: string | null;
  /** Integer contracts as decimal text; zero denotes a closed position. */
  size: string;
  blockHeight: number;
  /** RFC 3339 timestamp, retaining the indexer's fractional-second precision. */
  blockTime: string;
}

/** One newest-first page. An empty nextCursor means there are no further rows. */
export interface HistoryPositionsPage {
  positions: HistoryPosition[];
  nextCursor: string;
}

/** One executed fill from `/v1/history/fills/{owner}` (or `/v1/fills`). */
export interface HistoryFill {
  /** Unsigned 64-bit fill identifier as a decimal string. NOTE: the indexer
   * currently emits it as a JSON number, so values beyond 2^53 would already
   * be rounded by JSON.parse before this client sees them — the string shape
   * here avoids adding a second rounding and is ready for a server-side
   * string cast (the same treatment price already gets). */
  fillId: string;
  market: number;
  blockHeight: number;
  /** RFC 3339 with nanoseconds, exactly as the indexer renders it. */
  blockTime: string;
  /** Price in µUSDC as a decimal string — never a float. */
  price: string;
  /** Quantity in contracts as a decimal string — never a float. */
  quantity: string;
  /** 20-byte maker address as hex. */
  makerOwner: string;
  /** 20-byte taker address as hex. */
  takerOwner: string;
  /** The maker's side: "Buy" or "Sell"; the taker took the other side. */
  makerSide: string;
  takerFee: number;
  makerFee: number;
}

/** One page of fills, newest first. An empty `nextCursor` means last page. */
export interface HistoryFillsPage {
  fills: HistoryFill[];
  nextCursor: string;
}

/** One position valued at its own reference; margins do not sum to account margins. */
export interface PositionSummary {
  market: number;
  side: "buy" | "sell" | "unknown";
  entryPrice: bigint;
  size: bigint;
  positionEpoch: bigint | null;
  /** Null for prediction binaries, which have no current mark. */
  upnlNow: bigint | null;
  mmNow: bigint;
  imNow: bigint;
  pnlIfFires: bigint;
  pnlIfDies: bigint;
  fundingSince: bigint;
  adlScore: bigint;
  /** Exact micro-USDC valuation reference; binary firing payout, not trading mark.
   * Null when absent from older v2 responses. */
  valuationPrice: bigint | null;
  /** Conditional thin-book restriction; market reduce-only/halted status is separate.
   * Null for other kinds or older responses. */
  bookRestricted: boolean | null;
  /** Why this leg is valued at its last accepted price instead of a live one; null when live. */
  stale: SettlementReferenceUnavailable | null;
}

/** Why a position has no live settlement reference. */
export type SettlementReferenceUnavailable =
  "stale" | "guard_unset" | "no_verdict" | "no_mark" | "thin_book" | "unknown";

/** A position the engine could not price at all, left out of the account totals. */
export interface UnpricedPosition {
  market: number;
  side: "buy" | "sell" | "unknown";
  entryPrice: bigint;
  size: bigint;
  reason: SettlementReferenceUnavailable;
}

/** Map-encoded v2 valuation. Amounts are exact micro-USDC; this is not a state witness. */
export interface AccountView {
  balance: bigint;
  equity: bigint;
  totalMm: bigint;
  totalIm: bigint;
  /** Binding-scenario equity over maintenance margin; null when no scenario carries risk. */
  marginRatioBps: bigint | null;
  bindingScenario: { eventId: number; branch: "yes" | "no" | "unknown" }[];
  feesAccrued: bigint;
  volume30dMicroUsdc: bigint;
  cashoutEquity: bigint;
  positions: PositionSummary[];
  /** Positions left out of the totals because no price exists for them. */
  unpriced: UnpricedPosition[];
  /** False when `unpriced` is non-empty, so equity and margins are partial. */
  totalsComplete: boolean;
}

/** Account valuation and the block height of that same response. */
export interface AccountSnapshot {
  height: number;
  account: AccountView;
}

/** Full account information including balance, positions, and margin state. */
export interface AccountInfo {
  /** [0] Available USDC balance in microUSDC (6 dp, e.g., 100_000_000_000 = $100,000). */
  balance: bigint;
  /** [1] Open positions for this account. */
  positions: PositionInfo[];
  /** [2] Total equity (balance + unrealized PnL) in microUSDC (6 dp).
   * Scenario-aware: worst-case equity across all resolution outcomes. */
  equity: bigint;
  /** [3] Total maintenance margin requirement in microUSDC (6 dp).
   * Scenario-aware: max MM across all resolution outcomes. */
  totalMm: bigint;
  /** [4] Total initial margin requirement in microUSDC (6 dp). */
  totalIm: bigint;
  /** [5] Margin ratio in basis points (equity / total notional * 10000). */
  marginRatioBps: bigint;
  /** [6] Resolution scenario that maximizes totalMm — the "binding" outcome.
   * One entry per active event, ascending by eventId.
   * Empty for perp-only accounts. Undefined on responses from gateways
   * older than 2026-04-24 (backward compat — the SDK decoder reads
   * msgpack arrays by index). See Jesse's P1 #3 in docs/api-scope.md. */
  bindingScenario?: BindingScenarioEntry[];
  /** [7] Cumulative trading fees paid (positive) or rebates received
   * (negative) by this account, in microUSDC. Updated atomically with
   * the fee debit at fill time. Powers the "lifetime trading cost"
   * line on the UI. New accounts read 0. Undefined on responses from
   * gateways predating 2026-05-03. BE-45. */
  feesAccrued?: bigint;
  /** [8] Rolling 30-day taker volume in microUSDC at the account's last
   * volume update. This is the value the engine uses to select market
   * fee tiers before the next fill. Undefined on older gateways. */
  volume30dMicroUsdc?: bigint;
}

/** Market kind discriminator. Wire shape mirrors the Rust `MarketKind`
 *  enum exactly: `"Perp"` is a bare string, the parameterised variants
 *  are `{ ConditionalPerp: [eventId, branch] }` /
 *  `{ PredictionBinary: [eventId, branch] }` — both keyed by the event. */
export type MarketKind =
  | "Perp"
  | { ConditionalPerp: [number, "Yes" | "No"] }
  | { PredictionBinary: [number, "Yes" | "No"] };

/** Mark-price source mode. Mirrors the engine's `MarkSourceMode` enum. */
export type MarkSourceMode = "OracleOnly" | "Median";

/** The market listing (`GET /v1/markets`) decoded row by row, with each
 *  decoded row's field count, for a caller that refuses a row whose layout
 *  differs from the wire this SDK pins. The decode ignores fields appended
 *  after the pinned width and fills missing trailing fields with their
 *  defaults, so a layout change at the end of a row decodes; only its field
 *  count shows it. A row that does not decode is reported in `refusedRows`
 *  instead of refusing the whole listing, when it names a market of its own;
 *  any other undecodable row refuses the whole listing. */
export interface MarketListing {
  /** The rows that decode as the pinned `MarketConfig`, in listing order. */
  markets: MarketConfig[];
  /** Fields in each decoded row, one per entry of `markets`. */
  rowFieldCounts: number[];
  /** Fields in the pinned wire `MarketConfig`. */
  pinnedFieldCount: number;
  /** The rows that do not decode (a market kind or mark-source mode the
   *  pinned wire does not know, a value out of range), in listing order,
   *  each named by its market. */
  refusedRows: RefusedMarketRow[];
}

/** A row of the market listing the decoder refused. */
export interface RefusedMarketRow {
  /** Position of the row in the listing. */
  index: number;
  /** The market the row names (its first field): non-zero, and named by no
   *  other row. A row that cannot be tied to a market refuses the whole
   *  listing instead, so a market is never lost without being named here. */
  market: number;
  /** Fields in the row. */
  fieldCount: number;
  /** Why the row was refused (the wire decoder's message). */
  error: string;
}

/** Configuration for a perpetual / conditional / binary market. The wire
 *  form is a MessagePack positional array; indices mirror the Rust struct
 *  field order in exchange-core/src/types.rs.
 *  Fields after index 7 use `#[serde(default)]` so older on-chain records
 *  decode cleanly. */
export interface MarketsSnapshot {
  chainId: Uint8Array;
  height: bigint;
  markets: MarketConfig[];
  /** Every event with its binaries and attached conditionals. */
  events: EventInfo[];
  /** Long and short open interest per market that has had positions, in
   *  ascending market order; a market missing from the list has none.
   *  `undefined` when the node does not serve open interest. */
  openInterest?: MarketOpenInterest[];
}

/** One market's open interest, in base-asset units per side. */
export interface MarketOpenInterest {
  market: number;
  long: bigint;
  short: bigint;
}

export interface MarketConfig {
  /** [0] Market identifier (unique integer). */
  market: number;
  /** [1] Initial margin requirement in basis points (e.g., 1000 = 10% = 10x max leverage). */
  imBps: number;
  /** [2] Maintenance margin requirement in basis points (e.g., 500 = 5%). */
  mmBps: number;
  /** [3] Taker fee rate in basis points (e.g., 5 = 0.05%). */
  takerFeeBps: number;
  /** [4] Maker fee rate in basis points (e.g., 2 = 0.02%). */
  makerFeeBps: number;
  /** [5] Funding interval in milliseconds (0 = funding disabled). */
  fundingIntervalMs: bigint;
  /** [6] Maximum absolute funding rate per interval in basis points. */
  maxFundingRateBps: number;
  /** [7] Market kind. Defaults to `"Perp"` for legacy records lacking this field. */
  kind?: MarketKind;
  /** [8] Per-account absolute position cap in contracts. 0 = no limit. */
  maxPositionSize?: bigint;
  /** [9] Default order TTL in ms. 0 = no TTL. */
  defaultTtlMs?: bigint;
  /** [10] Net-delta portfolio margin opt-in. */
  netDeltaMargin?: boolean;
  /** [11] Insurance-fund pool ID. Markets in different pools are insulated
   *  from each other's liquidation cascades. 0 = shared default pool. */
  poolId?: number;
  /** [12] Max oracle age (ms) before the engine refuses to read it. 0 = no check. */
  markPriceMaxOracleAgeMs?: bigint;
  /** [13] Volume-based fee tier table. Empty = flat taker/maker fees. */
  feeTiers?: FeeTier[];
  /** [14] Tick size in micro-USDC. 0 = no tick gate. */
  tickSize?: bigint;
  /** [15] Lot size in contracts. 0 = no lot gate. */
  lotSize?: bigint;
  /** [16] Primary oracle signer address (20 bytes). */
  primaryOracleSigner?: Address;
  /** [17] Oracle staleness window (ms) before fallback signers may publish. 0 = disabled. */
  oracleStalenessMs?: bigint;
  /** [18] Mark-price source mode. */
  markSourceMode?: MarkSourceMode;
  /** [19] Top-of-book spread cap (bps) for thin-book guard on Median mode. */
  maxMarkSpreadBps?: number;
  /** [20] Max age (ms) for composite-CEX price in Median mode. */
  cexCompositeStalenessMs?: bigint;
  /** [21] Published size scale: quantity is in units of 10^-szDecimals. */
  szDecimals?: number;
  /** [22] Human-readable ticker / short symbol (e.g. "BTC"). */
  ticker?: string;
  /** [23] Aggregate market open-interest cap in contracts. 0 = no cap. */
  maxOpenInterest?: bigint;
}

/** Per-tier fee schedule for the BE-47 volume-based maker-rebate program. */
export interface FeeTier {
  /** [0] Minimum 30-day rolling taker volume in micro-USDC. */
  min30dVolumeMicroUsdc: bigint;
  /** [1] Maker fee in tenth-basis-points. Negative = maker rebate. */
  makerFeeTenthBps: number;
  /** [2] Taker fee in tenth-basis-points. */
  takerFeeTenthBps: number;
}
