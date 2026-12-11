import { readFileSync } from "node:fs";
import { decode, encode } from "@msgpack/msgpack";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { ExchangeClient, ready } from "./index.js";
import type { ExchangeHttpTransport } from "./http-transport.js";

const holder = "ab".repeat(20);
const unset = "cd".repeat(20);
const selection = { markets: [1], owners: [unset, holder.toUpperCase()] };
const fixture = Buffer.from(
  readFileSync(
    new URL("../conformance/financial-state-v2.hex", import.meta.url),
    "utf8",
  ).trim(),
  "hex",
);
const raw = () => decode(fixture, { useBigInt64: true }) as Record<string, any>;
const packed = (value: unknown) => encode(value, { useBigInt64: true });

function clientFor(bytes: Uint8Array = fixture, response?: unknown) {
  const transport = vi.fn<ExchangeHttpTransport>(
    async () =>
      new Response(
        JSON.stringify(
          response ?? { data: Buffer.from(bytes).toString("base64") },
        ),
      ),
  );
  return {
    client: new ExchangeClient({
      gatewayUrl: "https://gateway.example",
      httpTransport: transport,
    }),
    transport,
  };
}
beforeAll(ready);

describe("financial state v2", () => {
  it("reads the gateway v2 route and decodes the proof-wire fixture", async () => {
    const { client, transport } = clientFor();
    const state = await client.queryFinancialStateV2(selection);
    expect(transport).toHaveBeenCalledTimes(1);
    expect(transport.mock.calls[0][0]).toBe(
      `https://gateway.example/v2/financial/state?markets=1&owners=${holder},${unset}`,
    );
    expect(transport.mock.calls[0][1]?.method ?? "GET").toBe("GET");
    expect(state).toEqual({
      format: 3,
      finalizedHeight: 42n,
      finalizedTimeMs: 1_765_000_000_000n,
      accounts: [
        {
          owner: holder,
          balance: 1_000_000n,
          feesAccrued: -25n,
          feeOverride: { takerFeeBps: 5, makerFeeBps: null },
          rollingVolume: {
            lastUpdateMs: 1_764_999_000_000n,
            volumeMicroUsdc: 9_000_000n,
          },
          positions: [
            {
              market: 1,
              side: "buy",
              size: 3n,
              entryPrice: 66_750_000_000n,
              entryCost: 200_250_000_000n,
              pendingFunding: -12n,
            },
          ],
          feeOverrideSeq: { reported: true, seq: 1_765_000_000_001n },
        },
        {
          owner: unset,
          balance: null,
          feesAccrued: null,
          feeOverride: null,
          rollingVolume: null,
          positions: [],
          feeOverrideSeq: { reported: true, seq: null },
        },
      ],
      markets: [
        {
          market: 1,
          poolId: 0,
          szDecimals: 3,
          makerFeeBps: 2,
          takerFeeBps: 5,
          feeTiers: [
            {
              min30dVolumeMicroUsdc: 1_000_000_000n,
              makerFeeTenthBps: -5,
              takerFeeTenthBps: 40,
            },
          ],
          fundingIntervalMs: 3_600_000n,
          maxFundingRateBps: 100,
          cumulativeFunding: -7n,
          fundingRateBps: 1n,
          lastFundingTimeMs: 1_764_999_600_000n,
          markPriceEwma: 66_800_000_000n,
          fundingRate: 12_345n,
        },
      ],
      feePoolBalance: 25n,
      insurancePools: [{ poolId: 0, balance: -2n }],
    });
  });

  it("keeps the full unsigned 64-bit seq exact", async () => {
    const value = raw();
    value.accounts[0].fee_override_seq = 2n ** 64n - 1n;
    const state = await clientFor(packed(value)).client.queryFinancialStateV2(
      selection,
    );
    expect(state.accounts[0].feeOverrideSeq).toEqual({
      reported: true,
      seq: 2n ** 64n - 1n,
    });
  });

  it("reports no seq when an older node omits it", async () => {
    const value = raw();
    for (const account of value.accounts) delete account.fee_override_seq;
    const state = await clientFor(packed(value)).client.queryFinancialStateV2(
      selection,
    );
    for (const account of state.accounts) {
      expect(account.feeOverrideSeq).toEqual({ reported: false });
    }
    expect(state.accounts[0].balance).toBe(1_000_000n);
  });

  it("refuses a read that reports the seq for only some accounts", async () => {
    const value = raw();
    delete value.accounts[1].fee_override_seq;
    await expect(
      clientFor(packed(value)).client.queryFinancialStateV2(selection),
    ).rejects.toThrow(/only some accounts/);
  });

  it.each([-1n, "1"])("refuses a malformed seq %s", async (seq) => {
    const value = raw();
    value.accounts[0].fee_override_seq = seq;
    await expect(
      clientFor(packed(value)).client.queryFinancialStateV2(selection),
    ).rejects.toThrow();
  });

  it("refuses a positional v1 snapshot", async () => {
    await expect(
      clientFor(
        packed([3, 42, 1, [], [], null, []]),
      ).client.queryFinancialStateV2(selection),
    ).rejects.toThrow(/map/);
  });

  it("refuses a read for another selection", async () => {
    const { client } = clientFor();
    await expect(
      client.queryFinancialStateV2({ markets: [1], owners: [holder] }),
    ).rejects.toThrow(/account coverage/);
    await expect(
      client.queryFinancialStateV2({ markets: [2], owners: [holder, unset] }),
    ).rejects.toThrow(/market coverage/);
  });

  it("refuses a bad selection before any request", async () => {
    const { client, transport } = clientFor();
    await expect(
      client.queryFinancialStateV2({ markets: [1, 1], owners: [holder] }),
    ).rejects.toThrow(/selection/);
    expect(transport).not.toHaveBeenCalled();
  });

  it("surfaces a node refusal instead of decoding it", async () => {
    const { client } = clientFor(fixture, { error: "v2 serves no witness" });
    await expect(client.queryFinancialStateV2(selection)).rejects.toThrow(
      /v2 serves no witness/,
    );
  });
});
