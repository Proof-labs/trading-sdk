import { boundedGatewayJson } from "./bounded-read.js";
import { canonicalBase64 } from "./read-values.js";
import { Decoder } from "@msgpack/msgpack";
import {
  decodeAccountState,
  type RawAccountPosition,
} from "./account-state.js";
import {
  defaultExchangeHttpTransport,
  type ExchangeHttpTransport,
} from "./http-transport.js";

/** Bounded selection for one finalized-store read; not historical or risk authorization. */
export interface FinancialStateSelection {
  markets: number[];
  owners: string[];
}
export interface FinancialAccountState {
  owner: string;
  balance: bigint | null;
  /** Lifetime fee/rebate counter, NOT a cash balance to add to conservation sums. */
  feesAccrued: bigint | null;
  feeOverride: { takerBps: number; makerBps: number } | null;
  rollingVolume: { lastUpdateMs: bigint; volume: bigint } | null;
  positions: RawAccountPosition[];
}
export interface FinancialMarketState {
  market: number;
  pool: number;
  szDecimals: number;
  makerFeeBps: number;
  takerFeeBps: number;
  feeTiers: {
    min30dVolumeMicroUsdc: bigint;
    makerFeeTenthBps: number;
    takerFeeTenthBps: number;
  }[];
  fundingIntervalMs: bigint;
  maxFundingRateBps: number;
  cumulativeFunding: bigint | null;
  fundingRateBps: bigint | null;
  lastFundingTimeMs: bigint | null;
  markEwma: bigint | null;
}
/** Raw stored amounts, including absence. No equity, solvency or withdrawal verdict. */
interface FinancialLedger {
  finalizedHeight: bigint;
  finalizedTimeMs: bigint;
  accounts: FinancialAccountState[];
  markets: FinancialMarketState[];
  feePool: bigint | null;
  insurancePools: { pool: number; balance: bigint | null }[];
}
/** Historical format 1 includes the retired PLP record; format 3 does not.
 * Never infer an absent format-3 record to mean a stored zero/null PLP state. */
export type FinancialState = FinancialLedger &
  (
    | {
        format: 1;
        plp: {
          owner: string;
          /** Stored bootstrap baseline, NOT additional cash to add to the PLP account balance. */
          bootstrapBalance: bigint;
          minBalanceFloor: bigint;
          enabled: boolean;
        } | null;
      }
    | { format: 3; plp?: never }
  );

/** One position of a version 2 financial read, with the funding it owes or is owed. */
export interface LedgerPosition {
  market: number;
  side: "buy" | "sell" | "unknown";
  size: bigint;
  /** Average entry price, rounded down. */
  entryPrice: bigint;
  /** Total entry cost in micro-USDC, rounded up. */
  entryCost: bigint;
  /** Funding accrued since the position last settled, to the owner; negative is owed. */
  pendingFunding: bigint;
}
/** One account of a version 2 financial read (proof-wire `query_v2::AccountLedger`). */
export interface AccountLedger {
  owner: string;
  balance: bigint | null;
  /** Lifetime fee/rebate counter, NOT a cash balance to add to conservation sums. */
  feesAccrued: bigint | null;
  /** A null side means the market's fee applies on that side. */
  feeOverride: {
    takerFeeBps: number | null;
    makerFeeBps: number | null;
  } | null;
  rollingVolume: { lastUpdateMs: bigint; volumeMicroUsdc: bigint } | null;
  positions: LedgerPosition[];
  /** The stored fee-override seq, or that the node did not report it. */
  feeOverrideSeq: FeeOverrideSeqRead;
}
/**
 * An account's fee-override seq as a version 2 financial read reports it.
 * Check `reported` before reading `seq`: a node that predates the field
 * reports nothing, and the chain may then hold a seq the read does not show.
 * With `reported: true`, `seq` is the highest seq a quorum
 * `SetAccountFeeOverride` has accepted (a new proposal must name a higher
 * one), or `null` when none was ever accepted.
 */
export type FeeOverrideSeqRead =
  { reported: false } | { reported: true; seq: bigint | null };
/** One market of a version 2 financial read (proof-wire `query_v2::MarketLedger`). */
export interface MarketLedger {
  market: number;
  poolId: number;
  szDecimals: number;
  makerFeeBps: number;
  takerFeeBps: number;
  feeTiers: {
    min30dVolumeMicroUsdc: bigint;
    makerFeeTenthBps: number;
    takerFeeTenthBps: number;
  }[];
  fundingIntervalMs: bigint | null;
  maxFundingRateBps: number;
  cumulativeFunding: bigint | null;
  fundingRateBps: bigint | null;
  lastFundingTimeMs: bigint | null;
  markPriceEwma: bigint | null;
  /** Exact rate of the last funding interval, in units of 1e-8. */
  fundingRate: bigint | null;
}
/**
 * `GET /v2/financial/state` (proof-wire `query_v2::FinancialState`): the
 * selected finalized ledgers, keyed by field name. Raw stored amounts, no
 * equity, solvency or withdrawal verdict, and no finalized-state witness.
 */
export interface FinancialStateView {
  format: number;
  finalizedHeight: bigint;
  finalizedTimeMs: bigint;
  accounts: AccountLedger[];
  markets: MarketLedger[];
  feePoolBalance: bigint | null;
  insurancePools: { poolId: number; balance: bigint | null }[];
}

/** Bind a decoded version 2 read to the selection it answers. */
export function bindFinancialStateView(
  view: FinancialStateView,
  selection: FinancialStateSelection,
): FinancialStateView {
  const expected = canonicalFinancialSelection(selection);
  equal(
    view.accounts.map((a) => a.owner),
    expected.owners,
    "account coverage/order",
  );
  equal(
    view.markets.map((m) => m.market),
    expected.markets,
    "market coverage/order",
  );
  return view;
}

function invalid(field: string): never {
  throw new Error(`financial state decode: invalid ${field}`);
}
function tuple(raw: unknown, size: number, field: string): unknown[] {
  if (!Array.isArray(raw) || raw.length !== size) return invalid(field);
  return raw;
}
function list(
  raw: unknown,
  min: number,
  max: number,
  field: string,
): unknown[] {
  if (!Array.isArray(raw) || raw.length < min || raw.length > max)
    return invalid(field);
  return raw;
}
function integer(
  raw: unknown,
  field: string,
  bits = 64,
  signed = false,
): bigint {
  if (typeof raw === "number" && Number.isSafeInteger(raw)) raw = BigInt(raw);
  const width = BigInt(bits - (signed ? 1 : 0));
  if (
    typeof raw !== "bigint" ||
    raw < (signed ? -(1n << width) : 0n) ||
    raw >= 1n << width
  )
    return invalid(field);
  return raw;
}
function small(raw: unknown, field: string, bits = 32, signed = false): number {
  return Number(integer(raw, field, bits, signed));
}
function optional<T>(raw: unknown, decode: (value: unknown) => T): T | null {
  return raw === null ? null : decode(raw);
}
function owner(raw: unknown): string {
  const bytes =
    raw instanceof Uint8Array ? Array.from(raw) : list(raw, 20, 20, "owner");
  if (bytes.length !== 20) return invalid("owner");
  return bytes
    .map((b) => small(b, "owner byte", 8).toString(16).padStart(2, "0"))
    .join("");
}
function equal<T>(actual: T[], expected: T[], field: string): void {
  if (
    actual.length !== expected.length ||
    actual.some((value, i) => value !== expected[i])
  )
    invalid(field);
}

/** Copies and canonicalizes values; duplicate selectors remain errors. */
export function canonicalFinancialSelection(
  selection: FinancialStateSelection,
): FinancialStateSelection {
  if (!selection || typeof selection !== "object") return invalid("selection");
  const markets = list(selection.markets, 1, 8, "market selection")
    .map((value) => {
      if (
        typeof value !== "number" ||
        !Number.isInteger(value) ||
        value < 1 ||
        value > 0xffffffff
      )
        return invalid("market selection");
      return value;
    })
    .sort((a, b) => a - b);
  const owners = list(selection.owners, 1, 8, "owner selection")
    .map((value) => {
      if (typeof value !== "string" || !/^[0-9a-fA-F]{40}$/.test(value))
        return invalid("owner selection");
      return value.toLowerCase();
    })
    .sort();
  if (
    new Set(markets).size !== markets.length ||
    new Set(owners).size !== owners.length
  )
    return invalid("duplicate selection");
  return { markets, owners };
}

export function decodeFinancialState(
  raw: unknown,
  selection: FinancialStateSelection,
): FinancialState {
  const expected = canonicalFinancialSelection(selection);
  if (!Array.isArray(raw) || raw.length === 0) return invalid("response");
  const format = integer(raw[0], "format");
  if (format !== 1n && format !== 3n) return invalid("format");
  const r = tuple(raw, format === 1n ? 8 : 7, "response");
  const finalizedHeight = integer(r[1], "height");
  const finalizedTimeMs = integer(r[2], "time");
  if (finalizedHeight > 0n && finalizedTimeMs === 0n)
    return invalid("finalized time");
  const plp =
    format === 3n
      ? null
      : optional(r[7], (value) => {
          const p = tuple(value, 4, "PLP");
          if (typeof p[3] !== "boolean") return invalid("PLP enabled");
          return {
            owner: owner(p[0]),
            bootstrapBalance: integer(p[1], "PLP balance"),
            minBalanceFloor: integer(p[2], "PLP floor"),
            enabled: p[3],
          };
        });
  let positionCount = 0;
  const accounts = list(r[3], 1, 9, "accounts").map(
    (value): FinancialAccountState => {
      const a = tuple(value, 6, "account");
      const address = owner(a[0]);
      const rawPositions = list(a[5], 0, 2048, "positions");
      positionCount += rawPositions.length;
      if (positionCount > 2048) return invalid("total positions");
      return {
        owner: address,
        balance: optional(a[1], (v) => integer(v, "balance")),
        feesAccrued: optional(a[2], (v) =>
          integer(v, "fees accrued", 64, true),
        ),
        feeOverride: optional(a[3], (v) => {
          const f = tuple(v, 2, "fee override");
          return {
            takerBps: small(f[0], "override taker"),
            makerBps: small(f[1], "override maker"),
          };
        }),
        rollingVolume: optional(a[4], (v) => {
          const f = tuple(v, 2, "rolling volume");
          return {
            lastUpdateMs: integer(f[0], "volume time"),
            volume: integer(f[1], "volume"),
          };
        }),
        positions: decodeAccountState(
          [a[0], finalizedHeight, 0, rawPositions],
          address,
        ).positions,
      };
    },
  );
  equal(
    accounts.map((a) => a.owner),
    [...new Set([...expected.owners, ...(plp ? [plp.owner] : [])])].sort(),
    "account coverage/order",
  );
  const markets = list(r[4], 1, 8, "markets").map(
    (value): FinancialMarketState => {
      const m = tuple(value, 12, "market");
      return {
        market: small(m[0], "market"),
        pool: small(m[1], "pool", 8),
        szDecimals: small(m[2], "size decimals", 8),
        makerFeeBps: small(m[3], "maker fee"),
        takerFeeBps: small(m[4], "taker fee"),
        feeTiers: list(m[5], 0, 16, "fee tiers").map((value) => {
          const f = tuple(value, 3, "fee tier");
          return {
            min30dVolumeMicroUsdc: integer(f[0], "tier volume"),
            makerFeeTenthBps: small(f[1], "tier maker", 16, true),
            takerFeeTenthBps: small(f[2], "tier taker", 16, true),
          };
        }),
        fundingIntervalMs: integer(m[6], "funding interval"),
        maxFundingRateBps: small(m[7], "max funding rate"),
        cumulativeFunding: optional(m[8], (v) =>
          integer(v, "cumulative funding", 64, true),
        ),
        fundingRateBps: optional(m[9], (v) =>
          integer(v, "funding rate", 64, true),
        ),
        lastFundingTimeMs: optional(m[10], (v) => integer(v, "funding time")),
        markEwma: optional(m[11], (v) => integer(v, "mark EWMA")),
      };
    },
  );
  equal(
    markets.map((m) => m.market),
    expected.markets,
    "market coverage/order",
  );
  const insurancePools = list(r[6], 1, 8, "insurance pools").map((value) => {
    const p = tuple(value, 2, "insurance pool");
    return {
      pool: small(p[0], "insurance pool", 8),
      balance: optional(p[1], (v) => integer(v, "insurance balance", 64, true)),
    };
  });
  equal(
    insurancePools.map((p) => p.pool),
    [...new Set(markets.map((m) => m.pool))].sort((a, b) => a - b),
    "insurance coverage/order",
  );
  const ledger = {
    finalizedHeight,
    finalizedTimeMs,
    accounts,
    markets,
    feePool: optional(r[5], (v) => integer(v, "fee pool", 64, true)),
    insurancePools,
  };
  return format === 1n
    ? { ...ledger, format: 1, plp }
    : { ...ledger, format: 3 };
}

/** Framing/resource preflight only. Values are decoded solely by msgpack below.
 * The stack is at most eight counters; declared container lengths never allocate.
 * An admitted 2048-position snapshot uses fewer than 60k aggregate value slots.
 */
function validateMessagePackBudget(bytes: Uint8Array): void {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const remaining = [1];
  let offset = 0;
  let slots = 1;
  const take = (length: number): number => {
    if (length > bytes.length - offset)
      return invalid("truncated MessagePack framing");
    const start = offset;
    offset += length;
    return start;
  };
  const size = (width: 1 | 2 | 4): number => {
    const at = take(width);
    return width === 1
      ? view.getUint8(at)
      : width === 2
        ? view.getUint16(at)
        : view.getUint32(at);
  };
  const payload = (length: number, maximum: number): void => {
    if (length > maximum) invalid("MessagePack resource limit");
    take(length);
  };
  const utf8 = new TextDecoder("utf-8", { fatal: true });
  const text = (length: number): void => {
    if (length > 4) invalid("MessagePack resource limit");
    const start = take(length);
    try {
      utf8.decode(bytes.subarray(start, start + length));
    } catch {
      invalid("MessagePack UTF-8");
    }
  };
  while (remaining.length) {
    const top = remaining.length - 1;
    if (remaining[top] === 0) {
      remaining.pop();
      continue;
    }
    remaining[top]--;
    const tag = bytes[take(1)];
    let arrayLength: number | undefined;
    if (
      tag <= 0x7f ||
      tag >= 0xe0 ||
      tag === 0xc0 ||
      tag === 0xc2 ||
      tag === 0xc3
    ) {
      continue;
    } else if (tag >= 0x90 && tag <= 0x9f) {
      arrayLength = tag & 15;
    } else if (tag >= 0xa0 && tag <= 0xbf) {
      text(tag & 31);
    } else {
      switch (tag) {
        case 0xcc:
        case 0xd0:
          take(1);
          break;
        case 0xcd:
        case 0xd1:
          take(2);
          break;
        case 0xce:
        case 0xd2:
          take(4);
          break;
        case 0xcf:
        case 0xd3:
          take(8);
          break;
        case 0xd9:
          text(size(1));
          break;
        case 0xda:
          text(size(2));
          break;
        case 0xdb:
          text(size(4));
          break;
        case 0xc4:
          payload(size(1), 20);
          break;
        case 0xc5:
          payload(size(2), 20);
          break;
        case 0xc6:
          payload(size(4), 20);
          break;
        case 0xdc:
          arrayLength = size(2);
          break;
        case 0xdd:
          arrayLength = size(4);
          break;
        // No floats, maps, extension payloads or reserved tags occur in this DTO.
        default:
          invalid("MessagePack resource limit");
      }
    }
    if (arrayLength !== undefined) {
      slots += arrayLength;
      if (arrayLength > 2048 || slots > 65536)
        invalid("MessagePack resource limit");
      if (arrayLength > 0) {
        if (remaining.length >= 8) invalid("MessagePack depth limit");
        remaining.push(arrayLength);
      }
    }
  }
  if (offset !== bytes.length) invalid("trailing MessagePack bytes");
}

/** Internal shared payload decoder; the legacy and opt-in witnessed envelopes
 * use identical MessagePack framing, selection and resource checks. */
export function decodeFinancialStateData(
  data: unknown,
  selection: FinancialStateSelection,
): FinancialState {
  const bytes = canonicalBase64(data, "financial base64", 768 * 1024);
  validateMessagePackBudget(bytes);
  return decodeFinancialState(
    new Decoder({
      useBigInt64: true,
      maxArrayLength: 2048,
      maxMapLength: 0,
      maxStrLength: 4,
      maxBinLength: 20,
      maxExtLength: 0,
    }).decode(bytes),
    selection,
  );
}

/** Internal public-read transport: no direct-node fallback, retry or valuation defaults. */
export async function fetchFinancialState(
  gatewayUrl: string,
  selection: FinancialStateSelection,
  httpTransport: ExchangeHttpTransport = defaultExchangeHttpTransport,
): Promise<FinancialState> {
  const expected = canonicalFinancialSelection(selection);
  const url = `${gatewayUrl}/v1/financial/state?markets=${expected.markets.join(",")}&owners=${expected.owners.join(",")}`;
  const json = await boundedGatewayJson(
    url,
    httpTransport,
    {},
    { purpose: "account" },
  );
  if (
    !json ||
    typeof json !== "object" ||
    Array.isArray(json) ||
    Object.keys(json).length !== 1 ||
    !("data" in json)
  )
    return invalid("response wrapper");
  return decodeFinancialStateData(json.data, expected);
}
