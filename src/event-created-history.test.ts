import { describe, expect, it, vi } from "vitest";
import { queryEventsCreated } from "./index.js";
import { GatewayHttpError } from "./errors.js";

const created = (
  eventId: unknown,
  payload: Record<string, unknown> = {},
  blockTime = "2026-12-10T05:24:56.709631Z",
) => ({
  event_id: 4680542,
  block_height: 24678047,
  block_time: blockTime,
  tx_hash: "ab",
  event_type: "event_created",
  signer: "",
  payload: {
    event_id: eventId,
    question: "Will BTC be above $60,000?",
    description: "",
    rules: "",
    eby_market: "4000",
    resolution_window_ms: "86400000",
    settlement_ms: "1801076400000",
    ...payload,
  },
});

const serve = (...pages: unknown[]) =>
  vi.fn(async () => new Response(JSON.stringify(pages.shift())));

const read = (fetch: typeof globalThis.fetch, maxPages?: number) =>
  queryEventsCreated("https://gateway.test/", { fetch, maxPages });

describe("queryEventsCreated", () => {
  it("returns the text an event was created with", async () => {
    const transport = serve({
      admin_events: [
        created("40", { description: "Fed meeting.", rules: "Yes if raised." }),
      ],
      next_cursor: "",
    });
    await expect(read(transport)).resolves.toEqual([
      {
        eventId: 40,
        question: "Will BTC be above $60,000?",
        description: "Fed meeting.",
        rules: "Yes if raised.",
        blockTimeMs: Date.UTC(2026, 11, 10, 5, 24, 56, 709),
      },
    ]);
    const [input, init] = transport.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ];
    expect(input).toBe(
      "https://gateway.test/v1/history/admin-events?event_type=event_created&limit=1000",
    );
    expect(init.method).toBe("GET");
  });

  it("follows next_cursor to the end and keeps both records of a reused id", async () => {
    const transport = serve(
      { admin_events: [created("1", { rules: "new" })], next_cursor: "c1" },
      { admin_events: [created("1", { rules: "old" })], next_cursor: "" },
    );
    const records = await read(transport);
    expect(records.map((r) => r.rules)).toEqual(["new", "old"]);
    const [second] = transport.mock.calls[1] as unknown as [string];
    expect(new URL(second).searchParams.get("cursor")).toBe("c1");
  });

  it("tells empty rules from a record that carries none", async () => {
    const [empty, missing, wrongType] = await read(
      serve({
        admin_events: [
          created("1"),
          created("2", { rules: undefined }),
          created("3", { rules: 7 }),
        ],
        next_cursor: "",
      }),
    );
    expect(empty.rules).toBe("");
    expect(missing).not.toHaveProperty("rules");
    expect(wrongType).not.toHaveProperty("rules");
  });

  it("leaves out unusable records without failing the others", async () => {
    const records = await read(
      serve({
        admin_events: [
          null,
          { ...created("1"), event_type: "event_voided" },
          { ...created("2"), payload: null },
          created(undefined),
          created(""),
          created("-1"),
          created("4294967296"),
          created("5", { question: undefined }),
          created("6", {}, "not a time"),
          created("4294967295"),
        ],
        next_cursor: "",
      }),
    );
    expect(records.map((r) => r.eventId)).toEqual([4294967295]);
  });

  it("throws on an HTTP error or a malformed page", async () => {
    await expect(
      read(vi.fn(async () => new Response("{}", { status: 502 }))),
    ).rejects.toBeInstanceOf(GatewayHttpError);
    await expect(
      read(vi.fn(async () => new Response("<html>"))),
    ).rejects.toMatchObject({ kind: "malformed", field: "body" });
    await expect(
      read(serve({ admin_events: [created("1", {}, "bad")], next_cursor: "" })),
    ).rejects.toMatchObject({ kind: "malformed", field: "admin_events" });
    await expect(read(serve({ next_cursor: "" }))).rejects.toMatchObject({
      kind: "malformed",
      field: "admin_events",
    });
    for (const next_cursor of [undefined, null, 7])
      await expect(
        read(serve({ admin_events: [], next_cursor })),
      ).rejects.toMatchObject({ kind: "malformed", field: "next_cursor" });
  });

  it("stops on a repeated cursor and after maxPages", async () => {
    const page = (next_cursor: string) => ({ admin_events: [], next_cursor });
    await expect(
      read(serve(page("c1"), page("c2"), page("c1"))),
    ).rejects.toThrow("cursor repeated");
    const transport = serve(page("c1"), page("c2"), page("c3"));
    await expect(read(transport, 2)).rejects.toMatchObject({
      kind: "limit",
      field: "next_cursor",
    });
    expect(transport).toHaveBeenCalledTimes(2);
    await expect(read(transport, 0)).rejects.toMatchObject({
      kind: "configuration",
      field: "maxPages",
    });
  });

  it("rejects an already-aborted signal before calling fetch", async () => {
    const transport = serve();
    const reason = new Error("caller gave up");
    await expect(
      queryEventsCreated("https://gateway.test", {
        fetch: transport,
        signal: AbortSignal.abort(reason),
      }),
    ).rejects.toBe(reason);
    expect(transport).not.toHaveBeenCalled();
  });
});
