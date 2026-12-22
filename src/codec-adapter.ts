/**
 * Adapter between the TypeScript `Action` shape (camelCase fields, numeric
 * enums, `Uint8Array` byte fields, `bigint` u64s) and the JSON shape the Rust
 * core's `encode_payload` / `decode_payload` expect (snake_case fields, wire
 * enum forms). Field *order* is owned by Rust — this only translates names and
 * enum representations, so it replaced the ~770 lines of positional index
 * juggling that used to live in `codec.ts` with a data-driven transform.
 *
 * Correctness is covered by the codec round-trip tests (`codec.test.ts`), the
 * cross-language conformance vectors (`conformance.test.ts`), and the direct
 * WASM-vs-vectors differential (`wasm-codec.test.ts`).
 */

import type { WithdrawalProgress } from "./withdrawal-progress.js";
import { hexAddress } from "./read-values.js";
import {
  ActionType,
  KeyScheme,
  MAX_ORDERS_PER_BATCH,
  Outcome,
  Side,
  TimeInForce,
  type AccountInfo,
  type AccountView,
  type PositionSummary,
  type UnpricedPosition,
  type OpenOrder,
  type ActionTypeValue,
  type AdminAction,
  type EmergencyAction,
  type AgreedDeposit,
  type BridgePayoutConfig,
  type Validator,
  type ParkCause,
  type ParkedDepositPage,
  type QueuedDepositPage,
  type BridgeStatus,
  type DepositLocator,
  type EventInfo,
  type EventOracleSource,
  type EventStatus,
  type MarketConfig,
  type MarketKind,
  type MarketsSnapshot,
  type OperatorRegistry,
  type PendingDeposit,
  type PendingDepositPage,
  type PendingWithdrawal,
  type PendingWithdrawalPage,
  type PayoutVerdict,
  type PositionInfo,
  type PriceComparison,
  type RetiredTriggerMarketConfig,
  type DecodedAdminAction,
  type DecodedAction,
  type LimitOrderEntry,
  type MarketOrderEntry,
  type OrderEntry,
  type SetOracleGuards,
  type FundInsuranceFund,
  type WithdrawInsuranceFund,
  type ScheduleUpgrade,
  type SetLiquidationConfig,
  type SetOperatorReceiptRegistry,
  type SetBridgePayoutConfig,
  type SetDepositReceiptLimit,
  type SetWithdrawalPolicy,
  type SettleEvent,
  type AccountFeeOverrideChange,
  type VoidEvent,
  type WithdrawalPayoutReport,
  type WithdrawalPayoutVote,
  type WithdrawalRecord,
} from "./types.js";
import {
  validateFundInsuranceFund,
  validateWithdrawInsuranceFund,
} from "./insurance-funding.js";
import type { AuthorizedAgentsView } from "./authorized-agents.js";
import type {
  AccountLedger,
  FinancialStateView,
  LedgerPosition,
  MarketLedger,
} from "./financial-state.js";
import { bytesToHex } from "./crypto.js";
import { getWasm } from "./wasm-loader.js";
import { validateSetLiquidationConfig } from "./liquidation-config.js";
import { validateSetMarginOffsetPolicy } from "./margin-offsets.js";
import type { SetMarginOffsetPolicy } from "./types.js";
import type { MarketStatus, MarkSourceMode } from "./types.js";
import type {
  EventView,
  MarketsSnapshotView,
  MarketView,
} from "./markets-snapshot-view.js";
import { validateSetOracleGuards } from "./oracle-guards.js";
import { validateScheduleUpgrade } from "./upgrade-plan.js";
import { validateTicker } from "./ticker.js";
import { BINARY_PRICE_MAX } from "./binary.js";
import {
  validateLegacyTriggerConfig,
  validateCancelPositionTriggers,
  validateOrderTriggers,
  validateSetPositionTriggers,
} from "./triggers.js";

/** camelCase → snake_case for field names (matches Rust serde field idents). */
function camelToSnake(key: string): string {
  return key.replace(/([A-Z])/g, "_$1").toLowerCase();
}

/**
 * Field names whose mechanical camel→snake conversion does not match the Rust
 * struct ident. Populated as the differential test surfaces mismatches.
 */
const FIELD_OVERRIDES: Record<string, string> = {
  // `camelToSnake` keeps a digit attached to the preceding letters
  // (`min30d_volume…`); the Rust ident splits before the number.
  min30dVolumeMicroUsdc: "min_30d_volume_micro_usdc",
};

/**
 * Field names that carry a numeric TS enum which serializes as its variant
 * *name* on the wire. `EnumType[value]` yields the name (numeric enums have a
 * reverse mapping); `EnumType[name]` yields the number for the inverse.
 */
const NUMERIC_ENUM_FIELDS: Record<
  string,
  Record<string | number, string | number>
> = {
  side: Side,
  timeInForce: TimeInForce,
  outcome: Outcome,
};

/**
 * Encode an `EventOracleSource` for `serde_wasm_bindgen` deserialization.
 * Externally-tagged enum: the unit variant is a bare string, struct variants
 * are `{ Variant: { snake_case_fields } }` (a MAP — serde_wasm_bindgen
 * deserializes struct variants from maps, not the positional arrays rmp-serde
 * emits on the wire).
 */
function eventOracleSourceToWasm(
  src: EventOracleSource | null | undefined,
): unknown {
  if (src === null || src === undefined) return null;
  switch (src.kind) {
    case "QuorumAttested":
      return "QuorumAttested";
    case "UnderlyingPriceVsStrike":
      return {
        UnderlyingPriceVsStrike: {
          strike_price: src.strikePrice,
          comparison: src.comparison,
        },
      };
    case "MarketOracle":
      return {
        MarketOracle: {
          market: src.market,
          strike_price: src.strikePrice,
          comparison: src.comparison,
        },
      };
  }
}

/**
 * `MarkSourceMode` is a plain serde enum, so `serde_wasm_bindgen` wants the
 * variant *name* (the numeric `0 | 1` the SDK exposes is only rmp-serde's
 * compact wire index). `encode_payload` re-emits it as that index, so the
 * output still matches the legacy codec.
 */
const MARK_SOURCE_MODE_NAMES: Record<number, string> = {
  0: "OracleOnly",
  1: "Median",
};

/**
 * Externally-tagged governance enum variants that carry NO fields, so serde
 * serializes them as a bare string rather than a `{ Variant: … }` map. Keyed
 * explicitly because a fieldless struct variant (`Variant {}`) is NOT one
 * of these — it keeps the map form.
 */
const GOVERNANCE_UNIT_VARIANTS = new Set<string>([
  "UnpauseBridge",
  "PauseBridge",
]);

export class UnsupportedGovernanceActionError extends Error {}

function requireSupportedGovernanceKind(kind: string): void {
  if (kind === "SetFundedWithdrawalPolicy") {
    throw new UnsupportedGovernanceActionError(
      `unsupported governance action: ${kind}`,
    );
  }
}

/**
 * Encode a governance `AdminAction` / `EmergencyAction` for
 * `serde_wasm_bindgen`: an externally-tagged enum whose struct variants are
 * `{ Variant: { snake_case_fields } }` (a MAP). The TS shape is
 * `{ kind, value }`; the variant name is preserved verbatim (NOT snake-cased)
 * and the inner struct is converted recursively.
 */
function governanceActionToWasm(value: unknown): unknown {
  if (value === null || value === undefined) return value;
  const v = value as { kind: string; value?: unknown };
  requireSupportedGovernanceKind(v.kind);
  // True UNIT variants (no fields at all) serialize as a bare string, matching
  // serde's externally-tagged unit-variant form. This is distinct from
  // fieldless STRUCT variants (`Variant {}`), which
  // stay in the `{ Variant: {} }` map form — so the set is explicit, not
  // inferred from a missing `value`.
  if (GOVERNANCE_UNIT_VARIANTS.has(v.kind)) return v.kind;
  validateGovernanceAction(v);
  // `Batch` is the one variant whose payload is a LIST of nested enum items
  // (`AdminBatchItem[]`) rather than a struct — each item is itself
  // `{ kind, value }` and converts through this same function.
  if (Array.isArray(v.value)) {
    return { [v.kind]: v.value.map(governanceActionToWasm) };
  }
  return {
    [v.kind]: v.value ? convertObject(v.value as Record<string, unknown>) : {},
  };
}

/** Client-side parity checks shared by the encode and read directions. */
function validateGovernanceAction(v: { kind: string; value?: unknown }): void {
  if (v.kind === "SetTriggerMarketConfig") {
    validateLegacyTriggerConfig(v.value as RetiredTriggerMarketConfig);
  }
  if (v.kind === "SetOracleGuards") {
    validateSetOracleGuards(v.value as SetOracleGuards);
  }
  if (v.kind === "FundInsuranceFund") {
    validateFundInsuranceFund(v.value as FundInsuranceFund);
  }
  if (v.kind === "WithdrawInsuranceFund") {
    validateWithdrawInsuranceFund(v.value as WithdrawInsuranceFund);
  }
  if (v.kind === "ScheduleUpgrade") {
    validateScheduleUpgrade(v.value as ScheduleUpgrade);
  }
  if (v.kind === "SetLiquidationConfig") {
    validateSetLiquidationConfig(v.value as SetLiquidationConfig);
  }
  if (v.kind === "SetOperatorReceiptRegistry") {
    validateSetOperatorReceiptRegistry(v.value as SetOperatorReceiptRegistry);
  }
  if (v.kind === "SetBridgePayoutConfig") {
    validateSetBridgePayoutConfig(v.value as SetBridgePayoutConfig);
  }
  if (v.kind === "SetDepositReceiptLimit") {
    validateSetDepositReceiptLimit(v.value as SetDepositReceiptLimit);
  }
  if (v.kind === "SetWithdrawalPolicy") {
    validateSetWithdrawalPolicy(v.value as SetWithdrawalPolicy);
  }
  if (v.kind === "SetMarginOffsetPolicy") {
    validateSetMarginOffsetPolicy(v.value as SetMarginOffsetPolicy);
  }
  if (v.kind === "VoidEvent") {
    validateVoidEvent(v.value as VoidEvent);
  }
  if (v.kind === "SettleEvent") {
    validateSettleEvent(v.value as SettleEvent);
  }
  if (v.kind === "SetAccountFeeOverride") {
    validateAccountFeeOverrideChange(v.value as AccountFeeOverrideChange);
  }
}

/** The revert sentinel: the account's fills go back to the market's fee. */
const FEE_OVERRIDE_REVERT_SENTINEL = 0xffff_ffff;

/** The engine's fee checks (code 42): each fee `0..=10_000` basis points or
 *  the revert sentinel. The `seq` replay guard needs the stored sequence, so
 *  only the engine checks it. */
function validateAccountFeeOverrideChange(
  change: AccountFeeOverrideChange,
): void {
  for (const [name, bps] of [
    ["takerFeeBps", change.takerFeeBps],
    ["makerFeeBps", change.makerFeeBps],
  ] as const) {
    if (
      !Number.isInteger(bps) ||
      bps < 0 ||
      (bps > 10_000 && bps !== FEE_OVERRIDE_REVERT_SENTINEL)
    ) {
      throw new Error(
        `setAccountFeeOverride ${name} ${bps} is outside 0..=10000 and is not the revert sentinel ${FEE_OVERRIDE_REVERT_SENTINEL}`,
      );
    }
  }
}

function validateSettleEvent(action: SettleEvent): void {
  if (action.outcome !== Outcome.Yes && action.outcome !== Outcome.No) {
    throw new Error(
      `settleEvent outcome must be Yes or No, got ${Outcome[action.outcome] ?? action.outcome}`,
    );
  }
}

function validateVoidEvent(action: VoidEvent): void {
  if (action.yesPrice < 0n || action.yesPrice > BINARY_PRICE_MAX) {
    throw new Error(
      `voidEvent yesPrice ${action.yesPrice} is outside 0..=${BINARY_PRICE_MAX}`,
    );
  }
}

/** The quorum must be reachable and the roster duplicate-free: threshold in
 *  `1..=operatorKeys.length`, every key 32 bytes and named once. Reads,
 *  `decodeSigningMessage` and the content hash apply this shape check only,
 *  so a proposal stored before
 *  the engine's signature floor (exchange 2.23.0) still decodes; a payload
 *  about to be signed is also held to the floor
 *  (`requireOperatorReceiptSignatureFloor`). */
function validateSetOperatorReceiptRegistry(
  registry: SetOperatorReceiptRegistry,
): void {
  const n = registry.operatorKeys.length;
  if (registry.threshold < 1 || registry.threshold > n) {
    throw new Error(
      `setOperatorReceiptRegistry threshold ${registry.threshold} is outside 1..=${n}`,
    );
  }
  const seen = new Set<string>();
  for (const [index, key] of registry.operatorKeys.entries()) {
    if (key.length !== 32) {
      throw new Error(
        `setOperatorReceiptRegistry operatorKeys[${index}] must be 32 bytes`,
      );
    }
    const hex = bytesToHex(key);
    if (seen.has(hex)) {
      throw new Error(
        `setOperatorReceiptRegistry operatorKeys[${index}] duplicates an earlier key`,
      );
    }
    seen.add(hex);
  }
}

/** DEC-254: the engine's signature floor for the operator receipt registry. */
const OPERATOR_RECEIPT_SIGNATURE_FLOOR = 2;

/** The engine refuses, at propose and with code 61 (`InvalidAdminAction`), a
 *  registry with fewer than two operator keys or a threshold outside
 *  `2..=operatorKeys.length` (DEC-254). Apply the floor when preparing a
 *  new signature. The wire adapter still supports decoding and re-encoding
 *  transactions signed before the floor. */
export function requireOperatorReceiptSignatureFloor(
  action: DecodedAction,
): void {
  if (
    action.type !== "ProposeAdminAction" &&
    action.type !== "ApproveAdminAction"
  ) {
    return;
  }
  const v = action.data.action as { kind?: unknown; value?: unknown } | null;
  if (v?.kind !== "SetOperatorReceiptRegistry") return;
  const registry = v.value as SetOperatorReceiptRegistry;
  const floor = OPERATOR_RECEIPT_SIGNATURE_FLOOR;
  const n = registry.operatorKeys.length;
  if (n < floor) {
    throw new Error(
      `setOperatorReceiptRegistry needs at least ${floor} operatorKeys, got ${n}: the engine refuses a roster below its signature floor of ${floor} (DEC-254)`,
    );
  }
  if (
    !Number.isInteger(registry.threshold) ||
    registry.threshold < floor ||
    registry.threshold > n
  ) {
    throw new Error(
      `setOperatorReceiptRegistry threshold ${registry.threshold} is outside ${floor}..=${n}: the engine refuses a threshold below its signature floor of ${floor} (DEC-254) or above the number of operatorKeys`,
    );
  }
}

/** The wire's rule: the window is at least one second and, with both caps
 *  on (non-zero), the per-deposit maximum fits under the window cap. */
function validateSetDepositReceiptLimit(limit: SetDepositReceiptLimit): void {
  if (limit.windowSecs < 1) {
    throw new Error("setDepositReceiptLimit windowSecs must be at least 1");
  }
  const { perReceiptMaxMicroUsdc: maximum, windowCapMicroUsdc: cap } = limit;
  if (maximum !== 0n && cap !== 0n && maximum > cap) {
    throw new Error(
      `setDepositReceiptLimit perReceiptMaxMicroUsdc ${maximum} is above windowCapMicroUsdc ${cap}`,
    );
  }
}

/** The wire's rule: the minimum net withdrawal is not below the fee. */
function validateSetWithdrawalPolicy(policy: SetWithdrawalPolicy): void {
  if (policy.minWithdrawalMicroUsdc < policy.feeMicroUsdc) {
    throw new Error(
      `setWithdrawalPolicy minWithdrawalMicroUsdc ${policy.minWithdrawalMicroUsdc} is below feeMicroUsdc ${policy.feeMicroUsdc}`,
    );
  }
}

/** The wire's rule: both addresses are 32 non-zero bytes and differ, so the
 *  vault check stays on and the rent wallet is never the payout path. */
function validateSetBridgePayoutConfig(config: SetBridgePayoutConfig): void {
  for (const [name, address] of [
    ["payoutMultisig", config.payoutMultisig],
    ["opsWallet", config.opsWallet],
  ] as const) {
    if (address.length !== 32) {
      throw new Error(`setBridgePayoutConfig ${name} must be 32 bytes`);
    }
    if (!address.some((byte) => byte !== 0)) {
      throw new Error(`setBridgePayoutConfig ${name} must not be zero`);
    }
  }
  if (bytesToHex(config.payoutMultisig) === bytesToHex(config.opsWallet)) {
    throw new Error(
      "setBridgePayoutConfig opsWallet must differ from payoutMultisig",
    );
  }
}

/**
 * Public form of the governance-enum encoder, for WASM entry points that take
 * a bare `AdminAction` / `EmergencyAction` outside an action payload (the
 * content-hash binding in `codec.ts`).
 */
export function adminActionToWasm(
  action: DecodedAdminAction | EmergencyAction,
): unknown {
  return governanceActionToWasm(action);
}

function convertValue(camelKey: string, value: unknown): unknown {
  if (camelKey === "oracleSource") {
    return eventOracleSourceToWasm(value as EventOracleSource);
  }
  // The governance `action` field is a nested externally-tagged enum
  // (`AdminAction` on propose/approve, `EmergencyAction` on emergency).
  // ExecInsuranceFund's `action` is already canonical bytes.
  if (camelKey === "action" && !(value instanceof Uint8Array)) {
    return governanceActionToWasm(value);
  }
  // Unknown enum values throw HERE, by field name — letting `undefined` cross
  // into serde_wasm_bindgen surfaces as an unrelated-looking
  // "invalid type: unit value" from inside the WASM core.
  if (camelKey === "markSourceMode" && typeof value === "number") {
    const name = MARK_SOURCE_MODE_NAMES[value];
    if (name === undefined) {
      throw new Error(`unknown markSourceMode value: ${value}`);
    }
    return name;
  }
  const enumMap = NUMERIC_ENUM_FIELDS[camelKey];
  if (enumMap && typeof value === "number") {
    const name = enumMap[value];
    if (name === undefined) {
      throw new Error(`unknown ${camelKey} enum value: ${value}`);
    }
    return name;
  }
  if (value instanceof Uint8Array) return value;
  if (Array.isArray(value)) {
    // Arrays of nested objects (e.g. AtomicBasketOrder.legs) recurse; arrays of
    // scalars pass through.
    return value.map((v) =>
      v && typeof v === "object" && !(v instanceof Uint8Array)
        ? convertObject(v as Record<string, unknown>)
        : v,
    );
  }
  if (typeof value === "object") {
    return convertObject(value as Record<string, unknown>);
  }
  return value;
}

function convertObject(data: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(data)) {
    // Nullish fields are dropped, never passed across as a JS null/undefined:
    // serde applies `#[serde(default)]` / `Option::None` to a *missing* key,
    // while a present null fails deserialization into non-Option defaulted
    // fields ("invalid type: unit value" for `post_only`, `time_in_force`, …).
    // Dropping reproduces the legacy codec's `?? default` nullish coalescing;
    // for `Option` fields a missing key and an explicit null both encode as
    // nil, so the bytes are identical either way.
    if (v === null || v === undefined) continue;
    const snake = FIELD_OVERRIDES[k] ?? camelToSnake(k);
    out[snake] = convertValue(k, v);
  }
  return out;
}

/**
 * Refuse a market creation whose ticker breaks the ticker rule, on every
 * signable shape that creates a market: a `CreateMarket` proposed or approved
 * through governance, alone or as an item of an admin `Batch`. Encode direction only: decoding never checks, so
 * markets created before the rule still read back. `adminProposalContentHash`
 * does not check either, so the hash of a proposal already on chain can still
 * be recomputed (for example to reject it).
 */
function validateCreateMarketTickers(action: DecodedAction): void {
  if (
    action.type === "ProposeAdminAction" ||
    action.type === "ApproveAdminAction"
  ) {
    const admin = action.data.action;
    const items = admin.kind === "Batch" ? admin.value : [admin];
    for (const item of items) {
      if (item.kind === "CreateMarket") validateTicker(item.value.ticker ?? "");
    }
  }
}

/** The wire refuses a batch with no orders or more than the cap; say so
 *  here, by count, rather than as an untagged-enum mismatch. */
function validateListSize(orders: number): void {
  if (orders < 1 || orders > MAX_ORDERS_PER_BATCH) {
    throw new Error(
      `1 to ${MAX_ORDERS_PER_BATCH} orders per call, got ${orders}`,
    );
  }
}

/** One limit or market order as its `PlaceOrders` wire entry. Every
 *  non-optional field is set: the entry has no serde defaults. */
function orderEntryToWasm(
  order:
    | { kind: "limit"; entry: LimitOrderEntry }
    | { kind: "market"; entry: Omit<MarketOrderEntry, "kind"> },
): Record<string, unknown> {
  const { entry } = order;
  const kind =
    order.kind === "market"
      ? { Market: { worst_price: order.entry.worstPrice ?? null } }
      : {
          Limit: {
            price: order.entry.price,
            time_in_force: convertValue(
              "timeInForce",
              order.entry.timeInForce ?? TimeInForce.Gtc,
            ),
            post_only: order.entry.postOnly ?? false,
          },
        };
  return {
    ...convertObject({
      market: entry.market,
      side: entry.side,
      quantity: entry.quantity,
      clientOrderId: entry.clientOrderId,
      stopLoss: entry.stopLoss,
      takeProfit: entry.takeProfit,
    }),
    kind,
    reduce_only: entry.reduceOnly ?? false,
  };
}

const sharedOrderFields = [
  "market",
  "side",
  "quantity",
  "clientOrderId",
  "stopLoss",
  "takeProfit",
  "reduceOnly",
];
const marketOrderFields = [...sharedOrderFields, "worstPrice"];
const limitOrderFields = [
  ...sharedOrderFields,
  "price",
  "timeInForce",
  "postOnly",
];

const triggerLimbFields = ["triggerPrice", "maxSlippageBps", "clientTriggerId"];

function checkFields(
  data: object,
  fields: readonly string[],
  path: string,
): void {
  for (const key of Reflect.ownKeys(data)) {
    if (typeof key !== "string" || !fields.includes(key)) {
      throw new TypeError(`Unsupported ${path} field: ${String(key)}`);
    }
  }
}

/** Limbs encode through the generic converter, so an unknown key would pass
 *  through and a snake_case duplicate would override the validated value. */
function checkOrderFields(
  data: { stopLoss?: object | null; takeProfit?: object | null },
  fields: readonly string[],
  path: string,
): void {
  checkFields(data, fields, path);
  if (data.stopLoss != null)
    checkFields(data.stopLoss, triggerLimbFields, `${path}.stopLoss`);
  if (data.takeProfit != null)
    checkFields(data.takeProfit, triggerLimbFields, `${path}.takeProfit`);
}

/** Visit the actual batch entries, without invoking array methods or getters. */
export function mapOrderEntries<T, U>(
  orders: readonly T[],
  convert: (entry: T, index: number) => U,
): U[] {
  if (!Array.isArray(orders)) {
    throw new TypeError("Order inputs must use dense arrays");
  }
  const length = orders.length;
  if (Reflect.ownKeys(orders).length !== length + 1) {
    throw new TypeError("Order inputs must use dense arrays");
  }
  return Array.from({ length }, (_, index) => {
    const descriptor = Object.getOwnPropertyDescriptor(orders, index);
    if (!descriptor || !("value" in descriptor)) {
      throw new TypeError(`Cannot copy order array entry: ${index}`);
    }
    return convert(descriptor.value as T, index);
  });
}

/** The order actions as the list action they encode as: a single order or
 *  cancel is a list of one. Null for every other action. */
function listFieldsToWasm(
  action: DecodedAction,
): Record<string, unknown> | null {
  switch (action.type) {
    case "PlaceOrder":
      checkOrderFields(
        action.data,
        [...limitOrderFields, "owner"],
        action.type,
      );
      validateOrderTriggers(action.data);
      return {
        owner: action.data.owner,
        orders: [orderEntryToWasm({ kind: "limit", entry: action.data })],
      };
    case "MarketOrder":
      checkOrderFields(
        action.data,
        [...marketOrderFields, "owner"],
        action.type,
      );
      validateOrderTriggers(action.data);
      return {
        owner: action.data.owner,
        orders: [orderEntryToWasm({ kind: "market", entry: action.data })],
      };
    case "PlaceOrders": {
      checkFields(action.data, ["owner", "orders"], action.type);
      const { owner, orders } = action.data;
      validateListSize(orders.length);
      return {
        owner,
        orders: mapOrderEntries(orders, (entry, index) => {
          const path = `PlaceOrders.orders[${index}]`;
          const { kind } = entry;
          if (kind !== undefined && kind !== "limit" && kind !== "market") {
            throw new TypeError(`Unsupported ${path} kind: ${String(kind)}`);
          }
          const market = kind === "market";
          checkOrderFields(
            entry,
            [...(market ? marketOrderFields : limitOrderFields), "kind"],
            path,
          );
          validateOrderTriggers(entry);
          return kind === "market"
            ? orderEntryToWasm({ kind, entry })
            : orderEntryToWasm({ kind: "limit", entry });
        }),
      };
    }
    case "CancelOrder":
      return { owner: action.data.owner, order_ids: [action.data.orderId] };
    case "CancelOrders":
      validateListSize(action.data.orderIds.length);
      return { owner: action.data.owner, order_ids: action.data.orderIds };
    case "CancelClientOrder":
      return {
        owner: action.data.owner,
        client_order_ids: [action.data.clientOrderId],
      };
    case "CancelClientOrders":
      validateListSize(action.data.clientOrderIds.length);
      return {
        owner: action.data.owner,
        client_order_ids: action.data.clientOrderIds,
      };
    case "AmendOrders":
      validateListSize(action.data.amends.length);
      return {
        owner: action.data.owner,
        amends: action.data.amends.map((entry) => ({
          order_id: entry.orderId,
          new_price: entry.newPrice ?? null,
          new_quantity: entry.newQuantity ?? null,
        })),
      };
    default:
      return null;
  }
}

/**
 * Translate a current or historical action for canonical wire encoding.
 * This internal adapter does not decide whether an action is submittable.
 */
export function toWasmFields(action: DecodedAction): {
  actionType: ActionTypeValue;
  fields: Record<string, unknown>;
} {
  if (action.type === "SetPositionTriggers") {
    validateSetPositionTriggers(action.data);
  } else if (action.type === "CancelPositionTriggers") {
    validateCancelPositionTriggers(action.data);
  } else if (action.type === "CancelReplaceOrder") {
    // Pre-fill SL/TP limbs on order actions: same client-side parity as the
    // 0x25/0x26 validators above (absent limbs pass — no bracket requested).
    validateOrderTriggers(action.data);
  }
  validateCreateMarketTickers(action);
  const actionType = ActionType[action.type] as ActionTypeValue;
  const fields =
    listFieldsToWasm(action) ??
    registerKeyToWasm(action) ??
    convertObject(action.data as unknown as Record<string, unknown>);

  return {
    actionType,
    fields,
  };
}

/** `RegisterKey`'s key crosses as the wire's `[scheme, key bytes]` pair. */
function registerKeyToWasm(
  action: DecodedAction,
): Record<string, unknown> | null {
  if (action.type !== "RegisterKey") return null;
  const { scheme, bytes } = action.data.key;
  return { key: [scheme, bytes] };
}

function registerKeyFromWasm(
  actionType: ActionTypeValue,
  fields: unknown,
): DecodedAction | null {
  if (actionType !== ActionType.RegisterKey) return null;
  const [scheme, bytes] = (fields as { key: [number, Uint8Array | number[]] })
    .key;
  if (!(scheme in KeyScheme)) {
    throw new Error(`unknown key scheme: ${scheme}`);
  }
  return {
    type: "RegisterKey",
    data: {
      key: {
        scheme: scheme as KeyScheme,
        bytes: bytes instanceof Uint8Array ? bytes : Uint8Array.from(bytes),
      },
    },
  };
}

// ---------------------------------------------------------------------------
// Decode direction: WASM `decode_payload` output → TS `Action`
// ---------------------------------------------------------------------------

/** action_type byte → `Action["type"]` name (inverse of `ActionType`; the
 *  list name wins over its single aliases). The list bytes resolve per
 *  payload in `fromWasmFields`. */
const ACTION_TYPE_NAMES = Object.fromEntries(
  Object.entries(ActionType)
    .reverse()
    .map(([name, byte]) => [byte, name]),
) as Record<number, DecodedAction["type"]>;

/** snake_case override → camelCase (inverse of `FIELD_OVERRIDES`). */
const FIELD_OVERRIDES_REVERSE: Record<string, string> = Object.fromEntries(
  Object.entries(FIELD_OVERRIDES).map(([camel, snake]) => [snake, camel]),
);

function snakeToCamel(key: string): string {
  return (
    FIELD_OVERRIDES_REVERSE[key] ??
    key.replace(/_([a-z0-9])/g, (_m, c: string) => c.toUpperCase())
  );
}

/** enum variant name → numeric value (inverse of `NUMERIC_ENUM_FIELDS`). */
const MARK_SOURCE_MODE_VALUES: Record<string, number> = {
  OracleOnly: 0,
  Median: 1,
};

/**
 * Fields that are byte strings (`Uint8Array`) in the TS `Action` shape. The
 * WASM core may hand them back as plain number arrays (fixed-size `[u8; N]`
 * serializes as a sequence), so the decode direction converts these — and only
 * these — by name. Any future numeric-*list* field (e.g. a `Vec<u32>` of
 * market ids) must NOT be added here; keying by name is what keeps such a
 * field from being silently truncated into bytes.
 */
const BYTE_FIELDS = new Set([
  "agentPubkey",
  "source",
  "recipient",
  "owner",
  "primaryOracleSigner",
  "signer",
  "solanaDestination",
  "solanaTxSig",
  "vault",
  // Governance signer/commitment fields (20- or 32-byte).
  "proposer",
  "approver",
  "rejecter",
  "contentHash",
  // Bridge-operator message byte fields: every vote, payout record and
  // pause vote binds `deploymentId` and `chainId` and carries its operator's
  // 64-byte `signature`.
  "deploymentId",
  "chainId",
  "signature",
  // SetBridgePayoutConfig's two 32-byte Solana addresses.
  "payoutMultisig",
  "opsWallet",
  // AccountFeeOverrideChange's 20-byte account.
  "account",
  "evidenceDigest",
  "bundle",
]);

/** Decode a governance `{ Variant: {...} }` enum back into `{ kind, value }`. */
function governanceActionFromWasm(value: unknown): unknown {
  if (value === null || value === undefined) return value;
  // A unit variant comes back from serde-wasm-bindgen as a bare string. Check
  // it against the same allowlist the encoder uses rather than trusting any
  // string as a variant name: a newer engine's unit variant must throw here —
  // the loudness the `markSourceMode` branch below applies — not decode to a
  // `kind` outside the `AdminAction` union that callers may render or approve.
  if (typeof value === "string") {
    if (!GOVERNANCE_UNIT_VARIANTS.has(value)) {
      throw new Error(`unknown governance unit variant: ${value}`);
    }
    return { kind: value };
  }
  const obj = value as Record<string, unknown>;
  const kind = Object.keys(obj)[0];
  requireSupportedGovernanceKind(kind);
  const inner = obj[kind];
  // `Batch` carries a list of nested enum items; mirror the encoder's branch.
  if (Array.isArray(inner)) {
    return { kind, value: inner.map(governanceActionFromWasm) };
  }
  return {
    kind,
    value: inner ? fromWasmObject(inner as Record<string, unknown>) : {},
  };
}

/** Decode an `EventOracleSource` from serde's `{ Variant: {...} }` / string form. */
function eventOracleSourceFromWasm(v: unknown): EventOracleSource | null {
  if (v === null || v === undefined) return null;
  if (v === "QuorumAttested") return { kind: "QuorumAttested" };
  if (typeof v === "object") {
    const obj = v as Record<string, unknown>;
    if ("UnderlyingPriceVsStrike" in obj) {
      const f = obj.UnderlyingPriceVsStrike as Record<string, unknown>;
      return {
        kind: "UnderlyingPriceVsStrike",
        strikePrice: BigInt(f.strike_price as string | number | bigint),
        comparison: f.comparison as PriceComparison,
      };
    }
    if ("MarketOracle" in obj) {
      const f = obj.MarketOracle as Record<string, unknown>;
      return {
        kind: "MarketOracle",
        market: Number(f.market),
        strikePrice: BigInt(f.strike_price as string | number | bigint),
        comparison: f.comparison as PriceComparison,
      };
    }
  }
  throw new Error(`unknown EventOracleSource: ${JSON.stringify(v)}`);
}

// Optional action fields typed `?: T` (no `| null`) must decode as `undefined`
// when absent, unlike the `?: T | null` fields (which stay `null`). These are
// the ones that encode as an absent/nil wire value rather than a default.
const UNDEFINED_WHEN_ABSENT = new Set([
  "oracleSource",
  "description",
  "rules",
  "poolId",
  "maxSlippageBps",
]);

function fromWasmValue(camelKey: string, value: unknown): unknown {
  if (value === null || value === undefined) {
    return UNDEFINED_WHEN_ABSENT.has(camelKey) ? undefined : null;
  }
  // serde-wasm-bindgen serializes u8 byte fields as a Uint8Array — pass it
  // through before the generic object branch would iterate its indices.
  if (value instanceof Uint8Array) return value;
  if (camelKey === "oracleSource") return eventOracleSourceFromWasm(value);
  // A governance `action` is either a `{ Variant: … }` map or, for a unit
  // variant, a bare string — route both through the enum decoder.
  if (
    camelKey === "action" &&
    (typeof value === "object" || typeof value === "string")
  ) {
    return governanceActionFromWasm(value);
  }
  // `newMembers` (UpdateAdminSignerRegistry), `add`/`remove`
  // (UpdateAuthoritySet) and `operatorKeys` (SetOperatorReceiptRegistry)
  // are each a list of fixed-width byte
  // strings; convert every element to a Uint8Array, unlike the
  // single-value BYTE_FIELDS above.
  if (
    (camelKey === "newMembers" ||
      camelKey === "add" ||
      camelKey === "remove" ||
      camelKey === "operatorKeys") &&
    Array.isArray(value)
  ) {
    return value.map((m) =>
      m instanceof Uint8Array ? m : Uint8Array.from(m as number[]),
    );
  }
  // SetValidators `validators`: `{ address, power }` objects, the address a
  // 20-byte array.
  if (camelKey === "validators" && Array.isArray(value)) {
    return value.map((v) => {
      const { address, power } = fromWasmObject(
        v as Record<string, unknown>,
      ) as { address: Uint8Array | number[]; power: bigint | number };
      return {
        address:
          address instanceof Uint8Array ? address : Uint8Array.from(address),
        power: BigInt(power),
      };
    });
  }
  // Operator receipt proof `signatures` is a list of 64-byte ed25519 signatures
  // (Vec<Vec<u8>>); each element is a byte array, so convert like `newMembers`.
  // Without this the generic array branch would treat each inner number[] as a
  // nested object.
  if (camelKey === "signatures" && Array.isArray(value)) {
    return value.map((s) =>
      s instanceof Uint8Array ? s : Uint8Array.from(s as number[]),
    );
  }
  // Same loudness as the encode direction: an unknown variant name (e.g. a
  // newer engine's wire) throws by field name instead of decoding to a silent
  // `undefined`. `decodeSigningMessage` degrades this to `decodeError`.
  if (camelKey === "markSourceMode" && typeof value === "string") {
    const num = MARK_SOURCE_MODE_VALUES[value];
    if (num === undefined) {
      throw new Error(`unknown markSourceMode variant: ${value}`);
    }
    return num;
  }
  const enumMap = NUMERIC_ENUM_FIELDS[camelKey];
  if (enumMap && typeof value === "string") {
    const num = enumMap[value];
    if (num === undefined) {
      throw new Error(`unknown ${camelKey} enum variant: ${value}`);
    }
    return num;
  }
  if (Array.isArray(value)) {
    // Byte fields are identified by name (`BYTE_FIELDS`), never by shape —
    // a shape guess would silently byte-convert the first future numeric-list
    // field. Arrays of objects (e.g. legs) recurse; everything else passes.
    if (BYTE_FIELDS.has(camelKey)) {
      if (
        !value.every(
          (x) =>
            typeof x === "number" && Number.isInteger(x) && x >= 0 && x <= 255,
        )
      ) {
        throw new Error(
          `byte field ${camelKey}: expected an array of u8, got ${JSON.stringify(value)}`,
        );
      }
      return Uint8Array.from(value as number[]);
    }
    return value.map((v) =>
      v && typeof v === "object"
        ? fromWasmObject(v as Record<string, unknown>)
        : v,
    );
  }
  if (typeof value === "object") {
    return fromWasmObject(value as Record<string, unknown>);
  }
  return value; // bigint / number / boolean / plain string
}

function fromWasmObject(
  data: Record<string, unknown>,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(data)) {
    const camel = snakeToCamel(k);
    out[camel] = fromWasmValue(camel, v);
  }
  return out;
}

/**
 * Translate `decode_payload`'s output back into a TS `Action`.
 */
export function fromWasmFields(
  actionType: ActionTypeValue,
  fields: unknown,
): DecodedAction {
  const type = ACTION_TYPE_NAMES[actionType];
  if (!type) throw new Error(`unknown action_type: ${actionType}`);
  const registerKey = registerKeyFromWasm(actionType, fields);
  if (registerKey) return registerKey;
  const data = fromWasmObject(fields as Record<string, unknown>);
  return (fromListFields(actionType, data) ?? {
    type,
    data,
  }) as unknown as DecodedAction;
}

/** A decoded `PlaceOrders` entry: a limit entry has no `kind`, a market
 *  entry drops its unset `worstPrice` and `reduceOnly` so a single market
 *  order reads back as it was written. */
function orderEntryFromWasm(entry: Record<string, unknown>): OrderEntry {
  const { kind, ...shared } = entry;
  const variant = kind as Record<string, Record<string, unknown>>;
  if (variant.Limit) return { ...shared, ...variant.Limit } as LimitOrderEntry;
  if (!variant.Market) {
    throw new Error(
      `unknown order kind: ${JSON.stringify(Object.keys(variant))}`,
    );
  }
  const market: Record<string, unknown> = { ...shared, kind: "market" };
  if (market.reduceOnly === false) delete market.reduceOnly;
  if (variant.Market.worstPrice != null) {
    market.worstPrice = variant.Market.worstPrice;
  }
  return market as unknown as MarketOrderEntry;
}

/** A list of one reads back as the single action that encodes to the same
 *  bytes (`PlaceOrder`, `MarketOrder`, `CancelOrder`, `CancelClientOrder`),
 *  so a single order round-trips unchanged; two or more read as the list
 *  action. Null for every other byte. */
function fromListFields(
  actionType: ActionTypeValue,
  data: Record<string, unknown>,
): { type: DecodedAction["type"]; data: unknown } | null {
  const { owner } = data;
  switch (actionType) {
    case ActionType.PlaceOrders: {
      const orders = (data.orders as Record<string, unknown>[]).map(
        orderEntryFromWasm,
      );
      if (orders.length !== 1) {
        return { type: "PlaceOrders", data: { owner, orders } };
      }
      const [order] = orders;
      if (order.kind === "market") {
        const { kind: _market, ...single } = order;
        return { type: "MarketOrder", data: { ...single, owner } };
      }
      return { type: "PlaceOrder", data: { ...order, owner } };
    }
    case ActionType.CancelOrders: {
      const orderIds = data.orderIds as bigint[];
      return orderIds.length === 1
        ? { type: "CancelOrder", data: { orderId: orderIds[0], owner } }
        : { type: "CancelOrders", data };
    }
    case ActionType.CancelClientOrders: {
      const clientOrderIds = data.clientOrderIds as bigint[];
      return clientOrderIds.length === 1
        ? {
            type: "CancelClientOrder",
            data: { owner, clientOrderId: clientOrderIds[0] },
          }
        : { type: "CancelClientOrders", data };
    }
    default:
      return null;
  }
}

// ---------------------------------------------------------------------------
// Read direction: WASM `decode_read` / `decode_markets_snapshot` output → TS
// read models. The Rust core has already checked every type and width; this
// only renames fields and reshapes enums.
// ---------------------------------------------------------------------------

type WasmRecord = Record<string, unknown>;

const bytesOf = (v: unknown): Uint8Array =>
  v instanceof Uint8Array ? v : Uint8Array.from(v as number[]);

function marketKindFromWasm(v: unknown): MarketKind {
  if (v === "Perp") return v;
  const [name, payload] = Object.entries(v as WasmRecord)[0] as [
    "ConditionalPerp" | "PredictionBinary",
    { event_id: number; branch: "Yes" | "No" },
  ];
  return { [name]: [payload.event_id, payload.branch] } as MarketKind;
}

/** A stored `MarketConfig`. */
export function marketConfigFromWasm(v: unknown): MarketConfig {
  const m = v as WasmRecord;
  return {
    market: m.market as number,
    imBps: m.im_bps as number,
    mmBps: m.mm_bps as number,
    takerFeeBps: m.taker_fee_bps as number,
    makerFeeBps: m.maker_fee_bps as number,
    fundingIntervalMs: m.funding_interval_ms as bigint,
    maxFundingRateBps: m.max_funding_rate_bps as number,
    kind: marketKindFromWasm(m.kind),
    maxPositionSize: m.max_position_size as bigint,
    defaultTtlMs: m.default_ttl_ms as bigint,
    netDeltaMargin: m.net_delta_margin as boolean,
    poolId: m.pool_id as number,
    markPriceMaxOracleAgeMs: m.mark_price_max_oracle_age_ms as bigint,
    feeTiers: (m.fee_tiers as WasmRecord[]).map((t) => ({
      min30dVolumeMicroUsdc: t.min_30d_volume_micro_usdc as bigint,
      makerFeeTenthBps: t.maker_fee_tenth_bps as number,
      takerFeeTenthBps: t.taker_fee_tenth_bps as number,
    })),
    tickSize: m.tick_size as bigint,
    lotSize: m.lot_size as bigint,
    primaryOracleSigner:
      m.primary_oracle_signer == null
        ? undefined
        : bytesOf(m.primary_oracle_signer),
    oracleStalenessMs: m.oracle_staleness_ms as bigint,
    markSourceMode: m.mark_source_mode as MarketConfig["markSourceMode"],
    maxMarkSpreadBps: m.max_mark_spread_bps as number,
    cexCompositeStalenessMs: m.cex_composite_staleness_ms as bigint,
    szDecimals: m.sz_decimals as number,
    ticker: m.ticker as string,
    maxOpenInterest: m.max_open_interest as bigint,
  };
}

function eventStatusFromWasm(v: unknown): EventStatus {
  if (v === "Trading" || v === "PreResolution") return { kind: v };
  const outcome = (v as { Resolved: keyof typeof Outcome }).Resolved;
  return { kind: "Resolved", outcome: Outcome[outcome] };
}

/** A stored `EventInfo`: one binary book plus its attached conditionals. */
export function eventInfoFromWasm(v: unknown): EventInfo {
  const e = v as WasmRecord;
  const info: EventInfo = {
    eventId: e.event_id as number,
    ebyMarket: e.eby_market as number,
    question: e.question as string,
    settlementMs: e.settlement_ms as bigint,
    resolutionWindowMs: e.resolution_window_ms as bigint,
    status: eventStatusFromWasm(e.status),
    createdMs: e.created_ms as bigint,
    resolvedMs: e.resolved_ms as bigint,
    attachedConditionals: (e.attached_conditionals as WasmRecord[]).map(
      (a) => ({
        underlyingMarket: a.underlying_market as number,
        cpyMarket: a.cpy_market as number,
        cpnMarket: a.cpn_market as number,
      }),
    ),
  };
  const oracleSource = eventOracleSourceFromWasm(e.oracle_source);
  if (oracleSource) info.oracleSource = oracleSource;
  return info;
}

function positionFromWasm(p: WasmRecord): PositionInfo {
  return {
    owner: bytesOf(p.owner),
    market: p.market as number,
    side: p.side as PositionInfo["side"],
    entryPrice: p.entry_price as bigint,
    size: p.size as bigint,
    lastFundingIndex: p.last_funding_index as bigint,
    upnlNow: p.upnl_now as bigint,
    mmNow: p.mm_now as bigint,
    imNow: p.im_now as bigint,
    pnlIfFires: p.pnl_if_fires as bigint,
    pnlIfDies: p.pnl_if_dies as bigint,
    fundingSince: p.funding_since as bigint,
    adlScore: p.adl_score as bigint,
    positionEpoch: p.position_epoch as bigint | undefined,
  };
}

/** The `/v1/account/{owner}` margin view. */
export function accountInfoFromWasm(v: unknown): AccountInfo {
  const a = v as WasmRecord;
  return {
    balance: a.balance as bigint,
    positions: (a.positions as WasmRecord[]).map(positionFromWasm),
    equity: a.equity as bigint,
    totalMm: a.total_mm as bigint,
    totalIm: a.total_im as bigint,
    marginRatioBps: a.margin_ratio_bps as bigint,
    bindingScenario: (a.binding_scenario as WasmRecord[]).map((s) => ({
      eventId: s.event_id as number,
      branch: s.branch as "Yes" | "No",
    })),
    feesAccrued: a.fees_accrued as bigint,
    volume30dMicroUsdc: a.volume_30d_micro_usdc as bigint,
  };
}

/** Field naming only; shared Rust owns v2 account decoding. */
export function accountViewFromWasm(value: unknown): AccountView {
  const a = value as WasmRecord;
  return {
    balance: a.balance as bigint,
    equity: a.equity as bigint,
    totalMm: a.total_mm as bigint,
    totalIm: a.total_im as bigint,
    marginRatioBps: (a.margin_ratio_bps ?? null) as bigint | null,
    bindingScenario: (a.binding_scenario as WasmRecord[]).map((s) => ({
      eventId: s.event_id as number,
      branch: s.branch as AccountView["bindingScenario"][number]["branch"],
    })),
    feesAccrued: a.fees_accrued as bigint,
    volume30dMicroUsdc: a.volume_30d_micro_usdc as bigint,
    cashoutEquity: a.cashout_equity as bigint,
    positions: (a.positions as WasmRecord[]).map((p): PositionSummary => ({
      market: p.market as number,
      side: p.side as PositionSummary["side"],
      entryPrice: p.entry_price as bigint,
      size: p.size as bigint,
      positionEpoch: (p.position_epoch ?? null) as bigint | null,
      upnlNow: (p.upnl_now ?? null) as bigint | null,
      mmNow: p.mm_now as bigint,
      imNow: p.im_now as bigint,
      pnlIfFires: p.pnl_if_fires as bigint,
      pnlIfDies: p.pnl_if_dies as bigint,
      fundingSince: p.funding_since as bigint,
      adlScore: p.adl_score as bigint,
      valuationPrice: (p.valuation_price ?? null) as bigint | null,
      bookRestricted: (p.book_restricted ?? null) as boolean | null,
      stale: (p.stale ?? null) as PositionSummary["stale"],
    })),
    unpriced: (a.unpriced as WasmRecord[]).map((u): UnpricedPosition => ({
      market: u.market as number,
      side: u.side as UnpricedPosition["side"],
      entryPrice: u.entry_price as bigint,
      size: u.size as bigint,
      reason: u.reason as UnpricedPosition["reason"],
    })),
    totalsComplete: a.totals_complete as boolean,
  };
}

/** The version 2 financial read (`ReadKind.FinancialStateV2`). Rust owns
 * decoding and validation; this only renames. Each account's `feeOverrideSeq`
 * is `{ reported: false }` when the node did not report it. */
export function financialStateViewFromWasm(value: unknown): FinancialStateView {
  const { state, fee_override_seq_reported: reported } = value as {
    state: WasmRecord;
    fee_override_seq_reported: boolean;
  };
  return {
    format: state.format as number,
    finalizedHeight: state.finalized_height as bigint,
    finalizedTimeMs: state.finalized_time_ms as bigint,
    accounts: (state.accounts as WasmRecord[]).map((a): AccountLedger => {
      const feeOverride = a.fee_override as WasmRecord | undefined;
      const rollingVolume = a.rolling_volume as WasmRecord | undefined;
      return {
        owner: bytesToHex(bytesOf(a.owner)),
        balance: viewOptional(a.balance),
        feesAccrued: viewOptional(a.fees_accrued),
        feeOverride: feeOverride
          ? {
              takerFeeBps: viewOptional(feeOverride.taker_fee_bps),
              makerFeeBps: viewOptional(feeOverride.maker_fee_bps),
            }
          : null,
        rollingVolume: rollingVolume
          ? {
              lastUpdateMs: rollingVolume.last_update_ms as bigint,
              volumeMicroUsdc: rollingVolume.volume_micro_usdc as bigint,
            }
          : null,
        positions: (a.positions as WasmRecord[]).map((p) => ({
          market: p.market as number,
          side: p.side as LedgerPosition["side"],
          size: p.size as bigint,
          entryPrice: p.entry_price as bigint,
          entryCost: p.entry_cost as bigint,
          pendingFunding: p.pending_funding as bigint,
        })),
        feeOverrideSeq: reported
          ? { reported: true, seq: viewOptional<bigint>(a.fee_override_seq) }
          : { reported: false },
      };
    }),
    markets: (state.markets as WasmRecord[]).map((m): MarketLedger => ({
      market: m.market as number,
      poolId: m.pool_id as number,
      szDecimals: m.sz_decimals as number,
      makerFeeBps: m.maker_fee_bps as number,
      takerFeeBps: m.taker_fee_bps as number,
      feeTiers: (m.fee_tiers as WasmRecord[]).map((t) => ({
        min30dVolumeMicroUsdc: t.min_30d_volume_micro_usdc as bigint,
        makerFeeTenthBps: t.maker_fee_tenth_bps as number,
        takerFeeTenthBps: t.taker_fee_tenth_bps as number,
      })),
      fundingIntervalMs: viewOptional(m.funding_interval_ms),
      maxFundingRateBps: m.max_funding_rate_bps as number,
      cumulativeFunding: viewOptional(m.cumulative_funding),
      fundingRateBps: viewOptional(m.funding_rate_bps),
      lastFundingTimeMs: viewOptional(m.last_funding_time_ms),
      markPriceEwma: viewOptional(m.mark_price_ewma),
      fundingRate: viewOptional(m.funding_rate),
    })),
    feePoolBalance: viewOptional(state.fee_pool_balance),
    insurancePools: (state.insurance_pools as WasmRecord[]).map((p) => ({
      poolId: p.pool_id as number,
      balance: viewOptional(p.balance),
    })),
  };
}

/** The `/v2/account/{owner}/agents` grant list. */
export function authorizedAgentsFromWasm(v: unknown): AuthorizedAgentsView {
  const a = v as WasmRecord;
  return {
    owner: bytesToHex(bytesOf(a.owner)),
    finalizedHeight: a.finalized_height as bigint,
    agents: (a.agents as unknown[]).map((agent) => bytesToHex(bytesOf(agent))),
    complete: a.complete as boolean,
  };
}

/** Canonical resting orders; Rust owns validation and legacy defaults. */
export function openOrdersFromWasm(value: unknown): OpenOrder[] {
  return (value as WasmRecord[]).map((o) => ({
    id: o.id as bigint,
    market: o.market as number,
    owner: bytesOf(o.owner),
    side: o.side as OpenOrder["side"],
    price: o.price as bigint,
    quantity: o.quantity as bigint,
    clientOrderId: (o.client_order_id ?? null) as bigint | null,
    originalQuantity: o.original_quantity as bigint,
    filledQuantity: o.filled_quantity as bigint,
    createdAtMs: o.created_at_ms as bigint,
    queuePriority: o.queue_priority as bigint,
    timeInForce: o.time_in_force as OpenOrder["timeInForce"],
    postOnly: o.post_only as boolean,
    reduceOnly: o.reduce_only as boolean,
  }));
}

/** One stored `AdminAction`, with the same client-side checks as encoding. */
export function adminActionFromWasm(v: unknown): DecodedAdminAction {
  const action = governanceActionFromWasm(v) as DecodedAdminAction;
  validateGovernanceAction(action);
  return action;
}

/** The atomic `/v1/markets-snapshot` inventory. */
export function marketsSnapshotFromWasm(v: unknown): MarketsSnapshot {
  const s = v as WasmRecord;
  const snapshot: MarketsSnapshot = {
    chainId: bytesOf(s.chain_id),
    height: s.height as bigint,
    markets: (s.markets as unknown[]).map(marketConfigFromWasm),
    events: (s.events as unknown[]).map(eventInfoFromWasm),
  };
  if (s.open_interest !== undefined) {
    snapshot.openInterest = (s.open_interest as WasmRecord[]).map((r) => ({
      market: r.market as number,
      long: r.long as bigint,
      short: r.short as bigint,
    }));
  }
  return snapshot;
}

// ---------------------------------------------------------------------------
// Bridge custody reads (`/v2/bridge/*`): the Rust core has decoded the
// `query_v2` views; these only rename fields and lift `Option`s.
// ---------------------------------------------------------------------------

/** The `/v2/bridge/status` view. */
export function bridgeStatusFromWasm(v: unknown): BridgeStatus {
  if (v === "Active" || v === "Paused" || v === "WithdrawalBacklog") return v;
  throw new Error(`unknown bridge status: ${String(v)}`);
}

/** The `/v2/bridge/payout-config` view; `null` while the quorum has not set
 *  one. */
export function bridgePayoutConfigFromWasm(
  v: unknown,
): BridgePayoutConfig | null {
  if (v == null) return null;
  const c = v as WasmRecord;
  return {
    payoutMultisig: bytesOf(c.payout_multisig),
    opsWallet: bytesOf(c.ops_wallet),
  };
}

export function withdrawalProgressFromWasm(
  v: unknown,
): WithdrawalProgress | null {
  if (v == null) return null;
  const progress = v as WasmRecord;
  return {
    withdrawalId: progress.withdrawal_id as bigint,
    owner: hexAddress(bytesToHex(bytesOf(progress.owner))),
    requestHeight: progress.request_height as bigint,
    netAmount: progress.net_amount as bigint,
    status: progress.status as WithdrawalProgress["status"],
    milestone: progress.milestone as WithdrawalProgress["milestone"],
    requestDeadline: (progress.request_deadline as bigint | undefined) ?? null,
  };
}

/** The `/v2/validators` set; `null` on a chain with no recorded set. */
export function validatorsFromWasm(v: unknown): Validator[] | null {
  if (v == null) return null;
  return (v as WasmRecord[]).map((r) => {
    const scheme = r.scheme as number;
    if (!(scheme in KeyScheme)) {
      throw new Error(`validators: unknown key scheme ${scheme}`);
    }
    return {
      address: bytesOf(r.address),
      scheme: scheme as KeyScheme,
      key: bytesOf(r.key),
      power: BigInt(r.power as number | bigint),
    };
  });
}

/** The `/v2/bridge/registry[/{epoch}]` roster. */
export function bridgeRegistryFromWasm(v: unknown): OperatorRegistry {
  const s = v as WasmRecord;
  return {
    deploymentId: bytesOf(s.deployment_id),
    epoch: s.epoch as bigint,
    threshold: s.threshold as number,
    members: (s.members as WasmRecord[]).map((m) => ({ key: bytesOf(m.key) })),
  };
}

/** The view spells the verdict in snake_case; map it onto the TS union,
 *  loudly. */
function payoutVerdictFromWasm(v: unknown): PayoutVerdict {
  switch (v) {
    case "paid":
      return "Paid";
    case "dead":
      return "Dead";
    case "unknown":
      return "Unknown";
    default:
      throw new Error(`unknown payout verdict: ${JSON.stringify(v)}`);
  }
}

function payoutVoteFromWasm(v: WasmRecord): WithdrawalPayoutVote {
  return {
    voter: bytesOf(v.voter),
    registryEpoch: v.registry_epoch as bigint,
    verdict: payoutVerdictFromWasm(v.verdict),
    vault: bytesOf(v.vault),
    squadsTransactionIndex: v.squads_transaction_index as number,
    signedAtMs: v.signed_at_ms as bigint,
    signature: bytesOf(v.signature),
  };
}

/** The v2 views spell the withdrawal status in snake_case (`"pending"`),
 *  unlike the v1 record's title-case serde default; map it onto the shared
 *  TS union, loudly. */
function withdrawalStatusFromWasm(v: unknown): WithdrawalRecord["status"] {
  switch (v) {
    case "pending":
      return "Pending";
    case "completed":
      return "Completed";
    case "failed":
      return "Failed";
    case "unknown":
      return "Unknown";
    default:
      throw new Error(`unknown withdrawal status: ${JSON.stringify(v)}`);
  }
}

function withdrawalFromWasm(w: WasmRecord): WithdrawalRecord {
  return {
    id: w.withdrawal_id as bigint,
    owner: bytesOf(w.owner),
    amount: w.amount as bigint,
    solanaDestination: bytesOf(w.solana_destination),
    status: withdrawalStatusFromWasm(w.status),
    requestHeight: w.request_height as bigint,
    quarantined: w.quarantined as boolean,
  };
}

function payoutReportFromWasm(r: WasmRecord): WithdrawalPayoutReport {
  return {
    recorder: bytesOf(r.recorder),
    vault: bytesOf(r.vault),
    squadsTransactionIndex: r.squads_transaction_index as number,
    registryEpoch: r.registry_epoch as bigint,
    recordedAtMs: r.recorded_at_ms as bigint,
  };
}

function pendingWithdrawalFromWasm(w: WasmRecord): PendingWithdrawal {
  const row: PendingWithdrawal = {
    withdrawal: withdrawalFromWasm(w.withdrawal as WasmRecord),
    votes: (w.votes as WasmRecord[]).map(payoutVoteFromWasm),
    clearedPayouts: ((w.cleared_payouts as WasmRecord[] | undefined) ?? []).map(
      (c) => ({
        vault: bytesOf(c.vault),
        squadsTransactionIndex: c.squads_transaction_index as number,
      }),
    ),
  };
  if (w.payout != null) {
    row.payout = payoutReportFromWasm(w.payout as WasmRecord);
  }
  return row;
}

/** One `/v2/bridge/pending-withdrawals` page; `next_cursor` is the last
 *  scanned withdrawal id (absent once exhausted). */
export function pendingWithdrawalsFromWasm(v: unknown): PendingWithdrawalPage {
  const p = v as WasmRecord;
  return {
    rows: (p.rows as WasmRecord[]).map(pendingWithdrawalFromWasm),
    nextCursor: (p.next_cursor as bigint | undefined) ?? null,
  };
}

function locatorFromWasm(v: unknown): DepositLocator {
  const l = v as WasmRecord;
  return {
    topIndex: l.top_index as number,
    innerIndex: (l.inner_index as number | undefined) ?? null,
  };
}

/** The route's pending-deposits cursor, encoded by the core. */
export function depositCursorHex(
  solanaTxSig: Uint8Array,
  locator: DepositLocator,
): string {
  // Validate before wasm-bindgen converts the numbers to u16.
  const u16 = (v: number) => Number.isInteger(v) && v >= 0 && v <= 0xffff;
  if (
    !u16(locator.topIndex) ||
    (locator.innerIndex != null && !u16(locator.innerIndex))
  ) {
    throw new Error("deposit cursor: locator indexes must be u16");
  }
  return bytesToHex(
    getWasm().deposit_cursor_bytes(
      solanaTxSig,
      locator.topIndex,
      locator.innerIndex ?? undefined,
    ),
  );
}

function pendingDepositFromWasm(d: WasmRecord): PendingDeposit {
  return {
    solanaTxSig: bytesOf(d.solana_tx_sig),
    locator: d.locator == null ? null : locatorFromWasm(d.locator),
    votes: (d.votes as WasmRecord[]).map((raw) => ({
      voter: bytesOf(raw.voter),
      registryEpoch: raw.registry_epoch as bigint,
      owner: bytesOf(raw.owner),
      amountMicroUsdc: raw.amount_micro_usdc as bigint,
      signedAtMs: raw.signed_at_ms as bigint,
      signature: bytesOf(raw.signature),
    })),
  };
}

/** One `/v2/bridge/pending-deposits` page. The view's `next_cursor` is the
 *  last scanned transfer identity; it is returned in the route's cursor
 *  form, so a caller passes it back verbatim. */
export function pendingDepositsFromWasm(v: unknown): PendingDepositPage {
  const p = v as WasmRecord;
  const next = p.next_cursor as WasmRecord | undefined;
  return {
    rows: (p.rows as WasmRecord[]).map(pendingDepositFromWasm),
    nextCursor:
      next == null
        ? null
        : depositCursorHex(
            bytesOf(next.solana_tx_sig),
            locatorFromWasm(next.locator),
          ),
  };
}
function agreedDepositFromWasm(d: WasmRecord): AgreedDeposit {
  return {
    owner: bytesOf(d.owner),
    amountMicroUsdc: d.amount_micro_usdc as bigint,
    solanaTxSig: bytesOf(d.solana_tx_sig),
    locator: d.locator == null ? null : locatorFromWasm(d.locator),
    registryEpoch: d.registry_epoch as bigint,
    agreedHeight: d.agreed_height as bigint,
    agreedAtMs: d.agreed_at_ms as bigint,
  };
}

/** One `/v2/bridge/agreed-deposits` page; `next_cursor` is the last scanned
 *  queue sequence. */
export function agreedDepositsFromWasm(v: unknown): QueuedDepositPage {
  const p = v as WasmRecord;
  return {
    rows: (p.rows as WasmRecord[]).map((r) => ({
      sequence: r.sequence as bigint,
      deposit: agreedDepositFromWasm(r.deposit as WasmRecord),
    })),
    nextCursor: (p.next_cursor as bigint | undefined) ?? null,
  };
}

const PARK_CAUSES: ReadonlyMap<unknown, ParkCause> = new Map([
  ["over_per_receipt_max", "OverPerReceiptMax"],
  ["over_window_cap", "OverWindowCap"],
  ["balance_overflow", "BalanceOverflow"],
  ["unknown", "Unknown"],
]);

/** One `/v2/bridge/parked-deposits` page; `next_cursor` is the raw store key
 *  of the last scanned row, returned as the route's hex cursor. */
export function parkedDepositsFromWasm(v: unknown): ParkedDepositPage {
  const p = v as WasmRecord;
  return {
    rows: (p.rows as WasmRecord[]).map((r) => {
      const cause = PARK_CAUSES.get(r.cause);
      if (cause === undefined) {
        throw new Error(`unknown park cause: ${JSON.stringify(r.cause)}`);
      }
      return {
        deposit: agreedDepositFromWasm(r.deposit as WasmRecord),
        cause,
        parkedHeight: r.parked_height as bigint,
      };
    }),
    nextCursor:
      p.next_cursor == null ? null : bytesToHex(bytesOf(p.next_cursor)),
  };
}

/** The engine's names, keyed by the version 2 view's spelling of them. */
const VIEW_MARKET_STATUSES: ReadonlyMap<unknown, MarketStatus> = new Map([
  ["trading", "Trading"],
  ["reduce_only", "ReduceOnly"],
  ["halted", "Halted"],
  ["delisted", "Delisted"],
]);
const VIEW_BRANCHES: ReadonlyMap<unknown, "Yes" | "No"> = new Map([
  ["yes", "Yes"],
  ["no", "No"],
]);
const VIEW_MARK_SOURCES: ReadonlyMap<unknown, MarkSourceMode> = new Map([
  ["oracle_only", "OracleOnly"],
  ["median", "Median"],
]);
const VIEW_EVENT_STATUSES: ReadonlyMap<
  unknown,
  "Trading" | "PreResolution" | "Resolved"
> = new Map([
  ["trading", "Trading"],
  ["pre_resolution", "PreResolution"],
  ["resolved", "Resolved"],
]);
const VIEW_OUTCOMES: ReadonlyMap<unknown, "Yes" | "No" | "Void"> = new Map([
  ["yes", "Yes"],
  ["no", "No"],
  ["void", "Void"],
]);
const VIEW_COMPARISONS: ReadonlyMap<unknown, PriceComparison> = new Map([
  ["greater_than", "GreaterThan"],
  ["less_than", "LessThan"],
  ["greater_than_or_equal", "GreaterThanOrEqual"],
  ["less_than_or_equal", "LessThanOrEqual"],
]);

/** `value` under the engine's name; `"Unknown"` for a name the core decoded
 *  as the view's `Unknown`. */
function viewName<T extends string>(
  names: ReadonlyMap<unknown, T>,
  value: unknown,
): T | "Unknown" {
  return names.get(value) ?? "Unknown";
}

/** An optional view field: the core leaves an absent one undefined. */
function viewOptional<T>(value: unknown): T | null {
  return value == null ? null : (value as T);
}

function marketViewFromWasm(v: unknown): MarketView {
  const m = v as WasmRecord;
  const kind = m.kind as WasmRecord;
  const mark = m.mark as WasmRecord | undefined;
  return {
    market: m.market as number,
    ticker: viewOptional(m.ticker),
    kind:
      kind.type === "perpetual"
        ? { type: "Perpetual" }
        : kind.type === "conditional" || kind.type === "prediction_binary"
          ? {
              type:
                kind.type === "conditional"
                  ? "Conditional"
                  : "PredictionBinary",
              eventId: kind.event_id as number,
              branch: viewName(VIEW_BRANCHES, kind.branch),
            }
          : { type: "Unknown" },
    szDecimals: m.sz_decimals as number,
    tickSize: viewOptional(m.tick_size),
    lotSize: viewOptional(m.lot_size),
    imBps: m.im_bps as number,
    mmBps: m.mm_bps as number,
    takerFeeBps: m.taker_fee_bps as number,
    makerFeeBps: m.maker_fee_bps as number,
    feeTiers: (m.fee_tiers as WasmRecord[]).map((t) => ({
      min30dVolumeMicroUsdc: t.min_30d_volume_micro_usdc as bigint,
      makerFeeTenthBps: t.maker_fee_tenth_bps as number,
      takerFeeTenthBps: t.taker_fee_tenth_bps as number,
    })),
    fundingIntervalMs: viewOptional(m.funding_interval_ms),
    maxFundingRateBps: m.max_funding_rate_bps as number,
    maxPositionSize: viewOptional(m.max_position_size),
    maxOpenInterest: viewOptional(m.max_open_interest),
    defaultTtlMs: viewOptional(m.default_ttl_ms),
    mark:
      mark == null
        ? null
        : {
            source: viewName(VIEW_MARK_SOURCES, mark.source),
            maxOracleAgeMs: viewOptional(mark.max_oracle_age_ms),
            maxSpreadBps: mark.max_spread_bps as number,
            cexCompositeMaxAgeMs: mark.cex_composite_max_age_ms as bigint,
          },
    status: viewName(VIEW_MARKET_STATUSES, m.status),
    fundingDeadBandBps: viewOptional(m.funding_dead_band_bps),
    fundingInterestRate: viewOptional(m.funding_interest_rate),
    settingsSequence: m.settings_sequence as bigint,
  };
}

function eventViewFromWasm(v: unknown): EventView {
  const e = v as WasmRecord;
  const source = e.resolution_source as WasmRecord;
  return {
    eventId: e.event_id as number,
    binaryMarket: e.binary_market as number,
    question: e.question as string,
    settlementMs: e.settlement_ms as bigint,
    resolutionWindowMs: e.resolution_window_ms as bigint,
    status: viewName(VIEW_EVENT_STATUSES, e.status),
    outcome: e.outcome == null ? null : viewName(VIEW_OUTCOMES, e.outcome),
    createdMs: e.created_ms as bigint,
    resolvedMs: viewOptional(e.resolved_ms),
    resolutionSource:
      source.type === "market_oracle"
        ? {
            type: "MarketOracle",
            market: source.market as number,
            strikePrice: source.strike_price as bigint,
            comparison: viewName(VIEW_COMPARISONS, source.comparison),
          }
        : source.type === "quorum_attested"
          ? { type: "QuorumAttested" }
          : { type: "Unknown" },
    attachedConditionals: (e.attached_conditionals as WasmRecord[]).map(
      (a) => ({
        underlyingMarket: a.underlying_market as number,
        yesMarket: a.yes_market as number,
        noMarket: a.no_market as number,
      }),
    ),
  };
}

/** The `/v2/markets-snapshot` view under the SDK's names. */
export function marketsSnapshotViewFromWasm(v: unknown): MarketsSnapshotView {
  const s = v as WasmRecord;
  return {
    chainId: bytesOf(s.chain_id),
    height: s.height as bigint,
    markets: (s.markets as unknown[]).map(marketViewFromWasm),
    events: (s.events as unknown[]).map(eventViewFromWasm),
    openInterest: (s.open_interest as WasmRecord[]).map((r) => ({
      market: r.market as number,
      long: r.long as bigint,
      short: r.short as bigint,
    })),
  };
}
