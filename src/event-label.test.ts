// Every row of the spec's two "Resulting labels" tables.

import { describe, it, expect } from "vitest";

import {
  EVENT_LABEL_TABLES,
  checkEventQuestion,
  deriveEventLabel,
  deriveEventLabelWithTables,
  disambiguateEventLabels,
  eventLabelRefusalMessage,
  type EventLabelRefusal,
  type EventLabelRule,
  type EventLabelTables,
} from "./event-label.js";

// Fixed so the `'YY` suffix does not drift.
const TODAY = new Date("2026-12-02T09:30:00Z");

const TICKERS: Record<number, string> = { 1: "BTC", 3: "SOL", 9: "HYPE" };
const tickerOf = (market: number) => TICKERS[market];

const ms = (iso: string) => BigInt(Date.parse(iso));

/** id, question, settlement, rule, attached underlyings, label. */
const DEVNET: [
  number,
  string,
  string,
  EventLabelRule | null,
  number[],
  string,
][] = [
  [
    1,
    "Will BTC be above $100,000 at the end of Q4 2026?",
    "2027-01-01T00:00:00.000Z",
    null,
    [1, 3],
    "BTC|>100K|DEC31",
  ],
  [
    2,
    "Will BTC be at or above $84,078.455 at resolution after September 30, 2026, 07:42 UTC?",
    "2026-09-30T07:42:00.000Z",
    {
      kind: "MarketOracle",
      market: 1,
      strikePrice: 84078455000n,
      comparison: "GreaterThanOrEqual",
    },
    [],
    "BTC|>=84.08K|SEP30",
  ],
  [
    3,
    "Will BTC be at or below $83,469.995 at resolution after October 2, 2026, 03:02:14 UTC?",
    "2026-10-02T03:02:14.000Z",
    {
      kind: "MarketOracle",
      market: 1,
      strikePrice: 83469995000n,
      comparison: "LessThanOrEqual",
    },
    [],
    "BTC|<=83.47K|OCT2",
  ],
  [
    4,
    "Will BTC be above $83,438.785 (its October 12, 2026, 11:00 UTC price) at resolution after October 13, 2026, 11:00 UTC?",
    "2026-10-13T11:00:00.000Z",
    {
      kind: "MarketOracle",
      market: 1,
      strikePrice: 83438785000n,
      comparison: "GreaterThan",
    },
    [3],
    "BTC|>83.44K|OCT13",
  ],
  [
    5,
    "Will BTC be above $83,400 at resolution after October 15, 2026, 11:00 UTC?",
    "2026-10-15T11:00:00.000Z",
    {
      kind: "MarketOracle",
      market: 1,
      strikePrice: 83400000000n,
      comparison: "GreaterThan",
    },
    [3],
    "BTC|>83.4K|OCT15",
  ],
  [
    6,
    "Will BTC be above $81,100 at resolution after October 16, 2026, 11:00 UTC?",
    "2026-10-16T11:00:00.000Z",
    {
      kind: "MarketOracle",
      market: 1,
      strikePrice: 81100000000n,
      comparison: "GreaterThan",
    },
    [3],
    "BTC|>81.1K|OCT16",
  ],
  [
    7,
    "Will BTC be above $82,200 at resolution after October 17, 2026, 11:00 UTC?",
    "2026-10-17T11:00:00.000Z",
    {
      kind: "MarketOracle",
      market: 1,
      strikePrice: 82200000000n,
      comparison: "GreaterThan",
    },
    [3],
    "BTC|>82.2K|OCT17",
  ],
  [
    8,
    "Will BTC be above $81,500 at resolution after October 18, 2026, 11:00 UTC?",
    "2026-10-18T11:00:00.000Z",
    {
      kind: "MarketOracle",
      market: 1,
      strikePrice: 81500000000n,
      comparison: "GreaterThan",
    },
    [3],
    "BTC|>81.5K|OCT18",
  ],
  [
    9,
    "Will BTC be above $81,900 at resolution after October 19, 2026, 11:00 UTC?",
    "2026-10-19T11:00:00.000Z",
    {
      kind: "MarketOracle",
      market: 1,
      strikePrice: 81900000000n,
      comparison: "GreaterThan",
    },
    [3],
    "BTC|>81.9K|OCT19",
  ],
  [
    10,
    "Will BTC be above $82,800 at resolution after October 20, 2026, 11:00 UTC?",
    "2026-10-20T11:00:00.000Z",
    {
      kind: "MarketOracle",
      market: 1,
      strikePrice: 82800000000n,
      comparison: "GreaterThan",
    },
    [3],
    "BTC|>82.8K|OCT20",
  ],
  [
    11,
    "Will BTC be above $81,450 at resolution after October 21, 2026, 11:00 UTC?",
    "2026-10-21T11:00:00.000Z",
    {
      kind: "MarketOracle",
      market: 1,
      strikePrice: 81450000000n,
      comparison: "GreaterThan",
    },
    [3],
    "BTC|>81.45K|OCT21",
  ],
  [
    12,
    "Will BTC be above $83,350 at resolution after October 22, 2026, 11:00 UTC?",
    "2026-10-22T11:00:00.000Z",
    {
      kind: "MarketOracle",
      market: 1,
      strikePrice: 83350000000n,
      comparison: "GreaterThan",
    },
    [3],
    "BTC|>83.35K|OCT22",
  ],
  [
    13,
    "Will BTC be above $81,750 at resolution after October 23, 2026, 11:00 UTC?",
    "2026-10-23T11:00:00.000Z",
    {
      kind: "MarketOracle",
      market: 1,
      strikePrice: 81750000000n,
      comparison: "GreaterThan",
    },
    [3],
    "BTC|>81.75K|OCT23",
  ],
  [
    14,
    "Will BTC be above $81,600 at resolution",
    "2026-10-24T11:00:00.000Z",
    {
      kind: "MarketOracle",
      market: 1,
      strikePrice: 81600000000n,
      comparison: "GreaterThan",
    },
    [3],
    "BTC|>81.6K|OCT24",
  ],
  [
    15,
    "Will BTC be above $80,450 at resolution after October 25, 2026, 11:00 UTC?",
    "2026-10-25T11:00:00.000Z",
    {
      kind: "MarketOracle",
      market: 1,
      strikePrice: 80450000000n,
      comparison: "GreaterThan",
    },
    [3],
    "BTC|>80.45K|OCT25",
  ],
  [
    16,
    "Will BTC be above $80,400 at resolution after October 26, 2026, 11:00 UTC?",
    "2026-10-26T11:00:00.000Z",
    {
      kind: "MarketOracle",
      market: 1,
      strikePrice: 80400000000n,
      comparison: "GreaterThan",
    },
    [],
    "BTC|>80.4K|OCT26",
  ],
  [
    17,
    "Will BTC be above $80,200 at resolution after October 27, 2026, 11:00 UTC?",
    "2026-10-27T11:00:00.000Z",
    {
      kind: "MarketOracle",
      market: 1,
      strikePrice: 80200000000n,
      comparison: "GreaterThan",
    },
    [3],
    "BTC|>80.2K|OCT27",
  ],
  [
    18,
    "Will BTC be above $79,600 at resolution after October 28, 2026, 11:00 UTC?",
    "2026-10-28T11:00:00.000Z",
    {
      kind: "MarketOracle",
      market: 1,
      strikePrice: 79600000000n,
      comparison: "GreaterThan",
    },
    [3],
    "BTC|>79.6K|OCT28",
  ],
  [
    19,
    "Will BTC be above $81,400 at resolution after October 29, 2026, 11:00 UTC?",
    "2026-10-29T11:00:00.000Z",
    {
      kind: "MarketOracle",
      market: 1,
      strikePrice: 81400000000n,
      comparison: "GreaterThan",
    },
    [3],
    "BTC|>81.4K|OCT29",
  ],
  [
    20,
    "Will BTC be above $80,250 at resolution after October 30, 2026, 11:00 UTC?",
    "2026-10-30T11:00:00.000Z",
    {
      kind: "MarketOracle",
      market: 1,
      strikePrice: 80250000000n,
      comparison: "GreaterThan",
    },
    [],
    "BTC|>80.25K|OCT30",
  ],
  [
    21,
    "Will BTC be above $77,900 at resolution after October 31, 2026, 11:00 UTC?",
    "2026-10-31T11:00:00.000Z",
    {
      kind: "MarketOracle",
      market: 1,
      strikePrice: 77900000000n,
      comparison: "GreaterThan",
    },
    [3],
    "BTC|>77.9K|OCT31",
  ],
  [
    22,
    "Will BTC be above $77,300 at resolution after November 1, 2026, 11:00 UTC?",
    "2026-11-01T11:00:00.000Z",
    {
      kind: "MarketOracle",
      market: 1,
      strikePrice: 77300000000n,
      comparison: "GreaterThan",
    },
    [3],
    "BTC|>77.3K|NOV1",
  ],
  [
    23,
    "Will BTC be above $77,950 at resolution after November 2, 2026, 11:00 UTC?",
    "2026-11-02T11:00:00.000Z",
    {
      kind: "MarketOracle",
      market: 1,
      strikePrice: 77950000000n,
      comparison: "GreaterThan",
    },
    [3],
    "BTC|>77.95K|NOV2",
  ],
  [
    24,
    "Will BTC be above $78,000 at resolution after November 3, 2026, 11:00 UTC?",
    "2026-11-03T11:00:00.000Z",
    {
      kind: "MarketOracle",
      market: 1,
      strikePrice: 78000000000n,
      comparison: "GreaterThan",
    },
    [3],
    "BTC|>78K|NOV3",
  ],
  [
    25,
    "Will BTC be above $76,600 at resolution after November 4, 2026, 11:00 UTC?",
    "2026-11-04T11:00:00.000Z",
    {
      kind: "MarketOracle",
      market: 1,
      strikePrice: 76600000000n,
      comparison: "GreaterThan",
    },
    [3],
    "BTC|>76.6K|NOV4",
  ],
  [
    26,
    "Will BTC be above $78,300 at resolution after November 5, 2026, 11:00 UTC?",
    "2026-11-05T11:00:00.000Z",
    {
      kind: "MarketOracle",
      market: 1,
      strikePrice: 78300000000n,
      comparison: "GreaterThan",
    },
    [3],
    "BTC|>78.3K|NOV5",
  ],
  [
    27,
    "Will BTC be above $80,000 at resolution after November 6, 2026, 11:00 UTC?",
    "2026-11-06T11:00:00.000Z",
    {
      kind: "MarketOracle",
      market: 1,
      strikePrice: 80000000000n,
      comparison: "GreaterThan",
    },
    [3],
    "BTC|>80K|NOV6",
  ],
  [
    28,
    "Will BTC be above $75,600 at resolution after November 7, 2026, 11:00 UTC?",
    "2026-11-07T11:00:00.000Z",
    {
      kind: "MarketOracle",
      market: 1,
      strikePrice: 75600000000n,
      comparison: "GreaterThan",
    },
    [3],
    "BTC|>75.6K|NOV7",
  ],
  [
    29,
    "Will BTC be above $76,000 at resolution after November 8, 2026, 11:00 UTC?",
    "2026-11-08T11:00:00.000Z",
    {
      kind: "MarketOracle",
      market: 1,
      strikePrice: 76000000000n,
      comparison: "GreaterThan",
    },
    [3],
    "BTC|>76K|NOV8",
  ],
  [
    30,
    "Will BTC be above $75,800 at resolution after November 9, 2026, 11:00 UTC?",
    "2026-11-09T11:00:00.000Z",
    {
      kind: "MarketOracle",
      market: 1,
      strikePrice: 75800000000n,
      comparison: "GreaterThan",
    },
    [3],
    "BTC|>75.8K|NOV9",
  ],
  [
    31,
    "Will BTC be above $74,250 at resolution after November 10, 2026, 11:00 UTC?",
    "2026-11-10T11:00:00.000Z",
    {
      kind: "MarketOracle",
      market: 1,
      strikePrice: 74250000000n,
      comparison: "GreaterThan",
    },
    [3],
    "BTC|>74.25K|NOV10",
  ],
  [
    32,
    "Will BTC be above $74,600 at resolution after November 11, 2026, 11:00 UTC?",
    "2026-11-11T11:00:00.000Z",
    {
      kind: "MarketOracle",
      market: 1,
      strikePrice: 74600000000n,
      comparison: "GreaterThan",
    },
    [3],
    "BTC|>74.6K|NOV11",
  ],
  [
    33,
    "Will BTC be above $73,900 at resolution after November 12, 2026, 11:00 UTC?",
    "2026-11-12T11:00:00.000Z",
    {
      kind: "MarketOracle",
      market: 1,
      strikePrice: 73900000000n,
      comparison: "GreaterThan",
    },
    [3],
    "BTC|>73.9K|NOV12",
  ],
  [
    34,
    "Will BTC be above $73,600 at resolution after November 13, 2026, 11:00 UTC?",
    "2026-11-13T11:00:00.000Z",
    {
      kind: "MarketOracle",
      market: 1,
      strikePrice: 73600000000n,
      comparison: "GreaterThan",
    },
    [3],
    "BTC|>73.6K|NOV13",
  ],
  [
    35,
    "Will BTC be above $69,000 at resolution after November 14, 2026, 11:00 UTC?",
    "2026-11-14T11:00:00.000Z",
    {
      kind: "MarketOracle",
      market: 1,
      strikePrice: 69000000000n,
      comparison: "GreaterThan",
    },
    [3],
    "BTC|>69K|NOV14",
  ],
  [
    36,
    "Will the Fed raise its target interest rate at the December 9, 2026 FOMC meeting?",
    "2026-12-09T19:00:00.000Z",
    null,
    [3, 1],
    "FED|HIKE|DEC9",
  ],
  [
    37,
    "Will the S&P 500 close above 7,200 on Dec. 1?",
    "2026-12-01T21:00:00.000Z",
    null,
    [],
    "SPX|>7.2K|DEC1",
  ],
  [
    38,
    "Will the S&P 500 close above 7,200 on Dec. 31?",
    "2026-12-31T21:00:00.000Z",
    null,
    [],
    "SPX|>7.2K|DEC31",
  ],
  [
    39,
    "Will BTC be above $60,000 at 00:00 UTC on January 1, 2027?",
    "2027-01-01T00:00:00.000Z",
    {
      kind: "MarketOracle",
      market: 1,
      strikePrice: 60000000000n,
      comparison: "GreaterThan",
    },
    [],
    "BTC|>60K|JAN1",
  ],
  [
    9000,
    "DevNet drill event: kept open for the liquidation drills until November 2027",
    "2027-11-03T00:00:00.000Z",
    null,
    [6],
    "DevNet drill event: kept open… · NOV3 #9000",
  ],
  [
    9001,
    "DevNet drill event: kept open for the liquidation drills until November 2027",
    "2027-11-03T00:00:00.000Z",
    null,
    [6],
    "DevNet drill event: kept open… · NOV3 #9001",
  ],
  [
    9002,
    "DevNet drill event: kept open for the liquidation drills until November 2027",
    "2027-11-03T00:00:00.000Z",
    null,
    [6],
    "DevNet drill event: kept open… · NOV3 #9002",
  ],
];

describe("event label: the 42 DevNet events", () => {
  const results = DEVNET.map(([eventId, question, settlement, rule, att]) => ({
    eventId,
    ...deriveEventLabel(
      {
        eventId,
        question,
        settlementMs: ms(settlement),
        oracleSource: rule,
        attachedConditionals: att.map((underlyingMarket) => ({
          underlyingMarket,
        })),
      },
      { tickerOf, today: TODAY },
    ),
  }));
  const labels = disambiguateEventLabels(results);

  it("covers all 42 events", () => {
    expect(DEVNET).toHaveLength(42);
  });

  it.each(DEVNET.map((row, i) => [row[0], row[5], i] as const))(
    "event %i → %s",
    (_id, expected, i) => {
      expect(labels[i]).toBe(expected);
    },
  );

  it("gives a structured label to every event but the three drill events", () => {
    const fallback = results.filter((r) => !r.ok).map((r) => r.eventId);
    expect(fallback).toEqual([9000, 9001, 9002]);
  });
});

/** The spec's "Initial tables". */
const SPEC_INITIAL: EventLabelTables = {
  subjects: [
    ["BTC", "BTC"],
    ["Bitcoin", "BTC"],
    ["ETH", "ETH"],
    ["Ethereum", "ETH"],
    ["SOL", "SOL"],
    ["Solana", "SOL"],
    ["the Fed", "FED"],
    ["the S&P 500", "SPX"],
  ],
  verbs: [
    ["raise", "HIKE"],
    ["cut", "CUT"],
    ["hit", "HIT"],
    ["reach", "HIT"],
  ],
  objects: [],
};

const WITH_ENTRIES: EventLabelTables = {
  subjects: [
    ...SPEC_INITIAL.subjects,
    ["gold", "GOLD"],
    ["US CPI inflation", "CPI"],
    ["Jensen Huang", "HUANG"],
    ["Nvidia", "NVDA"],
    ["Trump", "TRUMP"],
    ["China", "CHINA"],
    ["OpenAI", "OPENAI"],
    ["a spot SOL ETF", "SOLETF"],
    ["Tesla", "TSLA"],
  ],
  verbs: [
    ...SPEC_INITIAL.verbs,
    ["be ousted as", "OUT"],
    ["get fired from", "OUT"],
    ["win", "WIN"],
    ["invade", "INVADE"],
    ["release", "SHIP"],
    ["be approved", "APPROVED"],
    ["deliver", "DELIV"],
  ],
  objects: [
    ...SPEC_INITIAL.objects,
    ["the 2028 election", "PRES"],
    ["Taiwan", "TW"],
    ["GPT-6", "GPT6"],
  ],
};

type Expected = string | EventLabelRefusal["kind"];

/** Question, settlement, initial tables, with entries; refusals as kinds. */
const CONSTRUCTED: [string, string, Expected, Expected][] = [
  [
    "Will the Fed cut 25bp at the January 27, 2027 FOMC meeting?",
    "2027-01-27T19:00Z",
    "FED|CUT25|JAN27",
    "FED|CUT25|JAN27",
  ],
  [
    "Will ETH hit $10K by June 30, 2027?",
    "2027-07-01T00:00Z",
    "ETH|HIT10K|JUN30",
    "ETH|HIT10K|JUN30",
  ],
  [
    "Will SOL be below $95.50 on Dec. 20?",
    "2026-12-20T12:00Z",
    "SOL|<95.5|DEC20",
    "SOL|<95.5|DEC20",
  ],
  [
    "Will BTC be above $81,445 on Dec. 31?",
    "2026-12-31T21:00Z",
    "BTC|>81.45K|DEC31",
    "BTC|>81.45K|DEC31",
  ],
  [
    "Will BTC be above $81,445 at 12:00 UTC on Dec. 31?",
    "2026-12-31T12:00Z",
    "BTC|>81.45K|DEC31",
    "BTC|>81.45K|DEC31",
  ],
  [
    "Will BTC be above $100,000 on Dec. 2, 2027?",
    "2027-12-02T21:00Z",
    "BTC|>100K|DEC2",
    "BTC|>100K|DEC2",
  ],
  [
    "Will BTC be above $100,000 on Dec. 3, 2027?",
    "2027-12-03T21:00Z",
    "BTC|>100K|DEC3'27",
    "BTC|>100K|DEC3'27",
  ],
  [
    "Will BTC be above $100,000 on Dec. 2, 2025?",
    "2025-12-02T21:00Z",
    "BTC|>100K|DEC2'25",
    "BTC|>100K|DEC2'25",
  ],
  [
    "Will BTC not be above $100,000 on Dec. 31?",
    "2027-01-01T00:00Z",
    "Negation",
    "Negation",
  ],
  [
    "Will BTC be between $80,000 and $90,000 on Dec. 31?",
    "2027-01-01T00:00Z",
    "BTC|80-90K|JAN1",
    "BTC|80-90K|JAN1",
  ],
  [
    "Will BTC be between $81,450 and $83,350 on Dec. 31?",
    "2027-01-01T00:00Z",
    "BTC|81.45-83.35K|JAN1",
    "BTC|81.45-83.35K|JAN1",
  ],
  [
    "Will BTC be between $950,000 and $1,200,000 by the end of 2027?",
    "2028-01-01T00:00Z",
    "BTC|950K-1.2M|DEC31'27",
    "BTC|950K-1.2M|DEC31'27",
  ],
  [
    "Will the S&P 500 close between 7,000 and 7,500 on Dec. 31?",
    "2026-12-31T21:00Z",
    "SPX|7-7.5K|DEC31",
    "SPX|7-7.5K|DEC31",
  ],
  [
    "Will the Fed cut between 25bp and 50bp at the January 27, 2027 FOMC meeting?",
    "2027-01-27T19:00Z",
    "FED|CUT25-50|JAN27",
    "FED|CUT25-50|JAN27",
  ],
  [
    "Will BTC be between $90,000 and $80,000 on Dec. 31?",
    "2027-01-01T00:00Z",
    "RangeOrder",
    "RangeOrder",
  ],
  [
    "Will BTC be above $100,000 or below $50,000 on Dec. 31?",
    "2027-01-01T00:00Z",
    "Or",
    "Or",
  ],
  [
    "Will gold close above $3,000 on Dec. 31?",
    "2026-12-31T21:00Z",
    "Subject",
    "GOLD|>3K|DEC31",
  ],
  [
    "Will US CPI inflation be above 3% in December 2026?",
    "2027-01-14T13:00Z",
    "Subject",
    "CPI|>3%|JAN14",
  ],
  [
    "Will Jensen Huang be ousted as Nvidia CEO by the end of 2026?",
    "2027-01-01T00:00Z",
    "Subject",
    "HUANG|OUT|DEC31",
  ],
  [
    "Will Jensen Huang get fired from Nvidia by the end of 2026?",
    "2027-01-01T00:00Z",
    "Subject",
    "HUANG|OUT|DEC31",
  ],
  [
    "Will Nvidia fire Jensen Huang by the end of 2026?",
    "2027-01-01T00:00Z",
    "Subject",
    "Predicate",
  ],
  [
    "Will Trump win the 2028 election?",
    "2028-11-08T00:00Z",
    "Subject",
    "TRUMP|WIN-PRES|NOV8'28",
  ],
  [
    "Will China invade Taiwan before 2028?",
    "2028-01-01T00:00Z",
    "Subject",
    "CHINA|INVADE-TW|DEC31'27",
  ],
  [
    "Will OpenAI release GPT-6 by March 31, 2027?",
    "2027-04-01T00:00Z",
    "Subject",
    "OPENAI|SHIP-GPT6|MAR31",
  ],
  [
    "Will a spot SOL ETF be approved by the SEC in 2027?",
    "2028-01-01T00:00Z",
    "Subject",
    "SOLETF|APPROVED|DEC31'27",
  ],
  [
    "Will Tesla deliver more than 2 million vehicles in 2027?",
    "2028-01-05T00:00Z",
    "Subject",
    "TSLA|DELIV>2M|JAN5'28",
  ],
];

function derive(
  tables: EventLabelTables,
  question: string,
  settlement: string,
  eventId = 1,
) {
  return deriveEventLabelWithTables(
    tables,
    { eventId, question, settlementMs: ms(settlement) },
    { tickerOf, today: TODAY },
  );
}

function outcome(r: ReturnType<typeof derive>): Expected {
  return r.ok ? r.label : r.refusal.kind;
}

describe("event label: constructed questions", () => {
  it("has the spec's 26 rows", () => {
    expect(CONSTRUCTED).toHaveLength(26);
  });

  it.each(CONSTRUCTED)(
    "%s [%s] → %s with the initial tables",
    (q, s, initial) => {
      expect(outcome(derive(SPEC_INITIAL, q, s))).toBe(initial);
    },
  );

  it.each(CONSTRUCTED)(
    "%s [%s] → %s, %s with the entries added",
    (q, s, _i, withEntries) => {
      expect(outcome(derive(WITH_ENTRIES, q, s))).toBe(withEntries);
    },
  );

  it("deriveEventLabel ships every entry the spec lists", () => {
    for (const [q, s, , withEntries] of CONSTRUCTED) {
      const r = deriveEventLabel(
        { eventId: 1, question: q, settlementMs: ms(s) },
        { tickerOf, today: TODAY },
      );
      expect(outcome(r)).toBe(withEntries);
    }
  });

  it("the shipped tables start with the spec's initial tables, in order", () => {
    for (const key of ["subjects", "verbs", "objects"] as const) {
      expect(
        EVENT_LABEL_TABLES[key].slice(0, SPEC_INITIAL[key].length),
      ).toEqual(SPEC_INITIAL[key]);
    }
  });

  it("the shipped tables hold every entry the spec lists", () => {
    for (const key of ["subjects", "verbs", "objects"] as const) {
      for (const entry of WITH_ENTRIES[key]) {
        expect(EVENT_LABEL_TABLES[key]).toContainEqual(entry);
      }
    }
  });

  it("adding table entries changes no existing structured label", () => {
    for (const [q, s] of CONSTRUCTED) {
      const before = derive(SPEC_INITIAL, q, s);
      if (before.ok) expect(derive(WITH_ENTRIES, q, s)).toEqual(before);
    }
  });

  it("tells the two same-day BTC questions apart by id (rule 6)", () => {
    const a = derive(SPEC_INITIAL, CONSTRUCTED[3][0], CONSTRUCTED[3][1], 40);
    const b = derive(SPEC_INITIAL, CONSTRUCTED[4][0], CONSTRUCTED[4][1], 41);
    expect(
      disambiguateEventLabels([
        { eventId: 40, label: a.label },
        { eventId: 41, label: b.label },
        { eventId: 42, label: "SPX|>7.2K|DEC31" },
      ]),
    ).toEqual([
      "BTC|>81.45K|DEC31 #40",
      "BTC|>81.45K|DEC31 #41",
      "SPX|>7.2K|DEC31",
    ]);
  });
});

interface ShippedVector {
  /** The table entry the question must match. */
  entry: string;
  question: string;
  settlement: string;
  label: string;
}

/** One vector per shipped verb beyond the spec's initial four. */
const SHIPPED_VERBS: ShippedVector[] = [
  {
    entry: "hike",
    question: "Will the Fed hike 25bp at the January 27, 2027 FOMC meeting?",
    settlement: "2027-01-27T19:00Z",
    label: "FED|HIKE25|JAN27",
  },
  {
    entry: "lower",
    question: "Will the Fed lower rates at the March 17, 2027 FOMC meeting?",
    settlement: "2027-03-17T18:00Z",
    label: "FED|CUT|MAR17",
  },
  {
    entry: "hold",
    question: "Will the Fed hold rates at the January 27, 2027 FOMC meeting?",
    settlement: "2027-01-27T19:00Z",
    label: "FED|HOLD|JAN27",
  },
  {
    entry: "pause",
    question: "Will the Fed pause at the March 17, 2027 FOMC meeting?",
    settlement: "2027-03-17T18:00Z",
    label: "FED|HOLD|MAR17",
  },
  {
    entry: "touch",
    question: "Will BTC touch $150K by June 30, 2027?",
    settlement: "2027-07-01T00:00Z",
    label: "BTC|HIT150K|JUN30",
  },
  {
    entry: "drop to",
    question: "Will BTC drop to $50K by June 30, 2027?",
    settlement: "2027-07-01T00:00Z",
    label: "BTC|DROP50K|JUN30",
  },
  {
    entry: "fall to",
    question: "Will ETH fall to $1,500 by June 30, 2027?",
    settlement: "2027-07-01T00:00Z",
    label: "ETH|DROP1.5K|JUN30",
  },
  {
    entry: "dip to",
    question: "Will SOL dip to $90 by June 30, 2027?",
    settlement: "2027-07-01T00:00Z",
    label: "SOL|DROP90|JUN30",
  },
  {
    entry: "flip",
    question: "Will Ethereum flip Bitcoin by the end of 2027?",
    settlement: "2028-01-01T00:00Z",
    label: "ETH|FLIP|DEC31'27",
  },
  {
    entry: "be ousted as",
    question: "Will Jensen Huang be ousted as Nvidia CEO by the end of 2026?",
    settlement: "2027-01-01T00:00Z",
    label: "HUANG|OUT|DEC31",
  },
  {
    entry: "be fired as",
    question: "Will Huang be fired as Nvidia CEO by the end of 2026?",
    settlement: "2027-01-01T00:00Z",
    label: "HUANG|OUT|DEC31",
  },
  {
    entry: "get fired from",
    question: "Will Jensen Huang get fired from Nvidia by the end of 2026?",
    settlement: "2027-01-01T00:00Z",
    label: "HUANG|OUT|DEC31",
  },
  {
    entry: "resign as",
    question: "Will Huang resign as Nvidia CEO by the end of 2026?",
    settlement: "2027-01-01T00:00Z",
    label: "HUANG|OUT|DEC31",
  },
  {
    entry: "step down as",
    question: "Will Jensen Huang step down as Nvidia CEO by the end of 2026?",
    settlement: "2027-01-01T00:00Z",
    label: "HUANG|OUT|DEC31",
  },
  {
    entry: "win",
    question: "Will Trump win the 2028 election?",
    settlement: "2028-11-08T00:00Z",
    label: "TRUMP|WIN-PRES|NOV8'28",
  },
  {
    entry: "lose",
    question: "Will Trump lose the 2028 election?",
    settlement: "2028-11-08T00:00Z",
    label: "TRUMP|LOSE-PRES|NOV8'28",
  },
  {
    entry: "be elected",
    question: "Will Trump be elected by November 8, 2028?",
    settlement: "2028-11-09T00:00Z",
    label: "TRUMP|ELECTED|NOV9'28",
  },
  {
    entry: "be impeached",
    question: "Will Trump be impeached by the end of 2027?",
    settlement: "2028-01-01T00:00Z",
    label: "TRUMP|IMPEACHED|DEC31'27",
  },
  {
    entry: "release",
    question: "Will OpenAI release GPT-6 by March 31, 2027?",
    settlement: "2027-04-01T00:00Z",
    label: "OPENAI|SHIP-GPT6|MAR31",
  },
  {
    entry: "launch",
    question: "Will OpenAI launch GPT-6 by June 30, 2027?",
    settlement: "2027-07-01T00:00Z",
    label: "OPENAI|SHIP-GPT6|JUN30",
  },
  {
    entry: "ship",
    question: "Will OpenAI ship GPT-6 by the end of 2027?",
    settlement: "2028-01-01T00:00Z",
    label: "OPENAI|SHIP-GPT6|DEC31'27",
  },
  {
    entry: "announce",
    question: "Will Tesla announce a robotaxi by June 30, 2027?",
    settlement: "2027-07-01T00:00Z",
    label: "TSLA|ANNOUNCE|JUN30",
  },
  {
    entry: "be approved",
    question: "Will a spot SOL ETF be approved by June 30, 2027?",
    settlement: "2027-07-01T00:00Z",
    label: "SOLETF|APPROVED|JUN30",
  },
  {
    entry: "approve",
    question: "Will the Fed approve a stablecoin bank by June 30, 2027?",
    settlement: "2027-07-01T00:00Z",
    label: "FED|APPROVE|JUN30",
  },
  {
    entry: "ban",
    question: "Will China ban Bitcoin mining by the end of 2027?",
    settlement: "2028-01-01T00:00Z",
    label: "CHINA|BAN|DEC31'27",
  },
  {
    entry: "pass",
    question: "Will BTC pass $150,000 by June 30, 2027?",
    settlement: "2027-07-01T00:00Z",
    label: "BTC|PASS150K|JUN30",
  },
  {
    entry: "sign",
    question: "Will Trump sign a crypto bill by June 30, 2027?",
    settlement: "2027-07-01T00:00Z",
    label: "TRUMP|SIGN|JUN30",
  },
  {
    entry: "acquire",
    question: "Will Nvidia acquire a chip maker by the end of 2027?",
    settlement: "2028-01-01T00:00Z",
    label: "NVDA|ACQUIRE|DEC31'27",
  },
  {
    entry: "go public",
    question: "Will OpenAI go public by the end of 2027?",
    settlement: "2028-01-01T00:00Z",
    label: "OPENAI|IPO|DEC31'27",
  },
  {
    entry: "list on",
    question: "Will OpenAI list on Nasdaq by the end of 2027?",
    settlement: "2028-01-01T00:00Z",
    label: "OPENAI|LIST|DEC31'27",
  },
  {
    entry: "be listed on",
    question: "Will OpenAI be listed on Nasdaq by the end of 2027?",
    settlement: "2028-01-01T00:00Z",
    label: "OPENAI|LIST|DEC31'27",
  },
  {
    entry: "default on",
    question: "Will China default on its debt by the end of 2027?",
    settlement: "2028-01-01T00:00Z",
    label: "CHINA|DEFAULT|DEC31'27",
  },
  {
    entry: "invade",
    question: "Will China invade Taiwan before 2028?",
    settlement: "2028-01-01T00:00Z",
    label: "CHINA|INVADE-TW|DEC31'27",
  },
  {
    entry: "deliver",
    question: "Will Tesla deliver more than 2 million cars in 2027?",
    settlement: "2028-01-01T00:00Z",
    label: "TSLA|DELIV>2M|DEC31'27",
  },
  {
    entry: "grow",
    question: "Will US CPI inflation grow more than 3% by June 30, 2027?",
    settlement: "2027-07-01T00:00Z",
    label: "CPI|GROW>3%|JUN30",
  },
  {
    entry: "meet",
    question: "Will Trump meet the Pope by June 30, 2027?",
    settlement: "2027-07-01T00:00Z",
    label: "TRUMP|MEET|JUN30",
  },
];

/** `tables` with the code of `entry` in `key` replaced by a marker. */
function marked(key: keyof EventLabelTables, entry: string): EventLabelTables {
  return {
    ...EVENT_LABEL_TABLES,
    [key]: EVENT_LABEL_TABLES[key].map(([text, code]) =>
      text === entry ? [text, "MARKED"] : [text, code],
    ),
  };
}

describe("event label: shipped verbs", () => {
  it.each(SHIPPED_VERBS)("$question → $label", (v) => {
    expect(derive(EVENT_LABEL_TABLES, v.question, v.settlement).label).toBe(
      v.label,
    );
  });

  it.each(SHIPPED_VERBS)("$question matches the verb $entry", (v) => {
    const r = derive(marked("verbs", v.entry), v.question, v.settlement);
    expect(r.label).toContain("|MARKED");
  });

  it("has one vector for every shipped verb beyond the spec's initial ones", () => {
    const shipped = EVENT_LABEL_TABLES.verbs
      .slice(SPEC_INITIAL.verbs.length)
      .map(([v]) => v);
    expect(SHIPPED_VERBS.map((v) => v.entry).sort()).toEqual(shipped.sort());
  });

  it.each([
    "Will BTC drop $50K by June 30, 2027?",
    "Will BTC fall $5,000 by June 30, 2027?",
    "Will SOL dip below $90 by June 30, 2027?",
  ])("%s refuses: the verb needs its `to`", (question) => {
    const r = derive(EVENT_LABEL_TABLES, question, "2027-07-01T00:00Z");
    expect(outcome(r)).toBe("Predicate");
  });
});

describe("event label: shipped subjects and objects", () => {
  it.each(EVENT_LABEL_TABLES.subjects.slice(SPEC_INITIAL.subjects.length))(
    "subject %s is matched by its own entry",
    (entry) => {
      const r = derive(
        marked("subjects", entry),
        `Will ${entry} hit $100 by June 30, 2027?`,
        "2027-07-01T00:00Z",
      );
      expect(r.label).toBe("MARKED|HIT100|JUN30");
    },
  );

  it.each(EVENT_LABEL_TABLES.objects)(
    "object %s is matched by its own entry",
    (entry) => {
      const r = derive(
        marked("objects", entry),
        `Will OpenAI release ${entry} by June 30, 2027?`,
        "2027-07-01T00:00Z",
      );
      expect(r.label).toBe("OPENAI|SHIP-MARKED|JUN30");
    },
  );

  it.each([
    ["Will OpenAI release GPT-6.5 by June 30, 2027?", "OPENAI|SHIP|JUN30"],
    ["Will OpenAI release GPT-6-mini by June 30, 2027?", "OPENAI|SHIP|JUN30"],
  ])("%s does not take the GPT-6 object", (question, label) => {
    expect(
      derive(EVENT_LABEL_TABLES, question, "2027-07-01T00:00Z").label,
    ).toBe(label);
  });
});

describe("event label: tables", () => {
  it.each([
    ["spec initial", SPEC_INITIAL],
    ["shipped", EVENT_LABEL_TABLES],
    ["with entries", WITH_ENTRIES],
  ] as const)("every %s code is one word", (_name, tables) => {
    for (const [, code] of [
      ...tables.subjects,
      ...tables.verbs,
      ...tables.objects,
    ]) {
      expect(code).toMatch(/^[A-Z0-9]+$/);
    }
  });

  it("never gives a negated or `or` question a structured label", () => {
    for (const q of [
      "Will BTC never be above $100,000 on Dec. 31?",
      "Will BTC no longer be above $100,000 on Dec. 31?",
      "Will the Fed fail to cut 25bp at the January 27, 2027 FOMC meeting?",
      "Will ETH hit $10K or $20K by June 30, 2027?",
      "Will BTC be above $100,000 and $120,000 on Dec. 31?",
      "Will the Fed cut 25bp or 50bp at the January 27, 2027 FOMC meeting?",
      "Will the Fed cut 25bp at the January 27, 2027 FOMC meeting? It won’t.",
      "Will BTC be above $80,000 or fall below $50,000 on Dec. 31?",
      "Will ETH hit $10K and reach $20K by June 30, 2027?",
      "Will BTC be above $80,000 or 90,000 on Dec. 31?",
      "Will BTC be above $100,000 or the S&P 500 close below 7,000 on Dec. 31?",
      "Will BTC be above $80,000 or 90000 on Dec. 31?",
      "Will BTC be above $80,000 or below 1000?",
      "Will BTC be above $80,000 and below 20?",
      "Will BTC be above $80,000 or 9000 on Dec. 31?",
      "Will BTC be above $80,000 while ETH is below $2,000 on Dec. 31?",
      "Will the Fed cut .5% on Dec. 31?",
      "Will the Fed cut -25bp on Dec. 31?",
      "Will ETH hit $1e5?",
      "Will the Fed cut between 25bp and 1e5bp at the January 27, 2027 FOMC meeting?",
    ]) {
      expect(derive(WITH_ENTRIES, q, "2026-12-31T21:00Z").ok).toBe(false);
    }
  });
});

describe("event label: oracle rules (decision 5)", () => {
  const base = {
    eventId: 7,
    question:
      "Will the Fed raise its target interest rate at the December 9, 2026 FOMC meeting?",
    settlementMs: ms("2026-12-09T19:00Z"),
  };

  it("labels an UnderlyingPriceVsStrike rule with the attached underlying's ticker", () => {
    const r = deriveEventLabel(
      {
        ...base,
        oracleSource: {
          kind: "UnderlyingPriceVsStrike",
          strikePrice: 150_000_000n,
          comparison: "LessThan",
        },
        attachedConditionals: [{ underlyingMarket: 3 }],
      },
      { tickerOf, today: TODAY },
    );
    expect(r).toEqual({ ok: true, label: "SOL|<150|DEC9" });
  });

  it.each([
    [
      "an UnderlyingPriceVsStrike rule with no attachment",
      {
        kind: "UnderlyingPriceVsStrike",
        strikePrice: 1n,
        comparison: "GreaterThan",
      },
    ],
    [
      "a market with no ticker",
      {
        kind: "MarketOracle",
        market: 99,
        strikePrice: 1n,
        comparison: "GreaterThan",
      },
    ],
    [
      "an Unknown comparison",
      {
        kind: "MarketOracle",
        market: 1,
        strikePrice: 1n,
        comparison: "Unknown",
      },
    ],
    ["QuorumAttested", { kind: "QuorumAttested" }],
  ] as [string, EventLabelRule][])("treats %s as no rule", (_name, rule) => {
    const r = deriveEventLabel(
      { ...base, oracleSource: rule },
      { tickerOf, today: TODAY },
    );
    expect(r).toEqual({ ok: true, label: "FED|HIKE|DEC9" });
  });

  it("rounds a threshold half up and carries into the next unit", () => {
    const label = (strikePrice: bigint) =>
      deriveEventLabel(
        {
          ...base,
          oracleSource: {
            kind: "MarketOracle",
            market: 1,
            strikePrice,
            comparison: "GreaterThan",
          },
        },
        { tickerOf, today: TODAY },
      ).label;
    expect(label(81_445_000_000n)).toBe("BTC|>81.45K|DEC9");
    expect(label(81_444_999_999n)).toBe("BTC|>81.44K|DEC9");
    expect(label(999_950_000_000n)).toBe("BTC|>1M|DEC9");
    expect(label(1_234_567_000_000_000n)).toBe("BTC|>1.235B|DEC9");
    expect(label(95_500_000n)).toBe("BTC|>95.5|DEC9");
    expect(label(1_000_000_000n)).toBe("BTC|>1K|DEC9");
  });
});

describe("checkEventQuestion: a new event's question (WebAdmin)", () => {
  const rule: EventLabelRule = {
    kind: "MarketOracle",
    market: 1,
    strikePrice: 80_000_000_000n,
    comparison: "GreaterThan",
  };
  const check = (
    question: string,
    oracleSource: EventLabelRule | null = rule,
  ) =>
    checkEventQuestion(
      {
        eventId: 50,
        question,
        settlementMs: ms("2026-12-31T21:00Z"),
        oracleSource,
      },
      { tickerOf },
    );

  it("passes a question that equals the rule", () => {
    expect(check("Will BTC be above $80,000 on Dec. 31?")).toEqual({
      ok: true,
    });
  });

  it("refuses a bare day-sized number after `or`", () => {
    expect(check("Will BTC be above $80,000 or 25 on Dec. 31?")).toEqual({
      ok: false,
      refusal: { kind: "Or", word: "or" },
    });
    const sol: EventLabelRule = {
      kind: "MarketOracle",
      market: 3,
      strikePrice: 95_000_000n,
      comparison: "GreaterThan",
    };
    expect(check("Will SOL be above $95 on Dec. 31?", sol)).toEqual({
      ok: true,
    });
    expect(check("Will SOL be above $95 or 25 on Dec. 31?", sol)).toEqual({
      ok: false,
      refusal: { kind: "Or", word: "or" },
    });
    expect(
      check("Will BTC be above $80,000 or trade at 2000 on Dec. 31?"),
    ).toEqual({ ok: false, refusal: { kind: "Or", word: "or" } });
  });

  it("compares the number exactly, without floats", () => {
    const exact: EventLabelRule = {
      ...rule,
      strikePrice: 84_078_455_000n,
    } as EventLabelRule;
    expect(check("Will BTC be above $84,078.455 on Dec. 31?", exact)).toEqual({
      ok: true,
    });
    expect(check("Will BTC be above $84,078.4551 on Dec. 31?", exact)).toEqual({
      ok: false,
      refusal: {
        kind: "RuleMismatch",
        part: "number",
        question: "84078.4551",
        rule: "84078.455",
      },
    });
  });

  it.each([
    ["Will BTC be above $90,000 on Dec. 31?", "number", "90000", "80000"],
    ["Will BTC be at or above $80,000 on Dec. 31?", "comparison", ">=", ">"],
    ["Will SOL be above $80,000 on Dec. 31?", "subject", "SOL", "BTC"],
    ["Will BTC hit $80,000 by Dec. 31?", "comparison", "HIT80K", ">"],
  ])("refuses %s, naming the %s", (question, part, found, expected) => {
    expect(check(question)).toEqual({
      ok: false,
      refusal: { kind: "RuleMismatch", part, question: found, rule: expected },
    });
  });

  it("refuses a negated question with the negation reason", () => {
    expect(check("Will BTC not be above $80,000 on Dec. 31?")).toEqual({
      ok: false,
      refusal: { kind: "Negation", word: "not" },
    });
  });

  it("refuses a rate against a price rule", () => {
    expect(check("Will BTC be above 80,000% on Dec. 31?")).toMatchObject({
      ok: false,
      refusal: { kind: "RuleMismatch", part: "number" },
    });
  });

  it("refuses a second condition after the matching one", () => {
    expect(
      check("Will BTC be above $80,000 or fall below $50,000 on Dec. 31?"),
    ).toEqual({
      ok: false,
      refusal: { kind: "Or", word: "or" },
    });
  });

  it("refuses a number it can only read in part", () => {
    for (const q of [
      "Will BTC be above $1e5 on Dec. 31?",
      "Will BTC be above $1.2.3 on Dec. 31?",
      "Will BTC be above $1,2345 on Dec. 31?",
      "Will BTC be above $80_000 on Dec. 31?",
    ]) {
      expect(check(q).ok).toBe(false);
    }
  });

  it("reads a spaced percent sign as a rate", () => {
    expect(check("Will BTC be above 80,000 % on Dec. 31?")).toMatchObject({
      ok: false,
      refusal: { kind: "RuleMismatch", part: "number" },
    });
  });

  it("reads a spaced multiplier", () => {
    expect(check("Will BTC be above $80 K on Dec. 31?")).toEqual({ ok: true });
  });

  it("refuses an oracle rule whose ticker cannot be resolved", () => {
    expect(
      check("Will BTC be above $80,000 on Dec. 31?", {
        ...rule,
        market: 99,
      } as EventLabelRule),
    ).toEqual({ ok: false, refusal: { kind: "RuleUnresolved" } });
  });

  it("refuses a rule whose comparison is Unknown", () => {
    expect(
      check("Will BTC be above $80,000 on Dec. 31?", {
        ...rule,
        comparison: "Unknown",
      }),
    ).toEqual({ ok: false, refusal: { kind: "RuleUnresolved" } });
  });

  describe("an UnderlyingPriceVsStrike rule with no attached conditional", () => {
    const unattached: EventLabelRule = {
      kind: "UnderlyingPriceVsStrike",
      strikePrice: 80_000_000_000n,
      comparison: "GreaterThan",
    };

    it("passes any table subject with the rule's comparison and number", () => {
      for (const q of [
        "Will BTC be above $80,000 on Dec. 31?",
        "Will SOL be above $80,000 on Dec. 31?",
      ]) {
        expect(check(q, unattached)).toEqual({ ok: true });
      }
    });

    it("still refuses a different comparison or number", () => {
      expect(
        check("Will BTC be above $90,000 on Dec. 31?", unattached),
      ).toMatchObject({
        ok: false,
        refusal: { kind: "RuleMismatch", part: "number" },
      });
      expect(
        check("Will BTC be below $80,000 on Dec. 31?", unattached),
      ).toMatchObject({
        ok: false,
        refusal: { kind: "RuleMismatch", part: "comparison" },
      });
    });

    it("still needs a table subject", () => {
      expect(
        check("Will HYPE be above $80,000 on Dec. 31?", unattached),
      ).toEqual({ ok: false, refusal: { kind: "Subject" } });
    });
  });

  it("checks an attached UnderlyingPriceVsStrike rule's subject", () => {
    const attached = (question: string) =>
      checkEventQuestion(
        {
          eventId: 50,
          question,
          settlementMs: ms("2026-12-31T21:00Z"),
          oracleSource: {
            kind: "UnderlyingPriceVsStrike",
            strikePrice: 80_000_000_000n,
            comparison: "GreaterThan",
          },
          attachedConditionals: [{ underlyingMarket: 3 }],
        },
        { tickerOf },
      );
    expect(attached("Will SOL be above $80,000 on Dec. 31?")).toEqual({
      ok: true,
    });
    expect(attached("Will BTC be above $80,000 on Dec. 31?")).toEqual({
      ok: false,
      refusal: {
        kind: "RuleMismatch",
        part: "subject",
        question: "BTC",
        rule: "SOL",
      },
    });
  });

  it("takes the rule's ticker as a subject with no table entry", () => {
    const hype: EventLabelRule = { ...rule, market: 9 } as EventLabelRule;
    expect(check("Will HYPE be above $80,000 on Dec. 31?", hype)).toEqual({
      ok: true,
    });
    expect(check("Will HYPE be above $80,000 on Dec. 31?")).toEqual({
      ok: false,
      refusal: { kind: "Subject" },
    });
    expect(check("Will HYPE be above $80,000 on Dec. 31?", null)).toEqual({
      ok: false,
      refusal: { kind: "Subject" },
    });
  });

  it("names the comparison phrase of a second condition with no joiner", () => {
    const r = check("Will BTC be above $80,000 at least once by Dec. 31?");
    expect(r).toEqual({
      ok: false,
      refusal: { kind: "Or", word: "at least" },
    });
    if (!r.ok) {
      expect(eventLabelRefusalMessage(r.refusal)).toContain("“at least”");
    }
  });

  it("checks only the grammar for an event with no rule", () => {
    expect(
      check("Will the S&P 500 close above 7,200 on Dec. 31?", null),
    ).toEqual({ ok: true });
    expect(check("Will silver close above $30 on Dec. 31?", null)).toEqual({
      ok: false,
      refusal: { kind: "Subject" },
    });
  });

  it("leaves deriveEventLabel unchecked for events already on chain", () => {
    const r = deriveEventLabel(
      {
        eventId: 14,
        question: "Will BTC be above $81,600 at resolution",
        settlementMs: ms("2026-10-24T11:00Z"),
        oracleSource: rule,
      },
      { tickerOf, today: TODAY },
    );
    expect(r).toEqual({ ok: true, label: "BTC|>80K|OCT24" });
  });
});

describe("event label: rule 5 and DATE", () => {
  it("shows EV{id} when no words are left", () => {
    expect(
      derive(
        SPEC_INITIAL,
        "Will the end be at the end?",
        "2026-12-09T00:00Z",
        77,
      ).label,
    ).toBe("EV77|DEC9");
  });

  it("compresses comparisons and numbers in a non-fitting question", () => {
    expect(
      derive(
        SPEC_INITIAL,
        "Will gold close above $3,000 on Dec. 31?",
        "2026-12-31T21:00Z",
      ).label,
    ).toBe("gold >3K · DEC31");
  });

  it("keeps the settlement day without a deadline phrase", () => {
    expect(
      derive(
        SPEC_INITIAL,
        "Will BTC be above $60,000 at 00:00 UTC on January 1, 2027?",
        "2027-01-01T00:00Z",
      ).label,
    ).toBe("BTC|>60K|JAN1");
  });

  it("keeps a bare day or year after `and` / `or`", () => {
    expect(
      derive(
        SPEC_INITIAL,
        "Will BTC be above $100,000 on Dec. 30 or Dec. 31, 2026?",
        "2026-12-31T21:00Z",
      ).label,
    ).toBe("BTC|>100K|DEC31");
  });

  it("reads a number after `or` / `and` as a date only in a date phrase", () => {
    for (const q of [
      "Will BTC be above $100,000 or 25 on Dec. 31?",
      "Will BTC be above $100,000 and 25 on Dec. 31?",
      "Will BTC be above $100,000 or 2027 on Dec. 31?",
      "Will ETH hit $10K or 30 by June 30, 2027?",
      "Will BTC be between $80,000 and $90,000 or 25 on Dec. 31?",
      "Will BTC be above $100,000 by the end of 2026 or 25?",
      "Will BTC be above $100,000 or at 25 on Dec. 31?",
      "Will BTC be above $100,000 or trade at 2000 on Dec. 31?",
    ]) {
      expect(derive(SPEC_INITIAL, q, "2026-12-31T21:00Z")).toMatchObject({
        ok: false,
        refusal: { kind: "Or" },
      });
    }
    for (const [q, label] of [
      ["Will BTC be above $100,000 on Dec. 30 or 31, 2026?", "BTC|>100K|DEC31"],
      [
        "Will BTC be above $100,000 on 30 or 31 December 2026?",
        "BTC|>100K|DEC31",
      ],
      [
        "Will BTC be above $100,000 on 30 or 31 of December 2026?",
        "BTC|>100K|DEC31",
      ],
      [
        "Will BTC be above $100,000 on 29 or 30 or 31 December 2026?",
        "BTC|>100K|DEC31",
      ],
      [
        "Will BTC be above $100,000 on December 30 or 31 at 12:00 UTC?",
        "BTC|>100K|DEC31",
      ],
      [
        "Will BTC be above $100,000 between December 30 and 31?",
        "BTC|>100K|DEC31",
      ],
      [
        "Will BTC be above $100,000 between December 30 and 31 inclusive?",
        "BTC|>100K|DEC31",
      ],
      [
        "Will BTC be above $100,000 at 12 or 1 pm on Dec. 31?",
        "BTC|>100K|DEC31",
      ],
      [
        "Will BTC be above $100,000 by the end of 2026 or 2027?",
        "BTC|>100K|DEC31",
      ],
    ]) {
      expect(derive(SPEC_INITIAL, q, "2026-12-31T21:00Z")).toEqual({
        ok: true,
        label,
      });
    }
  });

  it("keeps a date phrase with words after it, and refuses a ratio", () => {
    expect(
      derive(
        WITH_ENTRIES,
        "Will the Fed cut 25bp at the December 8 or 9, 2026 FOMC meeting?",
        "2026-12-09T19:00Z",
      ).ok,
    ).toBe(true);
    expect(
      derive(
        SPEC_INITIAL,
        "Will BTC be above $100,000 or 50:50 on Dec. 31?",
        "2026-12-31T21:00Z",
      ),
    ).toMatchObject({ ok: false, refusal: { kind: "Or" } });
  });

  it("reads a day-first deadline like a month-first one", () => {
    for (const q of [
      "Will ETH hit $10K by 31 December 2026?",
      "Will ETH hit $10K by December 31, 2026?",
    ]) {
      expect(derive(SPEC_INITIAL, q, "2027-01-01T00:00Z").label).toBe(
        "ETH|HIT10K|DEC31",
      );
    }
  });

  it("writes ? for a settlement time with no calendar date", () => {
    const r = deriveEventLabel(
      {
        eventId: 1,
        question: "Will BTC be above $100,000 on Dec. 31?",
        settlementMs: 2n ** 64n - 1n,
      },
      { tickerOf, today: TODAY },
    );
    expect(r).toEqual({ ok: true, label: "BTC|>100K|?" });
  });

  it("counts 29 February as 1 March in the year window", () => {
    const leap = new Date("2028-02-29T12:00Z");
    const label = (settlement: string) =>
      deriveEventLabel(
        {
          eventId: 1,
          question: "Will BTC be above $1,000 on the day?",
          settlementMs: ms(settlement),
        },
        { tickerOf, today: leap },
      ).label;
    expect(label("2029-03-01T12:00Z")).toBe("BTC|>1K|MAR1");
    expect(label("2029-03-02T12:00Z")).toBe("BTC|>1K|MAR2'29");
    expect(label("2027-03-01T12:00Z")).toBe("BTC|>1K|MAR1'27");
    expect(label("2027-03-02T12:00Z")).toBe("BTC|>1K|MAR2");
  });

  it.each([
    { kind: "Subject" },
    { kind: "Predicate" },
    { kind: "Negation", word: "not" },
    { kind: "Or", word: "or" },
    { kind: "RangeOrder" },
    { kind: "RuleUnresolved" },
    { kind: "RuleMismatch", part: "number", question: "90000", rule: "80000" },
  ] satisfies EventLabelRefusal[])("words the $kind refusal", (refusal) => {
    const message = eventLabelRefusalMessage(refusal);
    expect(message.length).toBeGreaterThan(0);
    if (refusal.kind === "Subject" || refusal.kind === "Predicate") {
      expect(message).toMatch(/start the question with the topic/);
    }
    if (refusal.kind === "RuleMismatch")
      expect(message).toMatch(/90000.*80000/);
  });
});
