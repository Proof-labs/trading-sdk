import { describe, expect, it } from "vitest";
import {
  ExchangeClient,
  projectWithdrawalHistoryEffects,
  type AccountEvent,
} from "./index.js";

const owner = "ab".repeat(20) as AccountEvent["owner"];
const id = "9007199254740993";
const net = "9007199254740995";
const fee = "9007199254740997";
const eventIdBase = 1n << 53n;
const blockTime = "2026-12-17T11:00:00Z";
const txHash = "AB".repeat(32);

function row(
  eventType: string,
  blockHeight: bigint,
  eventId: bigint,
  payload: Record<string, unknown>,
): AccountEvent {
  return {
    eventType,
    owner,
    blockHeight,
    blockTime,
    eventId,
    eventIndex: 0,
    txHash,
    payload,
  };
}

function accounted(
  leg: "debit" | "refund",
  blockHeight: bigint,
  eventId: bigint,
) {
  return row("withdrawal_accounted", blockHeight, eventId, {
    owner,
    withdrawal_id: id,
    amount_micro_usdc: net,
    fee_micro_usdc: fee,
    leg,
  });
}

describe("projectWithdrawalHistoryEffects", () => {
  it("counts net plus fee once per leg when companions straddle pages", async () => {
    const debit = {
      ...accounted("debit", 10n, eventIdBase + 2n),
      eventIndex: 1,
    };
    const refund = {
      ...accounted("refund", 11n, eventIdBase + 4n),
      eventIndex: 1,
      txPosition: 3,
    };
    const request = row("withdraw_requested", 10n, eventIdBase + 1n, {
      owner,
      withdrawal_id: id,
      amount: net,
    });
    const failure = {
      ...row("withdrawal_failed", 11n, eventIdBase + 3n, {
        owner,
        withdrawal_id: id,
        amount: net,
      }),
      txPosition: 3,
    };
    const records: AccountEvent[] = [request, debit, failure, refund];
    const client = new ExchangeClient({
      gatewayUrl: "http://gateway",
      httpTransport: async (input) => {
        const params = new URL(String(input)).searchParams;
        const index = Number(params.get("cursor") ?? 0);
        const event = records[index]!;
        return Response.json({
          account_events: [
            {
              event_type: event.eventType,
              owner,
              event_id: event.eventId.toString(),
              block_height: Number(event.blockHeight),
              block_time: event.blockTime,
              tx_hash: event.txHash,
              tx_position: event.txPosition,
              event_index: event.eventIndex,
              payload: event.payload,
            },
          ],
          next_cursor: index < records.length - 1 ? String(index + 1) : "",
        });
      },
    });
    const events: AccountEvent[] = [];
    let cursor = "";
    for (const record of records) {
      const page = await client.queryHistoryAccountEventsPage(owner, {
        order: "asc",
        limit: 1,
        cursor,
      });
      expect(page.events).toEqual([record]);
      events.push(...page.events);
      cursor = page.nextCursor;
    }
    expect(cursor).toBe("");
    expect(projectWithdrawalHistoryEffects(owner, events)).toEqual([
      {
        event: debit,
        withdrawalId: BigInt(id),
        leg: "debit",
        amount: BigInt(net),
        fee: BigInt(fee),
        signedDelta: -18_014_398_509_481_992n,
      },
      {
        event: refund,
        withdrawalId: BigInt(id),
        leg: "refund",
        amount: BigInt(net),
        fee: BigInt(fee),
        signedDelta: 18_014_398_509_481_992n,
      },
    ]);
  });

  it("retains unknown legacy deltas, including the older debit of an accounted refund", () => {
    const debit = row("withdraw_requested", 10n, 1n, {
      withdrawal_id: id,
      amount: net,
    });
    const failure = row("withdrawal_failed", 11n, 2n, {
      withdrawal_id: "9",
      amount: "8",
    });
    const direct = row("withdrawn", 11n, 3n, { amount: "7" });
    const confirmed = row("withdrawal_confirmed", 11n, 4n, {
      withdrawal_id: "6",
    });
    const refund = accounted("refund", 12n, 5n);
    expect(
      projectWithdrawalHistoryEffects(`0x${owner.toUpperCase()}`, [
        refund,
        confirmed,
        direct,
        failure,
        debit,
      ]),
    ).toMatchObject([
      { event: refund, leg: "refund", signedDelta: 18_014_398_509_481_992n },
      { event: direct, withdrawalId: null, fee: null, signedDelta: -7n },
      {
        event: failure,
        leg: "refund",
        amount: 8n,
        fee: null,
        signedDelta: null,
      },
      {
        event: debit,
        leg: "debit",
        amount: BigInt(net),
        fee: null,
        signedDelta: null,
      },
    ]);
  });

  it("does not replace a legacy row in a different block", () => {
    const request = row("withdraw_requested", 9n, 1n, {
      withdrawal_id: id,
      amount: net,
    });
    const debit = accounted("debit", 10n, 2n);
    expect(
      projectWithdrawalHistoryEffects(owner, [request, debit]),
    ).toMatchObject([
      { event: request, signedDelta: null },
      { event: debit, signedDelta: -18_014_398_509_481_992n },
    ]);
  });

  it.each([
    {
      source: "different hashes",
      requestSource: { txHash: "CD".repeat(32) },
      debitSource: { txHash },
    },
    {
      source: "one hash at different positions",
      requestSource: { txHash, txPosition: 0 },
      debitSource: { txHash, txPosition: 1 },
    },
    {
      source: "one hash with a missing position",
      requestSource: { txHash },
      debitSource: { txHash, txPosition: 0 },
    },
    {
      source: "different archived transactions",
      requestSource: { txHash: "height-10-kind-tx-idx-0-event-0" },
      debitSource: { txHash: "height-10-kind-tx-idx-1-event-1" },
    },
    {
      source: "an archive reference that disagrees with its row",
      requestSource: { txHash: "height-10-kind-tx-idx-0-event-1" },
      debitSource: { txHash: "height-10-kind-tx-idx-0-event-1" },
    },
    {
      source: "block-level events without a transaction",
      requestSource: { txHash: "height-10-kind-block-event-0" },
      debitSource: { txHash: "height-10-kind-block-event-1" },
    },
  ])(
    "keeps both rows in the same block with $source",
    ({ requestSource, debitSource }) => {
      const request = {
        ...row("withdraw_requested", 10n, 1n, {
          withdrawal_id: id,
          amount: net,
        }),
        ...requestSource,
      };
      const debit = {
        ...accounted("debit", 10n, 2n),
        eventIndex: 1,
        ...debitSource,
      };
      const legacyEffect = { event: request, fee: null, signedDelta: null };
      const exactEffect = {
        event: debit,
        signedDelta: -18_014_398_509_481_992n,
      };
      expect(
        projectWithdrawalHistoryEffects(owner, [request, debit]),
      ).toMatchObject([legacyEffect, exactEffect]);
      expect(
        projectWithdrawalHistoryEffects(owner, [debit, request]),
      ).toMatchObject([exactEffect, legacyEffect]);
    },
  );

  it.each([
    {
      source: "a repeated hash at the same position",
      requestSource: { txHash, txPosition: 0 },
      debitSource: { txHash, txPosition: 0 },
    },
    {
      source: "one archived transaction",
      requestSource: { txHash: "height-10-kind-tx-idx-0-event-0" },
      debitSource: { txHash: "height-10-kind-tx-idx-0-event-1" },
    },
  ])(
    "suppresses only the companion from $source",
    ({ requestSource, debitSource }) => {
      const request = {
        ...row("withdraw_requested", 10n, 1n, {
          withdrawal_id: id,
          amount: net,
        }),
        ...requestSource,
      };
      const debit = {
        ...accounted("debit", 10n, 2n),
        eventIndex: 1,
        ...debitSource,
      };
      expect(
        projectWithdrawalHistoryEffects(owner, [debit, request]),
      ).toMatchObject([
        { event: debit, signedDelta: -18_014_398_509_481_992n },
      ]);
    },
  );

  it.each(["debit", "refund"] as const)(
    "keeps an exact %s without any companion rows",
    (leg) => {
      const event = accounted(leg, 10n, 1n);
      expect(projectWithdrawalHistoryEffects(owner, [event])).toMatchObject([
        {
          event,
          leg,
          signedDelta:
            leg === "debit"
              ? -18_014_398_509_481_992n
              : 18_014_398_509_481_992n,
        },
      ]);
    },
  );

  it("rejects overlapping saved rows instead of counting a direct withdrawal twice", () => {
    const direct = row("withdrawn", 10n, 1n, { amount: "7" });
    const other = row("withdrawn", 10n, 2n, { amount: "7" });
    expect(
      projectWithdrawalHistoryEffects(owner, [direct, other]).map(
        ({ signedDelta }) => signedDelta,
      ),
    ).toEqual([-7n, -7n]);
    expect(() =>
      projectWithdrawalHistoryEffects(owner, [direct, { ...direct }]),
    ).toThrow("Duplicate withdrawal history event ID");
  });

  it("rejects multiple legacy rows for one leg even if an accounting row matches both", () => {
    const debit = accounted("debit", 10n, 3n);
    const request = row("withdraw_requested", 10n, 1n, {
      withdrawal_id: id,
      amount: net,
    });
    expect(() =>
      projectWithdrawalHistoryEffects(owner, [
        request,
        { ...request, eventId: 2n },
        debit,
      ]),
    ).toThrow("Duplicate legacy withdrawal leg");
  });

  it.each([{ amount_micro_usdc: "1" }, { fee_micro_usdc: "1" }])(
    "rejects inconsistent exact debit and refund attributes (%j)",
    (attributes) => {
      const debit = accounted("debit", 10n, 1n);
      const refund = accounted("refund", 11n, 2n);
      refund.payload = { ...refund.payload, ...attributes };
      expect(() =>
        projectWithdrawalHistoryEffects(owner, [refund, debit]),
      ).toThrow("Withdrawal history debit and refund mismatch");
      expect(() =>
        projectWithdrawalHistoryEffects(owner, [debit, refund]),
      ).toThrow("Withdrawal history debit and refund mismatch");
    },
  );

  it.each([
    { kind: "legacy debit", exactLeg: "refund" },
    { kind: "legacy refund", exactLeg: "debit" },
  ] as const)(
    "rejects a conflicting $kind regardless of input order",
    ({ exactLeg }) => {
      const legacy = row(
        exactLeg === "refund" ? "withdraw_requested" : "withdrawal_failed",
        exactLeg === "refund" ? 10n : 11n,
        1n,
        { withdrawal_id: id, amount: "500" },
      );
      const exact = accounted(exactLeg, exactLeg === "refund" ? 11n : 10n, 2n);
      for (const events of [
        [legacy, exact],
        [exact, legacy],
      ]) {
        expect(() => projectWithdrawalHistoryEffects(owner, events)).toThrow(
          "Withdrawal history debit and refund mismatch",
        );
      }
      const matching = {
        ...legacy,
        payload: { withdrawal_id: id, amount: net },
      };
      for (const events of [
        [matching, exact],
        [exact, matching],
      ]) {
        const effects = projectWithdrawalHistoryEffects(owner, events);
        expect(effects.map(({ event }) => event)).toEqual(events);
        expect(
          effects.find(({ event }) => event === matching)?.signedDelta,
        ).toBe(null);
      }
    },
  );

  it("rejects a legacy request and a legacy failure with different amounts regardless of input order", () => {
    const request = row("withdraw_requested", 10n, 1n, {
      withdrawal_id: id,
      amount: "500",
    });
    const failure = row("withdrawal_failed", 11n, 2n, {
      withdrawal_id: id,
      amount: "8",
    });
    for (const events of [
      [request, failure],
      [failure, request],
    ]) {
      expect(() => projectWithdrawalHistoryEffects(owner, events)).toThrow(
        "Withdrawal history debit and refund mismatch",
      );
    }
  });

  it("keeps a zero fee exact when only one leg is available", () => {
    const event = accounted("debit", 10n, 1n);
    event.payload = { ...event.payload, fee_micro_usdc: "0" };
    expect(projectWithdrawalHistoryEffects(owner, [event])).toMatchObject([
      { event, fee: 0n, signedDelta: -BigInt(net) },
    ]);
  });

  it("rejects duplicate accounting legs and conflicting companion amounts", () => {
    const debit = accounted("debit", 10n, 2n);
    expect(() =>
      projectWithdrawalHistoryEffects(owner, [
        debit,
        accounted("debit", 11n, 3n),
      ]),
    ).toThrow("Duplicate withdrawal accounting leg");
    const request = row("withdraw_requested", 10n, 1n, {
      withdrawal_id: id,
      amount: "8",
    });
    expect(() =>
      projectWithdrawalHistoryEffects(owner, [debit, request]),
    ).toThrow("companion amount mismatch");
  });

  it.each([
    { payload: { owner: undefined }, error: "payload owner mismatch" },
    { payload: { leg: "paid" }, error: "leg" },
    { payload: { withdrawal_id: Number(id) }, error: "withdrawal_id" },
    { payload: { amount_micro_usdc: "-1" }, error: "amount_micro_usdc" },
    { payload: { amount_micro_usdc: "0" }, error: "amount_micro_usdc" },
    { payload: { fee_micro_usdc: undefined }, error: "fee_micro_usdc" },
    {
      payload: { fee_micro_usdc: "18446744073709551616" },
      error: "fee_micro_usdc",
    },
    { payload: { fee_micro_usdc: "18446744073709551615" }, error: "gross" },
  ])("rejects invalid accounting attributes ($error)", ({ payload, error }) => {
    const event = accounted("refund", 10n, 1n);
    event.payload = { ...event.payload, ...payload };
    expect(() => projectWithdrawalHistoryEffects(owner, [event])).toThrow(
      error,
    );
  });

  it("rejects rows filed under a different owner", () => {
    expect(() =>
      projectWithdrawalHistoryEffects("cd".repeat(20), [
        accounted("debit", 10n, 1n),
      ]),
    ).toThrow("Withdrawal history owner mismatch");
  });
});
