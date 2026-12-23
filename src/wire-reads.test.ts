import { depositCursorHex, toWasmFields } from "./codec-adapter.js";
// Reads whose response type is in proof-wire decode in the Rust core. Each
// vector is `rmp_serde::to_vec` of the wire type, as the engine serves it.

import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { encode } from "@msgpack/msgpack";
import { ExchangeClient } from "./client.js";
import {
  decodeSigningMessage,
  decodeTx,
  encodePayloadBytes,
  encodeSignedTx,
  signAndEncode,
} from "./codec.js";
import { hexToBytes, signingMessage } from "./crypto.js";
import { decodeAdminAction } from "./governance-query.js";
import { ActionType, KeyScheme, Outcome } from "./types.js";
import { getWasm } from "./wasm-loader.js";

/** The pending-deposits cursor cases of `conformance/deposit-cursor.json`,
 *  shared with the Rust and Python tests. */
const DEPOSIT_CURSOR_VECTORS: {
  name: string;
  signature_hex: string;
  top_index: number;
  inner_index: number | null;
  cursor_hex: string;
}[] = JSON.parse(
  readFileSync(
    new URL("../conformance/deposit-cursor.json", import.meta.url),
    "utf8",
  ),
).cases;

/** One 24-field `MarketConfig` row from the Rust-produced snapshot vector. */
const MARKET =
  "dc001801cd03e8cd01f40502ce0036ee8064a4506572700000c200cd7530906401c000aa4f7261636c654f6e6c79000005a3425443cfffffffffffffffff";
/** Event 700 as exchange-core `query_event` serves it (one binary book). */
const EVENT =
  "9acd02bcce00011170b757696c6c2074686520466564206375742072617465733fcf0000019df90ef400cd03e8a754726164696e67cf0000019dc95fec0000c090";
/** `proof_wire::query::AccountInfo` with one position and every trailer. */
const ACCOUNT =
  "9acf0020000000000001919edc0014ccabccabccabccabccabccabccabccabccabccabccabccabccabccabccabccabccabccabccabccab07a453656c6ccf0000000f8a9c2b8003fbd1fc18cd07d0cd0fa0d1fc18000c00cf0020000000000001d0d6cd07d0cd0fa0009192cd02bca24e6ffdcfffffffffffffffff05";

const b64 = (hex: string) => Buffer.from(hex, "hex").toString("base64");
const originalFetch = globalThis.fetch;

function serve(hex: string): void {
  globalThis.fetch = vi.fn(
    async () =>
      new Response(JSON.stringify({ data: b64(hex) }), { status: 200 }),
  ) as unknown as typeof fetch;
}

const client = () =>
  new ExchangeClient({ gatewayUrl: "http://g", chainId: "c" });

afterEach(() => {
  globalThis.fetch = originalFetch;
});

describe("queryMarkets", () => {
  it("decodes the wire MarketConfig list", async () => {
    serve(`91${MARKET}`);
    expect(await client().queryMarkets()).toEqual([
      {
        market: 1,
        imBps: 1000,
        mmBps: 500,
        takerFeeBps: 5,
        makerFeeBps: 2,
        fundingIntervalMs: 3_600_000n,
        maxFundingRateBps: 100,
        kind: "Perp",
        maxPositionSize: 0n,
        defaultTtlMs: 0n,
        netDeltaMargin: false,
        poolId: 0,
        markPriceMaxOracleAgeMs: 30_000n,
        feeTiers: [],
        tickSize: 100n,
        lotSize: 1n,
        primaryOracleSigner: undefined,
        oracleStalenessMs: 0n,
        markSourceMode: "OracleOnly",
        maxMarkSpreadBps: 0,
        cexCompositeStalenessMs: 0n,
        szDecimals: 5,
        ticker: "BTC",
        maxOpenInterest: 18_446_744_073_709_551_615n,
      },
    ]);
  });

  it("ignores a field a later engine appends to the row", async () => {
    serve(`91${MARKET.replace(/^dc0018/, "dc0019")}63`);
    const [later] = await client().queryMarkets();
    serve(`91${MARKET}`);
    expect(later).toEqual((await client().queryMarkets())[0]);
  });

  it("refuses a row with a float where the wire has an integer", async () => {
    // fundingIntervalMs (ce0036ee80) as float64 3600000.0
    serve(`91${MARKET.replace("ce0036ee80", "cb414b774000000000")}`);
    await expect(client().queryMarkets()).rejects.toThrow(/Markets decode/);
  });
});

describe("queryEvents / queryEvent", () => {
  const event = {
    eventId: 700,
    ebyMarket: 70000,
    question: "Will the Fed cut rates?",
    settlementMs: 1_778_000_000_000n,
    resolutionWindowMs: 1000n,
    status: { kind: "Trading" },
    createdMs: 1_777_200_000_000n,
    resolvedMs: 0n,
    attachedConditionals: [],
  };

  it("decodes the one-book EventInfo", async () => {
    serve(`91${EVENT}`);
    expect(await client().queryEvents()).toEqual([event]);
    serve(EVENT);
    const one = await client().queryEvent(700);
    expect(one).toEqual(event);
    expect(one && "ebnMarket" in one).toBe(false);
  });

  it("decodes a resolved event's outcome", async () => {
    // status "Trading" -> {"Resolved": "Yes"}
    serve(EVENT.replace("a754726164696e67", "81a85265736f6c766564a3596573"));
    expect((await client().queryEvent(700))?.status).toEqual({
      kind: "Resolved",
      outcome: Outcome.Yes,
    });
  });

  it("reads nil as no event", async () => {
    serve("c0");
    expect(await client().queryEvent(700)).toBeNull();
  });

  it("refuses the two-book record", async () => {
    serve(EVENT.replace(/^9acd02bcce00011170/, "9bcd02bcce00011170ce00011171"));
    await expect(client().queryEvent(700)).rejects.toThrow(/Event decode/);
  });
});

describe("queryAccount", () => {
  it("decodes the wire AccountInfo losslessly", async () => {
    serve(ACCOUNT);
    expect(await client().queryAccount("ab".repeat(20))).toEqual({
      balance: 9_007_199_254_740_993n,
      positions: [
        {
          owner: new Uint8Array(20).fill(0xab),
          market: 7,
          side: "Sell",
          entryPrice: 66_750_000_000n,
          size: 3n,
          lastFundingIndex: -5n,
          upnlNow: -1_000n,
          mmNow: 2_000n,
          imNow: 4_000n,
          pnlIfFires: -1_000n,
          pnlIfDies: 0n,
          fundingSince: 12n,
          adlScore: 0n,
          positionEpoch: 9_007_199_254_740_993n,
        },
      ],
      equity: -42n,
      totalMm: 2_000n,
      totalIm: 4_000n,
      marginRatioBps: 0n,
      bindingScenario: [{ eventId: 700, branch: "No" }],
      feesAccrued: -3n,
      volume30dMicroUsdc: 18_446_744_073_709_551_615n,
    });
  });

  it("ignores a field a later engine appends to the record", async () => {
    serve(`${ACCOUNT.replace(/^9a/, "9b")}63`);
    const later = await client().queryAccount("ab".repeat(20));
    serve(ACCOUNT);
    expect(later).toEqual(await client().queryAccount("ab".repeat(20)));
  });

  it("refuses trailing bytes", async () => {
    serve(`${ACCOUNT}00`);
    await expect(client().queryAccount("ab".repeat(20))).rejects.toThrow(
      /Account decode/,
    );
  });
});

describe("SetOperatorReceiptRegistry operatorKeys", () => {
  // A one-key, threshold-1 registry, as a proposal stored before the engine's
  // signature floor (exchange 2.23.0) still reads back.
  const value = {
    deploymentId: new Uint8Array(32).fill(0xcd),
    epoch: 1n,
    threshold: 1,
    operatorKeys: [new Uint8Array(32).fill(0xb8)],
  };
  // The smallest registry the engine admits: two keys, threshold 2.
  const signable = {
    ...value,
    threshold: 2,
    operatorKeys: [
      new Uint8Array(32).fill(0xb8),
      new Uint8Array(32).fill(0xb9),
    ],
  };
  const propose = (registry: typeof value) =>
    encodePayloadBytes({
      type: "ProposeAdminAction",
      data: {
        proposer: new Uint8Array(20),
        registryVersion: 2n,
        action: { kind: "SetOperatorReceiptRegistry", value: registry },
      },
    });

  it("decodes on the proposal read", () => {
    const keys = Array.from(value.operatorKeys[0]);
    expect(
      decodeAdminAction({
        SetOperatorReceiptRegistry: [
          Array.from(value.deploymentId),
          1,
          1,
          [keys],
        ],
      }),
    ).toEqual({ kind: "SetOperatorReceiptRegistry", value });
  });

  it("refuses an unreachable threshold on read and encode", () => {
    const keys = Array.from(value.operatorKeys[0]);
    expect(() =>
      decodeAdminAction({
        SetOperatorReceiptRegistry: [
          Array.from(value.deploymentId),
          1,
          0,
          [keys],
        ],
      }),
    ).toThrow(/threshold 0 is outside 1..=1/);
    expect(() => propose({ ...signable, threshold: 3 })).toThrow(
      /threshold 3 is outside 2..=2/,
    );
  });

  it("refuses a roster that names a key twice", () => {
    expect(() =>
      propose({
        ...signable,
        operatorKeys: [value.operatorKeys[0], value.operatorKeys[0]],
      }),
    ).toThrow(/operatorKeys\[1\] duplicates an earlier key/);
  });

  it("round-trips through decodeSigningMessage", () => {
    const decoded = decodeSigningMessage(
      signingMessage(
        new Uint8Array(32),
        ActionType.ProposeAdminAction,
        0n,
        propose(signable),
      ),
    );
    expect(decoded.decodeError).toBeNull();
    expect(decoded.action?.data).toMatchObject({
      action: { kind: "SetOperatorReceiptRegistry", value: signable },
    });
  });
});

describe("SetOperatorReceiptRegistry signature floor (DEC-254)", () => {
  // The engine refuses a threshold below two, or a roster of fewer than two
  // keys, at propose with code 61; the SDK refuses both before signing.
  const keys = (n: number) =>
    Array.from({ length: n }, (_, i) => new Uint8Array(32).fill(0xa0 + i));
  const registry = (threshold: number, operatorKeys: Uint8Array[]) => ({
    deploymentId: new Uint8Array(32).fill(0xcd),
    epoch: 2n,
    threshold,
    operatorKeys,
  });
  const propose = (threshold: number, operatorKeys: Uint8Array[]) =>
    encodePayloadBytes({
      type: "ProposeAdminAction",
      data: {
        proposer: new Uint8Array(20),
        registryVersion: 2n,
        action: {
          kind: "SetOperatorReceiptRegistry",
          value: registry(threshold, operatorKeys),
        },
      },
    });

  it("refuses threshold 1 before signing", () => {
    expect(() => propose(1, keys(3))).toThrow(
      /threshold 1 is outside 2..=3: the engine refuses a threshold below its signature floor of 2 \(DEC-254\)/,
    );
    expect(() => propose(0, keys(3))).toThrow(/threshold 0 is outside 2..=3/);
  });

  it("accepts threshold 2", () => {
    expect(propose(2, keys(3))).toBeInstanceOf(Uint8Array);
  });

  it("accepts a threshold equal to the roster length", () => {
    expect(propose(3, keys(3))).toBeInstanceOf(Uint8Array);
  });

  it("refuses a threshold one above the roster length", () => {
    expect(() => propose(4, keys(3))).toThrow(/threshold 4 is outside 2..=3/);
  });

  it("refuses a one-key roster at any threshold", () => {
    expect(() => propose(1, keys(1))).toThrow(
      /needs at least 2 operatorKeys, got 1/,
    );
  });

  it("refuses an approval that carries threshold 1", () => {
    expect(() =>
      encodePayloadBytes({
        type: "ApproveAdminAction",
        data: {
          approver: new Uint8Array(20),
          proposalId: 7n,
          registryVersion: 2n,
          threshold: 2,
          proposer: new Uint8Array(20),
          createdHeight: 1n,
          createdMs: 1n,
          expiryMs: 2n,
          action: {
            kind: "SetOperatorReceiptRegistry",
            value: registry(1, keys(2)),
          },
          contentHash: new Uint8Array(32),
        },
      }),
    ).toThrow(/threshold 1 is outside 2..=2/);
  });

  it("still reads a stored threshold-1 proposal", () => {
    expect(
      decodeAdminAction({
        SetOperatorReceiptRegistry: [
          Array(32).fill(0xcd),
          2,
          1,
          keys(2).map((k) => Array.from(k)),
        ],
      }),
    ).toEqual({
      kind: "SetOperatorReceiptRegistry",
      value: registry(1, keys(2)),
    });
  });

  it("refuses threshold 1 in signAndEncode before signing", () => {
    expect(() =>
      signAndEncode(
        new Uint8Array(32),
        {
          type: "ProposeAdminAction",
          data: {
            proposer: new Uint8Array(20),
            registryVersion: 2n,
            action: {
              kind: "SetOperatorReceiptRegistry",
              value: registry(1, keys(2)),
            },
          },
        },
        1n,
        new Uint8Array(32).fill(7),
      ),
    ).toThrow(/threshold 1 is outside 2..=2/);
  });

  it("reads and re-encodes a stored threshold-1 proposal", () => {
    // The bytes a proposal stored before the floor carries: the wire core
    // encodes them, the signing entry points would refuse them.
    const stored = {
      type: "ProposeAdminAction" as const,
      data: {
        proposer: new Uint8Array(20),
        registryVersion: 2n,
        action: {
          kind: "SetOperatorReceiptRegistry" as const,
          value: registry(1, keys(2)),
        },
      },
    };
    const { actionType, fields } = toWasmFields(stored);
    const payload = getWasm().encode_payload(actionType, fields);
    const decoded = decodeSigningMessage(
      signingMessage(
        new Uint8Array(32),
        ActionType.ProposeAdminAction,
        0n,
        payload,
      ),
    );
    expect(decoded.decodeError).toBeNull();
    expect(decoded.action?.data).toMatchObject({
      action: {
        kind: "SetOperatorReceiptRegistry",
        value: registry(1, keys(2)),
      },
    });
    const wire = getWasm().sign_and_encode(
      new Uint8Array(32),
      actionType,
      payload,
      0n,
      new Uint8Array(32).fill(7),
    );
    const tx = decodeTx(wire);
    if (tx.version !== 2) throw new Error("expected a version 2 envelope");
    expect(tx.action).toEqual(stored);
    expect(encodeSignedTx(stored, tx.seq, tx.pubkey, tx.signature)).toEqual(
      wire,
    );
  });
});

// ---------------------------------------------------------------------------
// Bridge custody reads (`/v2/bridge/*`), serialized from the current
// query_v2 view shapes.
const wire = (value: unknown) =>
  Buffer.from(encode(value, { useBigInt64: true })).toString("hex");
const BRIDGE_STATUS = wire("Paused");
const BRIDGE_STATUS_BACKLOG = wire("WithdrawalBacklog");
const BRIDGE_PAYOUT_CONFIG = wire({
  payout_multisig: new Uint8Array(32).fill(0xb2),
  ops_wallet: new Uint8Array(32).fill(0xb3),
});
const BRIDGE_PAYOUT_CONFIG_UNSET = wire(null);
const BRIDGE_REGISTRY = wire({
  deployment_id: new Uint8Array(32).fill(0xa1),
  epoch: 3n,
  threshold: 2,
  members: [
    { key: new Uint8Array(32).fill(0x11) },
    { key: new Uint8Array(32).fill(0x22) },
  ],
});
const WITHDRAW_VOTE_1 = {
  voter: new Uint8Array(32).fill(0x11),
  registry_epoch: 3n,
  verdict: "paid",
  vault: new Uint8Array(32).fill(0xa2),
  squads_transaction_index: 7,
  signed_at_ms: 1_700_000_000_123n,
  signature: new Uint8Array(64).fill(0x77),
};
const WITHDRAW_VOTE_2 = {
  ...WITHDRAW_VOTE_1,
  voter: new Uint8Array(32).fill(0x22),
  verdict: "dead",
  signature: new Uint8Array(64).fill(0x88),
};
const PENDING_WITHDRAWALS_VIEW = {
  rows: [
    {
      withdrawal: {
        withdrawal_id: 103n,
        owner: new Uint8Array(20).fill(0xab),
        amount: 5_000_000n,
        solana_destination: new Uint8Array(32).fill(0xcd),
        status: "pending",
        request_height: 42n,
        quarantined: false,
      },
      payout: {
        recorder: new Uint8Array(32).fill(0x11),
        vault: new Uint8Array(32).fill(0xa2),
        squads_transaction_index: 7,
        registry_epoch: 3n,
        recorded_at_ms: 1_700_000_000_000n,
      },
      votes: [WITHDRAW_VOTE_1, WITHDRAW_VOTE_2],
      cleared_payouts: [
        { vault: new Uint8Array(32).fill(0xa2), squads_transaction_index: 6 },
      ],
    },
  ],
  next_cursor: 104n,
};
const PENDING_WITHDRAWALS_EXHAUSTED = wire({ rows: [], next_cursor: null });
// An engine before the quarantine flag omits it; it reads as not quarantined.
const PENDING_WITHDRAWALS_QUARANTINED = wire({
  rows: [
    {
      withdrawal: {
        withdrawal_id: 9n,
        owner: new Uint8Array(20).fill(0xab),
        amount: 1n,
        solana_destination: new Uint8Array(32).fill(0xcd),
        status: "pending",
        request_height: 1n,
        quarantined: true,
      },
      payout: null,
      votes: [],
    },
  ],
  next_cursor: null,
});
const PENDING_DEPOSITS = wire({
  rows: [
    {
      solana_tx_sig: new Uint8Array(64).fill(0x99),
      locator: { top_index: 2, inner_index: 5 },
      votes: [
        {
          voter: new Uint8Array(32).fill(0x11),
          registry_epoch: 3n,
          owner: new Uint8Array(20).fill(0x66),
          amount_micro_usdc: 1_000_000n,
          signed_at_ms: 1_700_000_000_456n,
          signature: new Uint8Array(64).fill(0x77),
        },
      ],
    },
  ],
  next_cursor: {
    solana_tx_sig: new Uint8Array(64).fill(0x99),
    locator: { top_index: 2, inner_index: null },
  },
});
const PENDING_DEPOSITS_EXHAUSTED = wire({ rows: [], next_cursor: null });
const AGREED = {
  owner: new Uint8Array(20).fill(0x66),
  amount_micro_usdc: 20_000_000_000n,
  solana_tx_sig: new Uint8Array(64).fill(0x99),
  locator: null,
  registry_epoch: 3n,
  agreed_height: 50n,
  agreed_at_ms: 1_700_000_000_000n,
};
const AGREED_DEPOSITS = wire({
  rows: [{ sequence: 7n, deposit: AGREED }],
  next_cursor: 7n,
});
const PARKED_DEPOSITS_OVERFLOW = wire({
  rows: [{ deposit: AGREED, cause: "balance_overflow", parked_height: 52n }],
  next_cursor: null,
});
const PARKED_DEPOSITS = wire({
  rows: [
    { deposit: AGREED, cause: "over_per_receipt_max", parked_height: 51n },
  ],
  next_cursor: new Uint8Array([0xde, 0xad]),
});

describe("queryBridgeStatus", () => {
  it("decodes the paused bridge", async () => {
    serve(BRIDGE_STATUS);
    expect(await client().queryBridgeStatus()).toBe("Paused");
  });

  it("decodes the backlog alert", async () => {
    serve(BRIDGE_STATUS_BACKLOG);
    expect(await client().queryBridgeStatus()).toBe("WithdrawalBacklog");
  });
});

describe("queryBridgePayoutConfig", () => {
  it("decodes the governed vault and rent wallet", async () => {
    serve(BRIDGE_PAYOUT_CONFIG);
    expect(await client().queryBridgePayoutConfig()).toEqual({
      payoutMultisig: new Uint8Array(32).fill(0xb2),
      opsWallet: new Uint8Array(32).fill(0xb3),
    });
  });

  it("reads null while the quorum has not set one", async () => {
    serve(BRIDGE_PAYOUT_CONFIG_UNSET);
    expect(await client().queryBridgePayoutConfig()).toBeNull();
  });
});

describe("queryWithdrawalPolicy", () => {
  it("decodes the default policy DevNet serves", async () => {
    // The `data` of a DevNet response, base64-decoded.
    serve(
      "83b96d696e5f7769746864726177616c5f6d6963726f5f75736463ce000f4240ae6665655f6d6963726f5f75736463ce000f4240aa69735f64656661756c74c3",
    );
    expect(await client().queryWithdrawalPolicy()).toEqual({
      minWithdrawalMicroUsdc: 1_000_000n,
      feeMicroUsdc: 1_000_000n,
      isDefault: true,
    });
    expect(vi.mocked(globalThis.fetch).mock.calls[0]?.[0]).toBe(
      "http://g/v2/bridge/withdrawal-policy",
    );
  });

  it("keeps the minimum and the fee apart, both exact past 2^53", async () => {
    serve(
      wire({
        min_withdrawal_micro_usdc: 2n ** 64n - 1n,
        fee_micro_usdc: 2n ** 53n + 1n,
        is_default: false,
      }),
    );
    expect(await client().queryWithdrawalPolicy()).toEqual({
      minWithdrawalMicroUsdc: 2n ** 64n - 1n,
      feeMicroUsdc: 2n ** 53n + 1n,
      isDefault: false,
    });
  });

  it("refuses a policy without its fee", async () => {
    serve(wire({ min_withdrawal_micro_usdc: 1_000_000n, is_default: true }));
    await expect(client().queryWithdrawalPolicy()).rejects.toThrow(
      "fee_micro_usdc",
    );
  });

  it("throws on a node that predates the read", async () => {
    globalThis.fetch = vi.fn(async () =>
      Response.json({ error: "not found" }, { status: 404 }),
    ) as unknown as typeof fetch;
    await expect(client().queryWithdrawalPolicy()).rejects.toMatchObject({
      status: 404,
    });
  });
});

describe("queryValidators", () => {
  it("decodes the recorded set", async () => {
    const address = new Uint8Array(20).fill(0xab);
    address[0] = 0x02;
    serve(
      wire([
        {
          address,
          scheme: 2,
          key: new Uint8Array(1952).fill(0x07),
          power: 10,
        },
      ]),
    );
    expect(await client().queryValidators()).toEqual([
      {
        address,
        scheme: KeyScheme.MlDsa65,
        key: new Uint8Array(1952).fill(0x07),
        power: 10n,
      },
    ]);
  });

  it("reads null on a chain with no recorded set", async () => {
    serve(wire(null));
    expect(await client().queryValidators()).toBeNull();
  });

  it("refuses an unknown key scheme", async () => {
    serve(
      wire([
        {
          address: new Uint8Array(20),
          scheme: 9,
          key: new Uint8Array(32),
          power: 10,
        },
      ]),
    );
    await expect(client().queryValidators()).rejects.toThrow(/scheme/);
  });
});

describe("queryBridgeRegistry", () => {
  it("decodes the roster of operator keys", async () => {
    serve(BRIDGE_REGISTRY);
    expect(await client().queryBridgeRegistry()).toEqual({
      deploymentId: new Uint8Array(32).fill(0xa1),
      epoch: 3n,
      threshold: 2,
      members: [
        { key: new Uint8Array(32).fill(0x11) },
        { key: new Uint8Array(32).fill(0x22) },
      ],
    });
  });
});

describe("queryPendingWithdrawals", () => {
  it("decodes one page with the recorded payout and both verdicts", async () => {
    serve(wire(PENDING_WITHDRAWALS_VIEW));
    expect(await client().queryPendingWithdrawals()).toEqual({
      rows: [
        {
          withdrawal: {
            id: 103n,
            owner: new Uint8Array(20).fill(0xab),
            amount: 5_000_000n,
            solanaDestination: new Uint8Array(32).fill(0xcd),
            status: "Pending",
            requestHeight: 42n,
            quarantined: false,
          },
          payout: {
            recorder: new Uint8Array(32).fill(0x11),
            vault: new Uint8Array(32).fill(0xa2),
            squadsTransactionIndex: 7,
            registryEpoch: 3n,
            recordedAtMs: 1_700_000_000_000n,
          },
          votes: [
            {
              voter: new Uint8Array(32).fill(0x11),
              signature: new Uint8Array(64).fill(0x77),
              registryEpoch: 3n,
              verdict: "Paid",
              vault: new Uint8Array(32).fill(0xa2),
              squadsTransactionIndex: 7,
              signedAtMs: 1_700_000_000_123n,
            },
            {
              voter: new Uint8Array(32).fill(0x22),
              signature: new Uint8Array(64).fill(0x88),
              registryEpoch: 3n,
              verdict: "Dead",
              vault: new Uint8Array(32).fill(0xa2),
              squadsTransactionIndex: 7,
              signedAtMs: 1_700_000_000_123n,
            },
          ],
          clearedPayouts: [
            { vault: new Uint8Array(32).fill(0xa2), squadsTransactionIndex: 6 },
          ],
        },
      ],
      nextCursor: 104n,
    });
  });

  it("surfaces a quarantined withdrawal", async () => {
    serve(PENDING_WITHDRAWALS_QUARANTINED);
    const page = await client().queryPendingWithdrawals();
    expect(page.rows[0].withdrawal.quarantined).toBe(true);
    expect(page.rows[0].payout).toBeUndefined();
    // A view without cleared_payouts reads as none cleared.
    expect(page.rows[0].clearedPayouts).toEqual([]);
  });

  it("rejects a null cleared payout list", async () => {
    serve(
      wire({
        ...PENDING_WITHDRAWALS_VIEW,
        rows: [{ ...PENDING_WITHDRAWALS_VIEW.rows[0], cleared_payouts: null }],
      }),
    );
    await expect(client().queryPendingWithdrawals()).rejects.toThrow();
  });

  it("decodes the exhausted page", async () => {
    serve(PENDING_WITHDRAWALS_EXHAUSTED);
    expect(await client().queryPendingWithdrawals()).toEqual({
      rows: [],
      nextCursor: null,
    });
  });
});

describe("queryPendingDeposits", () => {
  it("decodes one page and returns the cursor in the route's form", async () => {
    serve(PENDING_DEPOSITS);
    expect(await client().queryPendingDeposits()).toEqual({
      rows: [
        {
          solanaTxSig: new Uint8Array(64).fill(0x99),
          locator: { topIndex: 2, innerIndex: 5 },
          votes: [
            {
              voter: new Uint8Array(32).fill(0x11),
              registryEpoch: 3n,
              owner: new Uint8Array(20).fill(0x66),
              amountMicroUsdc: 1_000_000n,
              signedAtMs: 1_700_000_000_456n,
              signature: new Uint8Array(64).fill(0x77),
            },
          ],
        },
      ],
      // The last scanned identity: the transfer signature, then the top
      // index (0x0002) and an absent inner index (0xFFFF), big-endian.
      nextCursor: "99".repeat(64) + "0002ffff",
    });
  });

  it("decodes the exhausted page", async () => {
    serve(PENDING_DEPOSITS_EXHAUSTED);
    expect(await client().queryPendingDeposits()).toEqual({
      rows: [],
      nextCursor: null,
    });
  });
});

describe("queryAgreedDeposits and queryParkedDeposits", () => {
  const agreed = {
    owner: new Uint8Array(20).fill(0x66),
    amountMicroUsdc: 20_000_000_000n,
    solanaTxSig: new Uint8Array(64).fill(0x99),
    locator: null,
    registryEpoch: 3n,
    agreedHeight: 50n,
    agreedAtMs: 1_700_000_000_000n,
  };

  it("decodes the credit queue", async () => {
    serve(AGREED_DEPOSITS);
    expect(await client().queryAgreedDeposits()).toEqual({
      rows: [{ sequence: 7n, deposit: agreed }],
      nextCursor: 7n,
    });
  });

  it("decodes a positional agreed-deposit page", async () => {
    serve(wire([[], null]));
    await expect(client().queryAgreedDeposits()).resolves.toEqual({
      rows: [],
      nextCursor: null,
    });
  });

  it("decodes a parked deposit with its cause and a hex cursor", async () => {
    serve(PARKED_DEPOSITS);
    expect(await client().queryParkedDeposits()).toEqual({
      rows: [
        { deposit: agreed, cause: "OverPerReceiptMax", parkedHeight: 51n },
      ],
      nextCursor: "dead",
    });
  });

  it("decodes a deposit parked because the balance cannot hold it", async () => {
    serve(PARKED_DEPOSITS_OVERFLOW);
    expect(await client().queryParkedDeposits()).toEqual({
      rows: [{ deposit: agreed, cause: "BalanceOverflow", parkedHeight: 52n }],
      nextCursor: null,
    });
  });
});

describe("depositCursorHex", () => {
  it.each(DEPOSIT_CURSOR_VECTORS)(
    "encodes the shared vector $name",
    ({ signature_hex, top_index, inner_index, cursor_hex }) => {
      expect(
        depositCursorHex(hexToBytes(signature_hex), {
          topIndex: top_index,
          innerIndex: inner_index,
        }),
      ).toBe(cursor_hex);
    },
  );

  it("refuses an index outside u16 instead of wrapping it", () => {
    const sig = new Uint8Array(64);
    expect(() =>
      depositCursorHex(sig, { topIndex: 65536, innerIndex: null }),
    ).toThrow(/u16/);
    expect(() =>
      depositCursorHex(sig, { topIndex: 0, innerIndex: -1 }),
    ).toThrow(/u16/);
    expect(() =>
      depositCursorHex(sig, { topIndex: 2, innerIndex: 1.5 }),
    ).toThrow(/u16/);
  });

  it("refuses a signature of another length", () => {
    const sig = Uint8Array.from({ length: 64 }, (_, i) => i + 16);
    expect(() =>
      depositCursorHex(sig.subarray(1), { topIndex: 2, innerIndex: null }),
    ).toThrow(/64 bytes/);
  });
});
