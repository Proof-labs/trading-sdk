import { GatewayHttpError, GatewayReadError } from "./errors.js";

/** Pages of 1000 `event_created` records read before giving up. */
const DEFAULT_MAX_PAGES = 100;
const PAGE_SIZE = 1000;

/** The text an event was created with, from its indexed `event_created`
 * record. The event reads (`GET /v1/events`, `/v1/event/{id}`) do not carry
 * `description` or `rules`. */
export interface EventCreatedRecord {
  eventId: number;
  question: string;
  /** Absent when the record carries no such text; `""` when the event was
   *  created with an empty one. */
  description?: string;
  /** Absent when the record carries no such text; `""` when the event was
   *  created with an empty one. */
  rules?: string;
  /** Block time of the creation, epoch milliseconds. It equals the event's
   *  `createdMs`, so together with `eventId` it names one event. */
  blockTimeMs: number;
}

export interface EventCreatedQueryOptions {
  signal?: AbortSignal;
  fetch?: typeof globalThis.fetch;
  /** Admin-events pages read before the walk fails with a `limit`
   *  `GatewayReadError`; default 100 (100,000 events). */
  maxPages?: number;
}

/** Every indexed `event_created` record, in the order the gateway serves
 * them. Walks `GET /v1/history/admin-events?event_type=event_created` pages
 * via `next_cursor` to the end of history, one request per 1000 events. The
 * route cannot filter by event, so read once and keep the result rather than
 * calling this per event.
 *
 * One event id can appear more than once: a chain reset reuses ids and history
 * may still hold the earlier chain's records. Match a record to an event by
 * `eventId` and by `blockTimeMs`, which equals the event's `createdMs`. A
 * question can repeat across chains too, so it does not tell them apart.
 *
 * A record without a usable id, question or block time is left out, so one bad
 * record does not fail the read. When a non-empty page has no usable record at
 * all, the read fails with a `malformed` `GatewayReadError`, as does a page
 * that is not JSON. */
export async function queryEventsCreated(
  gatewayUrl: string,
  options: EventCreatedQueryOptions = {},
): Promise<EventCreatedRecord[]> {
  const { signal } = options;
  const maxPages = options.maxPages ?? DEFAULT_MAX_PAGES;
  if (!Number.isSafeInteger(maxPages) || maxPages < 1) {
    throw new GatewayReadError(
      "configuration",
      "maxPages",
      "Invalid maxPages: must be a positive integer",
    );
  }
  const base = `${gatewayUrl.replace(/\/+$/, "")}/v1/history/admin-events`;
  const records: EventCreatedRecord[] = [];
  const seen = new Set<string>();
  let cursor = "";
  for (let pageIndex = 0; ; pageIndex++) {
    if (pageIndex >= maxPages)
      throw new GatewayReadError(
        "limit",
        "next_cursor",
        `admin-events history holds more than ${maxPages} pages`,
      );
    signal?.throwIfAborted();
    const params = new URLSearchParams({
      event_type: "event_created",
      limit: String(PAGE_SIZE),
    });
    if (cursor) params.set("cursor", cursor);
    const response = await (options.fetch ?? globalThis.fetch)(
      `${base}?${params}`,
      { method: "GET", signal },
    );
    if (!response.ok) throw new GatewayHttpError(response.status, response);
    const page = await readJson(response);
    signal?.throwIfAborted();
    if (!isRecord(page) || !Array.isArray(page.admin_events))
      throw new GatewayReadError(
        "malformed",
        "admin_events",
        "Invalid admin-events page",
      );
    const next = page.next_cursor;
    if (typeof next !== "string")
      throw new GatewayReadError(
        "malformed",
        "next_cursor",
        "Invalid admin-events page: next_cursor is not a string",
      );
    const decoded = page.admin_events
      .map(decodeEventCreated)
      .filter((record) => record !== null);
    if (page.admin_events.length > 0 && decoded.length === 0)
      throw new GatewayReadError(
        "malformed",
        "admin_events",
        "Invalid admin-events page: no usable event_created record",
      );
    records.push(...decoded);
    if (next === "") return records;
    if (seen.has(next))
      throw new GatewayReadError(
        "limit",
        "next_cursor",
        "admin-events cursor repeated",
      );
    seen.add(next);
    cursor = next;
  }
}

async function readJson(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    throw new GatewayReadError(
      "malformed",
      "body",
      "Invalid admin-events page: not JSON",
      { cause: error },
    );
  }
}

function decodeEventCreated(row: unknown): EventCreatedRecord | null {
  if (!isRecord(row) || row.event_type !== "event_created") return null;
  const { payload } = row;
  if (!isRecord(payload) || typeof payload.question !== "string") return null;
  const id = String(payload.event_id);
  const eventId = /^(?:0|[1-9][0-9]{0,9})$/.test(id) ? Number(id) : NaN;
  const blockTimeMs =
    typeof row.block_time === "string" ? Date.parse(row.block_time) : NaN;
  if (!(eventId <= 0xffff_ffff) || !Number.isFinite(blockTimeMs)) return null;
  return {
    eventId,
    question: payload.question,
    ...(typeof payload.description === "string" && {
      description: payload.description,
    }),
    ...(typeof payload.rules === "string" && { rules: payload.rules }),
    blockTimeMs,
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
