// Guards that the public package barrel (`@proof-labs/trading-sdk` → src/index.ts)
// actually surfaces the governance types and action-type values. The types are
// erased at runtime, so importing them here is a COMPILE-TIME assertion: if a
// governance type stops being re-exported from the barrel, `tsc` fails on this
// file. The runtime `expect`s pin the `ActionType` byte values, which are a
// value export.
//
// Regression guard for a review finding: the governance TS surface was
// declared in types.ts but not reachable from the package entrypoint.

import { describe, it, expect } from "vitest";

import {
  ActionType,
  isSubmittableAction,
  isSubmittableAdminAction,
  ENGINE_TRIGGER_SLIPPAGE_CEILING_BPS,
  MAX_TRIGGER_SLIPPAGE_BPS,
  type Action,
  type DecodedAction,
  type DecodedAdminAction,
  type RetiredAdminAction,
  type CreateMarket,
  type SubmitOracleObservation,
  type ConfigureOraclePolicy,
  type GovernanceAction,
  type AdminAction,
  type QuorumUpdateMarketFees,
  type MarketSettingsChange,
  type EmergencyAction,
  type UpdateAdminSignerRegistry,
  type ProposeAdminAction,
  type ApproveAdminAction,
  type RejectAdminAction,
  type EmergencyAdminAction,
  type FundInsuranceFund,
  type WithdrawInsuranceFund,
  type InsuranceFundAllocation,
  type SetPositionTriggers,
  type CancelPositionTriggers,
  type TriggerStatus,
  type PositionTriggerHistoryEvent,
  type TriggerMarketHistoryEvent,
  type PositionTriggerHistoryPage,
  type TriggerMarketHistoryPage,
  type ExchangeEvent,
  type BlockResultsRange,
  type BlockResultsRangeSelection,
  type InsuranceFundUpdatedEvent,
  type PositionAutoDeleveragedEvent,
  decodePositionTriggerHistoryPage,
  decodeTriggerMarketHistoryPage,
  type TriggerOutcomeReason,
  type TriggerLimbState,
  type TriggerEffectiveAvailabilityKind,
  type PendingTriggerDiscardReason,
  type TriggerHistoryLimbKind,
  type TriggerExecutionResult,
  type MarketStatus,
  type MarketStatusReading,
  type FeeOverrideSeqRead,
  type MarketView,
  type EventView,
  type MarketsSnapshotView,
  DEPOSIT_ADDRESS_TIMEOUT_MS,
  type DepositAddressErrorCode,
  type DepositAddressReady,
} from "./index.js";
import type { OpenLabel } from "./types.js";

it("exports the deposit address types", () => {
  const ready: DepositAddressReady = {
    status: "ready",
    address: "9DEvTpg7J8BsrESCVrpP9FnBEEKXpC8MauxarCApCAyz",
    tokenAccount: "8MJF87ivAaBfc7yHkBztbGWyBgaAYTMFPrUdfcFfPQk6",
    createdAt: null,
  };
  const code: DepositAddressErrorCode = "Paused";
  expect(ready.status).toBe("ready");
  expect(code).toBe("Paused");
  expect(DEPOSIT_ADDRESS_TIMEOUT_MS).toBe(20_000);
});

it("exports the version 2 markets snapshot types", () => {
  const listed: Pick<MarketView, "market" | "status"> = {
    market: 100,
    status: "Halted",
  };
  const unread: MarketStatusReading = "Unknown";
  // A status the engine names is also a `SetMarketStatus` target.
  const target: MarketStatus | undefined =
    listed.status === "Unknown" ? undefined : listed.status;
  const event: Pick<EventView, "eventId" | "outcome"> = {
    eventId: 7,
    outcome: null,
  };
  const empty: Pick<MarketsSnapshotView, "markets" | "openInterest"> = {
    markets: [],
    openInterest: [],
  };
  expect([target, unread, event.outcome, empty.markets]).toEqual([
    "Halted",
    "Unknown",
    null,
    [],
  ]);
});

it("exports current market-grid and oracle payload types for operator harnesses", () => {
  const signer = new Uint8Array(20).fill(3);
  const market: CreateMarket = {
    market: 7,
    imBps: 1_000,
    mmBps: 500,
    takerFeeBps: 5,
    makerFeeBps: 0,
    fundingIntervalMs: 0n,
    maxFundingRateBps: 100,
    szDecimals: 5,
    ticker: "TEST",
    tickSize: 10n,
    lotSize: 100n,
  };
  const observation: SubmitOracleObservation = {
    market: market.market,
    policyVersion: 1n,
    sourceId: 1,
    publishTimeMs: 1_700_000_000_123n,
    priceMicro: 67_000_000_000n,
    confidenceMicro: null,
    evidenceDigest: new Uint8Array(32).fill(0x5a),
    signer,
  };
  const policy: ConfigureOraclePolicy = {
    effectiveHeight: 1n,
    bundle: new Uint8Array([1, 2, 3]),
  };
  const actions: Action[] = [
    {
      type: "ProposeAdminAction",
      data: {
        proposer: signer,
        registryVersion: 1n,
        action: { kind: "CreateMarket", value: market },
      },
    },
    { type: "SubmitOracleObservation", data: observation },
    {
      type: "ProposeAdminAction",
      data: {
        proposer: signer,
        registryVersion: 1n,
        action: { kind: "ConfigureOraclePolicy", value: policy },
      },
    },
  ];
  expect(actions.map((action) => action.type)).toEqual([
    "ProposeAdminAction",
    "SubmitOracleObservation",
    "ProposeAdminAction",
  ]);
});

it("exposes typed reads on the existing read surface", async () => {
  const sdk = await import("./index.js");
  const reads = new sdk.ExchangeClient().reads();
  expect(reads.finalized.accountState).toBeTypeOf("function");
  expect(reads.finalized.agentAuthorization).toBeTypeOf("function");
  expect(reads.finalized.authorizedAgents).toBeTypeOf("function");
  expect(reads.evidence.blockHeader).toBeTypeOf("function");
  expect(reads.evidence.transaction).toBeTypeOf("function");
  expect(reads.evidence.blockResultsWindow).toBeTypeOf("function");
  expect(reads.evidence.blockResultsRange).toBeTypeOf("function");
  const rangeSelection: BlockResultsRangeSelection = {
    fromHeight: 1n,
    throughHeight: 2n,
    maxHeights: 2,
  };
  const rangeRead: (
    selection: BlockResultsRangeSelection,
  ) => Promise<BlockResultsRange> = reads.evidence.blockResultsRange.bind(
    reads.evidence,
  );
  expect(rangeRead).toBeTypeOf("function");
  expect(rangeSelection.fromHeight).toBe(1n);
  expect(reads.finalized.orderbook).toBeTypeOf("function");
  expect(reads.tradeHistoryPage).toBeTypeOf("function");
  expect(reads.marketsSnapshotView).toBeTypeOf("function");
  expect(sdk.verifyWitness).toBeTypeOf("function");
  const witness = sdk.decodeFinalizedReadWitness({
    version: 1,
    nodeId: "ab".repeat(20),
    height: "12",
    finalizedBlockTimeMs: "1700000000000",
    appHash: "cd".repeat(32),
  });
  expect(witness.height).toBe(12n);
  expect(witness.finalizedBlockTimeMs).toBe(1700000000000n);
  expect(() => sdk.decodeFinalizedReadWitness({ version: 2 })).toThrow(
    sdk.GatewayReadError,
  );
});

describe("public barrel: governance surface", () => {
  it("exports the insurance types without exposing superseded executor APIs", async () => {
    const allocations: InsuranceFundAllocation[] = [{ poolId: 0, amount: 1n }];
    const fund: FundInsuranceFund = {
      fundingId: 0n,
      source: new Uint8Array(20).fill(1),
      allocations,
    };
    const withdraw: WithdrawInsuranceFund = {
      withdrawalId: 0n,
      recipient: new Uint8Array(20).fill(2),
      allocations,
    };
    const actions: AdminAction[] = [
      { kind: "FundInsuranceFund", value: fund },
      { kind: "WithdrawInsuranceFund", value: withdraw },
    ];
    expect(actions).toHaveLength(2);
    const sdk = await import("./index.js");
    expect("decodeLiquidationCashAudit" in sdk).toBe(false);
    expect("decodeLiquidationPlan" in sdk).toBe(false);
    expect("queryLiquidationPlan" in new sdk.ExchangeClient()).toBe(false);
  });

  it("re-exports the governance action-type byte values", () => {
    expect(ActionType.ProposeAdminAction).toBe(0x1e);
    expect(ActionType.ApproveAdminAction).toBe(0x1f);
    expect(ActionType.RejectAdminAction).toBe(0x20);
    expect(ActionType.EmergencyAdminAction).toBe(0x21);
    expect(ActionType.SetPositionTriggers).toBe(0x25);
    expect(ActionType.CancelPositionTriggers).toBe(0x26);
  });

  it("re-exports the governance types (compile-time reachability)", () => {
    // Construct one value of each governance type via the barrel imports.
    // This does not run meaningfully at runtime (types are erased) — its
    // purpose is that `tsc` must resolve every imported type name from the
    // barrel, which fails the build if any stops being exported.
    const change: MarketSettingsChange = {
      market: 1,
      maxOpenInterest: 35_000n,
    };
    const listed: Pick<MarketView, "settingsSequence"> = {
      settingsSequence: 0n,
    };
    const quorum: QuorumUpdateMarketFees = {
      predecessor: listed.settingsSequence,
      change,
    };
    const settingsAction: AdminAction = {
      kind: "UpdateMarketFees",
      value: quorum,
    };
    expect(settingsAction.value).toBe(quorum);
    const registry: UpdateAdminSignerRegistry = {
      newThreshold: 2,
      newMembers: [new Uint8Array(20)],
    };
    const admin: AdminAction = {
      kind: "UpdateAdminSignerRegistry",
      value: registry,
    };
    const emergency: EmergencyAction = {
      kind: "PauseMarket",
      value: { marketId: 1 },
    };
    const propose: ProposeAdminAction = {
      proposer: new Uint8Array(20),
      registryVersion: 1n,
      action: admin,
    };
    const approve: ApproveAdminAction = {
      approver: new Uint8Array(20),
      proposalId: 1n,
      registryVersion: 1n,
      threshold: 2,
      proposer: new Uint8Array(20),
      createdHeight: 1n,
      createdMs: 1n,
      expiryMs: 1n,
      action: admin,
      contentHash: new Uint8Array(32),
    };
    const reject: RejectAdminAction = {
      rejecter: new Uint8Array(20),
      proposalId: 1n,
      contentHash: new Uint8Array(32),
    };
    const emergencyAction: EmergencyAdminAction = {
      signer: new Uint8Array(20),
      action: emergency,
    };
    const governance: GovernanceAction[] = [
      { type: "ProposeAdminAction", data: propose },
      { type: "ApproveAdminAction", data: approve },
      { type: "RejectAdminAction", data: reject },
      { type: "EmergencyAdminAction", data: emergencyAction },
    ];
    expect(governance).toHaveLength(4);

    const set: SetPositionTriggers = {
      market: 1,
      owner: new Uint8Array(20),
      expectedPositionEpoch: 1n,
      stopLoss: { triggerPrice: 1n, maxSlippageBps: 1 },
    };
    const cancel: CancelPositionTriggers = {
      market: 1,
      owner: new Uint8Array(20),
      expectedPositionEpoch: 1n,
    };
    const status: TriggerStatus = {
      finalizedHeight: 1n,
      admissionHeight: 2n,
      actionsActive: false,
    };
    const ownerEvent = null as PositionTriggerHistoryEvent | null;
    const marketEvent = null as TriggerMarketHistoryEvent | null;
    const ownerPage = null as PositionTriggerHistoryPage | null;
    const marketPage = null as TriggerMarketHistoryPage | null;
    expect([
      set,
      cancel,
      status,
      ownerEvent,
      marketEvent,
      ownerPage,
      marketPage,
    ]).toHaveLength(7);
    expect(decodePositionTriggerHistoryPage).toBeTypeOf("function");
    // Advisory engine ceiling, distinct from the wider wire bound.
    expect(ENGINE_TRIGGER_SLIPPAGE_CEILING_BPS).toBe(1_000);
    expect(MAX_TRIGGER_SLIPPAGE_BPS).toBe(9_999);
    expect(decodeTriggerMarketHistoryPage).toBeTypeOf("function");
  });
});

describe("public barrel: bad-debt waterfall events", () => {
  it("re-exports the waterfall event types as ExchangeEvent members", () => {
    const insurance: InsuranceFundUpdatedEvent = {
      type: "InsuranceFundUpdated",
      poolId: "1",
      balance: "-2500000",
      delta: "-7500000",
    };
    const adl: PositionAutoDeleveragedEvent = {
      type: "PositionAutoDeleveraged",
      owner: "11".repeat(20),
      market: "1",
      side: "Buy",
      size: "3",
      closePrice: "65000000000",
      closePriceSpec: "65000000000",
      realizedPnl: "1200000",
    };
    const events: ExchangeEvent[] = [insurance, adl];

    const fields = events.map((event) => {
      switch (event.type) {
        case "InsuranceFundUpdated":
          return event.delta;
        case "PositionAutoDeleveraged":
          return event.closePriceSpec;
        default:
          return null;
      }
    });
    expect(fields).toEqual(["-7500000", "65000000000"]);
  });
});

it("keeps response reads on ExchangeClient and excludes redundant or obsolete APIs", async () => {
  const sdk = await import("./index.js");
  expect("GatewayReads" in sdk).toBe(false);
  const client = new sdk.ExchangeClient();
  expect("syncNonce" in client).toBe(false);
  expect(client.reads().oracleHealth).toBeTypeOf("function");
  expect("queryOracleHealth" in client).toBe(false);
  expect(client.reads().meta).toBeTypeOf("function");
  expect(client.reads().events).toBeTypeOf("function");
  expect(client.reads().event).toBeTypeOf("function");
  expect("impactMarkets" in client.reads()).toBe(false);
  expect("impactMarket" in client.reads()).toBe(false);
});

import {
  BinaryPriceError as BarrelBinaryPriceError,
  yesOrder as barrelYesOrder,
  type CancelReason,
  type OrderMigratedEvent,
  type PositionMigratedEvent,
} from "./index.js";

describe("public barrel: one-book events and No helpers", () => {
  it("surfaces the upgrade's migration events in the event union", () => {
    const moved: OrderMigratedEvent = {
      type: "OrderMigrated",
      orderId: "8",
      owner: "aa",
      fromMarket: "70001",
      toMarket: "70000",
      side: "Sell",
      price: "550000",
    };
    const position: PositionMigratedEvent = {
      type: "PositionMigrated",
      owner: "aa",
      fromMarket: "70001",
      toMarket: "70000",
      side: "Sell",
      entryPrice: "600000",
      size: "40",
      cashDelta: "-12",
    };
    const events: ExchangeEvent[] = [moved, position];
    const reason: CancelReason = "upgrade";
    expect(events.map((e) => e.type)).toEqual([
      "OrderMigrated",
      "PositionMigrated",
    ]);
    expect(reason).toBe("upgrade");
    const walked: CancelReason[] = [
      "reduce_only",
      "unfunded",
      "insufficient_margin",
      "maker_refused",
    ];
    expect(walked).toHaveLength(4);
  });

  it("re-exports the No helpers", () => {
    expect(() =>
      barrelYesOrder({ market: 1, side: 1, price: 0n, quantity: 1n }),
    ).toThrow(BarrelBinaryPriceError);
  });
});

// Trigger labels are open unions: the known names stay listed (so editors
// suggest them) and any later engine name still type-checks. If a union
// collapses to plain `string`, `Known<T>` becomes `never` and the first
// assignment of each pair fails; if it loses the open member, the second does.
type Known<T> = T extends OpenLabel ? (OpenLabel extends T ? never : T) : T;
describe("public barrel: trigger labels", () => {
  it("keeps the known names and accepts later ones", () => {
    const known: [
      Known<TriggerOutcomeReason>,
      Known<TriggerLimbState>,
      Known<TriggerEffectiveAvailabilityKind>,
      Known<PendingTriggerDiscardReason>,
      Known<TriggerHistoryLimbKind>,
      Known<TriggerExecutionResult>,
    ] = [
      "NoTwoSidedQuote",
      "Armed",
      "Deferred",
      "install_rejected",
      "stop_loss",
      "no_fill",
    ];
    const later: [
      TriggerOutcomeReason,
      TriggerLimbState,
      TriggerEffectiveAvailabilityKind,
      PendingTriggerDiscardReason,
      TriggerHistoryLimbKind,
      TriggerExecutionResult,
    ] = ["a", "b", "c", "d", "e", "f"];
    // @ts-expect-error an unknown name is not one of the known names
    const notKnown: Known<TriggerOutcomeReason> = "ReasonFromANewerEngine";
    expect([known, later, notKnown]).toHaveLength(3);
  });
});

import * as barrel from "./index.js";

describe("public barrel: ticker rule", () => {
  it("re-exports the ticker validator and its error", () => {
    expect(barrel.MAX_TICKER_LEN).toBe(24);
    expect(barrel.validateTicker).toBeTypeOf("function");
    expect(barrel.checkTicker("TEST3.")).toEqual({
      kind: "BadChar",
      char: ".",
      index: 5,
    } satisfies barrel.TickerRefusal);
    expect(barrel.tickerRefusalMessage({ kind: "Empty" })).toBe(
      "ticker is empty",
    );
    expect(() => barrel.validateTicker("test3")).toThrow(
      barrel.InvalidTickerError,
    );
  });
});

describe("public barrel: event label", () => {
  it("re-exports the event label parser", () => {
    // An EventInfo feeds the parser as is (compile-time check).
    const event: barrel.EventInfo = {
      eventId: 36,
      ebyMarket: 3600,
      question:
        "Will the Fed raise its target interest rate at the December 9, 2026 FOMC meeting?",
      settlementMs: 1_796_842_800_000n,
      resolutionWindowMs: 0n,
      status: { kind: "Trading" },
      createdMs: 0n,
      resolvedMs: 0n,
      attachedConditionals: [],
    };
    const result: barrel.EventLabelResult = barrel.deriveEventLabel(event, {
      tickerOf: () => undefined,
      today: new Date("2026-12-02T00:00:00Z"),
    });
    expect(result).toEqual({ ok: true, label: "FED|HIKE|DEC9" });
    expect(
      barrel.disambiguateEventLabels([
        { eventId: 1, label: "A" },
        { eventId: 2, label: "A" },
      ]),
    ).toEqual(["A #1", "A #2"]);
    expect(
      barrel.checkEventQuestion(
        { ...event, question: "Will silver rise?" },
        { tickerOf: () => undefined },
      ),
    ).toEqual({ ok: false, refusal: { kind: "Subject" } });
    const refusal: barrel.EventLabelRefusal = { kind: "Subject" };
    expect(barrel.eventLabelRefusalMessage(refusal)).toMatch(/topic/);
  });

  it("reads an EventView's resolutionSource as its oracle rule", () => {
    const view: barrel.EventView = {
      eventId: 7,
      binaryMarket: 100,
      question: "Will BTC trade above $100,000 at settlement?",
      settlementMs: 1_798_675_200_000n,
      resolutionWindowMs: 3_600_000n,
      status: "Trading",
      outcome: null,
      createdMs: 0n,
      resolvedMs: null,
      resolutionSource: {
        type: "MarketOracle",
        market: 1,
        strikePrice: 100_000_000_000n,
        comparison: "GreaterThan",
      },
      attachedConditionals: [],
    };
    const tickerOf = (market: number) => (market === 1 ? "BTC" : undefined);
    expect(
      barrel.deriveEventLabel(view, {
        tickerOf,
        today: new Date("2026-12-02T00:00:00Z"),
      }),
    ).toEqual({ ok: true, label: "BTC|>100K|DEC31" });
    expect(
      barrel.checkEventQuestion(
        { ...view, question: "Will BTC be above $90,000?" },
        { tickerOf },
      ),
    ).toMatchObject({ ok: false, refusal: { kind: "RuleMismatch" } });
  });
});

// Historical policy records remain readable, but not assignable to a new action.
function retiredPolicyIsReadOnly(action: DecodedAdminAction) {
  // @ts-expect-error retired historical actions are not submit-capable
  const submit: AdminAction = action;
  return submit;
}
void retiredPolicyIsReadOnly;

function decodedActionsNeedNarrowing(decoded: DecodedAction): void {
  // @ts-expect-error a decoded historical action is not necessarily submittable
  const unchecked: Action = decoded;
  void unchecked;
  if (isSubmittableAction(decoded)) {
    const current: Action = decoded;
    void current;
  } else {
    // @ts-expect-error the rejected branch still includes retired actions
    const retired: Action = decoded;
    void retired;
  }
}
void decodedActionsNeedNarrowing;

function decodedAdminActionsNarrowWithoutCasts(
  decoded: DecodedAdminAction,
): void {
  if (isSubmittableAdminAction(decoded)) {
    const current: AdminAction = decoded;
    void current;
  } else {
    const retired: RetiredAdminAction = decoded;
    // @ts-expect-error the rejected branch is a retired action
    const submit: AdminAction = decoded;
    void retired;
    void submit;
  }
}
void decodedAdminActionsNarrowWithoutCasts;

describe("public barrel: deposit address errors", () => {
  it("keeps GatewayHttpError as on dev, with no subclass or retry option", () => {
    const e = new barrel.GatewayHttpError(
      429,
      new Response(null, { status: 429 }),
      "RateLimited",
    );
    expect(e.errorCode).toBe("RateLimited");
    expect("retryAfterMs" in e).toBe(false);
    expect("MAX_RETRY_AFTER_MS" in barrel).toBe(false);
    expect("DepositAddressError" in barrel).toBe(false);
    expect(barrel.DEPOSIT_ADDRESS_ERROR_CODES).toHaveLength(5);
    expect(barrel.isDepositAddressErrorCode("Unavailable")).toBe(true);
    expect(barrel.isDepositAddressErrorCode("Paused")).toBe(true);
  });
});

// Compile-time: the seq cannot be read until `reported` says the node sent it,
// so "not reported" never collapses into "never set" through `?? 0n`.
function feeOverrideSeqNeedsReported(read: FeeOverrideSeqRead): bigint {
  // @ts-expect-error `seq` exists only once `reported` is true
  void read.seq;
  if (!read.reported) throw new Error("node did not report the seq");
  return (read.seq ?? 0n) + 1n;
}
void feeOverrideSeqNeedsReported;
