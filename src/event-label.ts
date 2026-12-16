/**
 * An event's `SUB|PRED|DATE` label (`BTC|>81.45K|OCT21`), derived from its
 * question, settlement time and oracle rule. Spec: ProofOfBrain
 * `delivery/epics/event-short-name.md`.
 *
 * Pure TypeScript: unlike the codec, it needs no `await ready()`.
 *
 * Tables are append-only: add entries with their test vectors, never change
 * or remove one.
 */

import type { PriceComparison } from "./types.js";

/** `EventInfo.oracleSource`. An `"Unknown"` comparison counts as no rule. */
export type EventLabelRule =
  | {
      kind: "MarketOracle";
      market: number;
      strikePrice: bigint;
      comparison: PriceComparison | "Unknown";
    }
  | {
      kind: "UnderlyingPriceVsStrike";
      strikePrice: bigint;
      comparison: PriceComparison | "Unknown";
    }
  | { kind: "QuorumAttested" };

export interface EventLabelEvent {
  eventId: number;
  question: string;
  /** Epoch milliseconds, UTC. */
  settlementMs: bigint;
  oracleSource?: EventLabelRule | null;
  /** `EventView`'s rule; read when `oracleSource` is absent. */
  resolutionSource?:
    | {
        type: "MarketOracle";
        market: number;
        strikePrice: bigint;
        comparison: PriceComparison | "Unknown";
      }
    | { type: "QuorumAttested" | "Unknown" };
  /** The first entry's underlying is an `UnderlyingPriceVsStrike` rule's
   *  market. */
  attachedConditionals?: readonly { underlyingMarket: number }[];
}

export interface EventLabelOptions {
  tickerOf: (market: number) => string | null | undefined;
  /** Only its UTC date is read; it decides the `'YY` suffix. */
  today: Date;
}

export type EventLabelRefusal =
  /** The question does not start with `Will ` and a subject-table entry. */
  | { kind: "Subject" }
  /** No comparison, range or verb-table entry follows the subject, or a
   *  number does not parse. */
  | { kind: "Predicate" }
  /** `word` is the negation found (`not`, `n't`, `never`, `no longer`). */
  | { kind: "Negation"; word: string }
  /** A second condition; `word` is its joiner (`or`, `and`) or, with none,
   *  its comparison phrase (`at least`). */
  | { kind: "Or"; word: string }
  /** A range whose first number is not below its second. */
  | { kind: "RangeOrder" }
  /** {@link checkEventQuestion} only: the oracle rule's market has no
   *  ticker, or its comparison is `"Unknown"`. */
  | { kind: "RuleUnresolved" }
  /** {@link checkEventQuestion} only: the question and the oracle rule
   *  disagree on `part`; `question` and `rule` hold each side's value
   *  (`BTC`, `>=`, `84078.455`). */
  | {
      kind: "RuleMismatch";
      part: "subject" | "comparison" | "number";
      question: string;
      rule: string;
    };

/** `label` is what a surface shows. When not `ok` it is the question's own
 *  words, up to 32 characters plus `…`, then ` · DATE`; or `EV{id}|DATE`
 *  when no words are left. */
export type EventLabelResult =
  | { ok: true; label: string }
  | { ok: false; label: string; refusal: EventLabelRefusal };

/** Entries are `[text, code]`. */
export interface EventLabelTables {
  subjects: readonly (readonly [string, string])[];
  verbs: readonly (readonly [string, string])[];
  objects: readonly (readonly [string, string])[];
}

export const EVENT_LABEL_TABLES: EventLabelTables = {
  subjects: [
    ["BTC", "BTC"],
    ["Bitcoin", "BTC"],
    ["ETH", "ETH"],
    ["Ethereum", "ETH"],
    ["SOL", "SOL"],
    ["Solana", "SOL"],
    ["the Fed", "FED"],
    ["the S&P 500", "SPX"],
    ["gold", "GOLD"],
    ["US CPI inflation", "CPI"],
    ["Jensen Huang", "HUANG"],
    ["Huang", "HUANG"],
    ["Nvidia", "NVDA"],
    ["Trump", "TRUMP"],
    ["China", "CHINA"],
    ["OpenAI", "OPENAI"],
    ["a spot SOL ETF", "SOLETF"],
    ["Tesla", "TSLA"],
  ],
  verbs: [
    ["raise", "HIKE"],
    ["cut", "CUT"],
    ["hit", "HIT"],
    ["reach", "HIT"],
    ["hike", "HIKE"],
    ["lower", "CUT"],
    ["hold", "HOLD"],
    ["pause", "HOLD"],
    ["touch", "HIT"],
    ["drop to", "DROP"],
    ["fall to", "DROP"],
    ["dip to", "DROP"],
    ["flip", "FLIP"],
    ["be ousted as", "OUT"],
    ["be fired as", "OUT"],
    ["get fired from", "OUT"],
    ["resign as", "OUT"],
    ["step down as", "OUT"],
    ["win", "WIN"],
    ["lose", "LOSE"],
    ["be elected", "ELECTED"],
    ["be impeached", "IMPEACHED"],
    ["release", "SHIP"],
    ["launch", "SHIP"],
    ["ship", "SHIP"],
    ["announce", "ANNOUNCE"],
    ["be approved", "APPROVED"],
    ["approve", "APPROVE"],
    ["ban", "BAN"],
    ["pass", "PASS"],
    ["sign", "SIGN"],
    ["acquire", "ACQUIRE"],
    ["go public", "IPO"],
    ["list on", "LIST"],
    ["be listed on", "LIST"],
    ["default on", "DEFAULT"],
    ["invade", "INVADE"],
    ["deliver", "DELIV"],
    ["grow", "GROW"],
    ["meet", "MEET"],
  ],
  objects: [
    ["the 2028 election", "PRES"],
    ["Taiwan", "TW"],
    ["GPT-6", "GPT6"],
  ],
};

export function deriveEventLabel(
  event: EventLabelEvent,
  options: EventLabelOptions,
): EventLabelResult {
  return deriveEventLabelWithTables(EVENT_LABEL_TABLES, event, options);
}

/** Not exported from the package. */
export function deriveEventLabelWithTables(
  tables: EventLabelTables,
  event: EventLabelEvent,
  options: EventLabelOptions,
): EventLabelResult {
  const question = event.question.replace(/\s+/g, " ").trim();
  const date = labelDate(event.settlementMs, question, options.today);
  const rule = resolveRule(event, options.tickerOf);

  if (rule) {
    const label = `${rule.ticker}|${SYMBOLS[rule.comparison]}${formatNumber({
      n: rule.strikePrice,
      s: 6,
    })}|${date}`;
    return { ok: true, label };
  }

  const parsed = parseQuestion(tables, question);
  if (parsed.ok) {
    const { sub, pred } = parsed.value;
    return { ok: true, label: `${sub}|${pred}|${date}` };
  }
  return {
    ok: false,
    label: fallbackLabel(event.eventId, question, date),
    refusal: parsed.refusal,
  };
}

/** WebAdmin's check before proposing: a structured label and, with an
 *  oracle rule, a question whose subject, comparison and number equal it.
 *  The rule's ticker is a subject even without a table entry. A rule with no
 *  market yet (`UnderlyingPriceVsStrike`, no attached conditional) checks
 *  only the comparison and number. */
export function checkEventQuestion(
  event: EventLabelEvent,
  options: Pick<EventLabelOptions, "tickerOf">,
): { ok: true } | { ok: false; refusal: EventLabelRefusal } {
  return checkEventQuestionWithTables(EVENT_LABEL_TABLES, event, options);
}

/** Not exported from the package. */
export function checkEventQuestionWithTables(
  tables: EventLabelTables,
  event: EventLabelEvent,
  options: Pick<EventLabelOptions, "tickerOf">,
): { ok: true } | { ok: false; refusal: EventLabelRefusal } {
  const question = event.question.replace(/\s+/g, " ").trim();
  const source = eventRule(event);
  if (!source || source.kind === "QuorumAttested") {
    const parsed = parseQuestion(tables, question);
    return parsed.ok ? { ok: true } : parsed;
  }
  const market = ruleMarket(event, source);
  const ticker = market === undefined ? null : options.tickerOf(market);
  if ((market !== undefined && !ticker) || source.comparison === "Unknown") {
    return refuse({ kind: "RuleUnresolved" });
  }
  const parsed = parseQuestion(
    ticker
      ? { ...tables, subjects: [...tables.subjects, [ticker, ticker]] }
      : tables,
    question,
  );
  if (!parsed.ok) return parsed;
  const mismatch = ruleMismatch(parsed.value, {
    ticker: ticker || null,
    strikePrice: source.strikePrice,
    comparison: source.comparison,
  });
  return mismatch ? refuse(mismatch) : { ok: true };
}

/** Appends ` #{id}` to every label the list shares. */
export function disambiguateEventLabels(
  entries: readonly { eventId: number; label: string }[],
): string[] {
  const counts = new Map<string, number>();
  for (const { label } of entries) {
    counts.set(label, (counts.get(label) ?? 0) + 1);
  }
  return entries.map(({ eventId, label }) =>
    (counts.get(label) ?? 0) > 1 ? `${label} #${eventId}` : label,
  );
}

export function eventLabelRefusalMessage(refusal: EventLabelRefusal): string {
  switch (refusal.kind) {
    case "Subject":
      return "no known topic after “Will ”: start the question with the topic";
    case "Predicate":
      return "no comparison, range or known verb after the topic: start the question with the topic";
    case "Negation":
      return `the question is negated (“${refusal.word}”): rewrite it with the opposite comparison`;
    case "Or":
      return `a second condition (“${refusal.word}”): ask about one threshold or one range`;
    case "RangeOrder":
      return "the range's first number must be below its second";
    case "RuleUnresolved":
      return "the oracle rule's market has no ticker: the question cannot be checked against it";
    case "RuleMismatch":
      return `the question's ${refusal.part} (${refusal.question}) differs from the oracle rule's (${refusal.rule})`;
  }
}

interface ResolvedRule {
  ticker: string;
  strikePrice: bigint;
  comparison: PriceComparison;
}

function resolveRule(
  event: EventLabelEvent,
  tickerOf: EventLabelOptions["tickerOf"],
): ResolvedRule | null {
  const rule = eventRule(event);
  if (!rule || rule.kind === "QuorumAttested") return null;
  if (rule.comparison === "Unknown") return null;
  const market = ruleMarket(event, rule);
  if (market === undefined) return null;
  const ticker = tickerOf(market);
  if (!ticker) return null;
  return { ticker, strikePrice: rule.strikePrice, comparison: rule.comparison };
}

/** `EventInfo` and `EventView` name the rule differently. */
function eventRule(event: EventLabelEvent): EventLabelRule | null {
  if (event.oracleSource) return event.oracleSource;
  const source = event.resolutionSource;
  if (source?.type !== "MarketOracle") return null;
  const { market, strikePrice, comparison } = source;
  return { kind: "MarketOracle", market, strikePrice, comparison };
}

/** `undefined` for an `UnderlyingPriceVsStrike` rule with no attached
 *  conditional. */
function ruleMarket(
  event: EventLabelEvent,
  rule: Exclude<EventLabelRule, { kind: "QuorumAttested" }>,
): number | undefined {
  if (rule.kind === "MarketOracle") return rule.market;
  return event.attachedConditionals?.[0]?.underlyingMarket;
}

/** A `null` ticker skips the subject. */
function ruleMismatch(
  q: ParsedQuestion,
  rule: Omit<ResolvedRule, "ticker"> & { ticker: string | null },
): EventLabelRefusal | null {
  const mismatch = (
    part: "subject" | "comparison" | "number",
    question: string,
    ruleValue: string,
  ): EventLabelRefusal => ({
    kind: "RuleMismatch",
    part,
    question,
    rule: ruleValue,
  });
  if (rule.ticker !== null && q.sub !== rule.ticker) {
    return mismatch("subject", q.sub, rule.ticker);
  }
  const ruleSymbol = SYMBOLS[rule.comparison];
  if (!q.comparison) return mismatch("comparison", q.pred, ruleSymbol);
  if (q.comparison.comparison !== rule.comparison) {
    return mismatch("comparison", SYMBOLS[q.comparison.comparison], ruleSymbol);
  }
  const { n, s } = q.comparison.value;
  if (
    q.comparison.isRate ||
    s > MICRO_USDC_DECIMALS ||
    n * 10n ** BigInt(MICRO_USDC_DECIMALS - s) !== rule.strikePrice
  ) {
    return mismatch(
      "number",
      decString(n, s),
      decString(rule.strikePrice, MICRO_USDC_DECIMALS),
    );
  }
  return null;
}

/** A strike is micro-USDC; a rate (`%`, `bp`) never equals one. */
const MICRO_USDC_DECIMALS = 6;

const SYMBOLS: Record<PriceComparison, string> = {
  GreaterThan: ">",
  GreaterThanOrEqual: ">=",
  LessThan: "<",
  LessThanOrEqual: "<=",
};

/** After `be`/`close`; longest first. */
const COMPARISON_PHRASES: readonly (readonly [string, PriceComparison])[] = [
  ["at or above", "GreaterThanOrEqual"],
  ["at or below", "LessThanOrEqual"],
  ["above", "GreaterThan"],
  ["below", "LessThan"],
];

/** After a verb. */
const VERB_COMPARISONS: readonly (readonly [string, PriceComparison])[] = [
  ["more than", "GreaterThan"],
  ["less than", "LessThan"],
  ["at least", "GreaterThanOrEqual"],
  ["at most", "LessThanOrEqual"],
];

const ALL_COMPARISONS = new Map<string, PriceComparison>(
  [...COMPARISON_PHRASES, ...VERB_COMPARISONS].sort(
    (a, b) => b[0].length - a[0].length,
  ),
);

const ANY_COMPARISON_SRC = [...ALL_COMPARISONS.keys()].join("|");

const NEGATION = /\b(not|never|no longer|fail(?:s|ed|ing)?)\b|n't\b/;

interface ParsedQuestion {
  sub: string;
  pred: string;
  comparison?: { comparison: PriceComparison; value: Dec; isRate: boolean };
}

type Parse<T> =
  { ok: true; value: T } | { ok: false; refusal: EventLabelRefusal };

function parseQuestion(
  tables: EventLabelTables,
  question: string,
): Parse<ParsedQuestion> {
  const text = question
    .toLowerCase()
    .replace(/[\u2018\u2019\u02bc]/g, "'")
    .replace(/\?$/, "")
    .trimEnd();
  if (!text.startsWith("will ")) return refuse({ kind: "Subject" });
  const afterWill = text.slice(5);
  const subject = longestMatch(tables.subjects, afterWill);
  if (!subject) return refuse({ kind: "Subject" });

  const negation = NEGATION.exec(text);
  if (negation) return refuse({ kind: "Negation", word: negation[0] });

  const p = afterWill.slice(subject.length).trimStart();
  const sub = subject.code;
  if (unreadableNumber(p)) return refuse({ kind: "Predicate" });

  const cmp = TOPIC_COMPARISON.exec(p);
  if (cmp) {
    const comparison = ALL_COMPARISONS.get(cmp[1])!;
    const num = numberFromMatch(cmp, 2);
    const joined = secondNumber(p.slice(cmp[0].length));
    if (joined) return refuse(joined);
    return ok({
      sub,
      pred: SYMBOLS[comparison] + num.text,
      comparison: { comparison, value: num.value, isRate: num.isRate },
    });
  }

  const range = TOPIC_RANGE.exec(p);
  if (range) {
    const r = rangeFromMatch(range, 1);
    if (!r.ok) return r;
    const joined = secondNumber(p.slice(range[0].length));
    if (joined) return refuse(joined);
    return ok({ sub, pred: r.value });
  }

  const verb = longestMatch(tables.verbs, p);
  if (!verb) return refuse({ kind: "Predicate" });
  const rest = p.slice(verb.length).trimStart();

  const verbRange = VERB_RANGE.exec(rest);
  if (verbRange) {
    const r = rangeFromMatch(verbRange, 1);
    if (!r.ok) return r;
    const joined = secondNumber(rest.slice(verbRange[0].length));
    if (joined) return refuse(joined);
    return ok({ sub, pred: verb.code + r.value });
  }

  const verbCmp = VERB_COMPARISON.exec(rest);
  if (verbCmp) {
    const comparison = ALL_COMPARISONS.get(verbCmp[1])!;
    const num = numberFromMatch(verbCmp, 2);
    const joined = secondNumber(rest.slice(verbCmp[0].length));
    if (joined) return refuse(joined);
    return ok({ sub, pred: verb.code + SYMBOLS[comparison] + num.text });
  }

  const joined = secondNumber(rest);
  if (joined) return refuse(joined);
  let pred = verb.code;
  const object = longestMatch(tables.objects, rest);
  if (object) pred += `-${object.code}`;
  const unitNumber = firstUnitNumber(rest);
  if (unitNumber) pred += unitNumber;
  return ok({ sub, pred });
}

function ok<T>(value: T): Parse<T> {
  return { ok: true, value };
}

function refuse(refusal: EventLabelRefusal): Parse<never> {
  return { ok: false, refusal };
}

/** A numeric word that does not parse whole (`1e5`, `$80_000`, `.5%`). */
function unreadableNumber(text: string): boolean {
  for (const raw of text.split(" ")) {
    const word = raw.replace(/^\(/, "").replace(/[?,.;:!)]+$/, "");
    if (/^[-+]?\.?\d|^[-+]?\$/.test(word) && !/^\$?\d/.test(word)) {
      return true;
    }
    if (!/^\$?\d/.test(word)) continue;
    if (TIME_TOKEN.test(word) || ORDINAL_TOKEN.test(word)) continue;
    if (!WHOLE_NUMBER.test(word)) return true;
  }
  return false;
}

function longestMatch(
  table: readonly (readonly [string, string])[],
  text: string,
): { length: number; code: string } | null {
  let best: { length: number; code: string } | null = null;
  for (const [entry, code] of table) {
    const e = entry.toLowerCase().replace(/\s+/g, " ");
    if (!text.startsWith(e)) continue;
    const next = text.charAt(e.length);
    if (/^[a-z0-9]|^[.\-'][a-z0-9]/.test(text.slice(e.length))) continue;
    if (!best || e.length > best.length) best = { length: e.length, code };
  }
  return best;
}

/** Any comparison phrase after the first condition, or any number after
 *  `or`/`and` other than a bare day or year inside a date phrase. */
function secondNumber(text: string): EventLabelRefusal | null {
  const joiner = JOINERS.exec(text);
  const comparison = ANY_COMPARISON.exec(text);
  if (comparison) return { kind: "Or", word: joiner?.[1] ?? comparison[0] };
  if (!joiner) return null;
  const word = joiner[1];
  const start = joiner.index + joiner[0].length;
  for (const m of text.slice(start).matchAll(UNIT_NUMBERS)) {
    const bare = !m[2] && !m[4] && !m[5] && /^\d+$/.test(m[3]);
    const n = bare ? Number(m[3]) : NaN;
    const day = n >= 1 && n <= 31;
    const year = /^\d{4}$/.test(m[3]) && n >= 1900 && n <= 2199;
    const at = start + m.index;
    const after = text.slice(at + m[0].length);
    if (bare && isClockHour(n, after)) continue;
    const dated =
      bare &&
      (day || year) &&
      inDatePhrase(text.slice(0, at), after, year ? "year" : "day");
    if (!dated) return { kind: "Or", word };
  }
  return null;
}

/** The hour of a clock time: `12:00`, `1 pm`. */
function isClockHour(hour: number, after: string): boolean {
  const minutes = /^:(\d{2})(?!\d)/.exec(after);
  if (minutes) return hour <= 23 && Number(minutes[1]) <= 59;
  return hour >= 1 && hour <= 12 && /^\s?[ap]\.?m\b/.test(after);
}

/** A number is in a date phrase when the words before it, read backwards
 *  over date words and joiners, reach a date preposition or `between`, and a
 *  day has a month on either side: `on Dec. 30 or 31`,
 *  `on 30 or 31 of December`, `between December 30 and 31`,
 *  `by 2026 or 2027`. A year straight after `at` is a number (`at 2000`). */
function inDatePhrase(
  before: string,
  after: string,
  kind: "day" | "year",
): boolean {
  let anchored = kind === "year";
  for (const w of phraseWords(after)) {
    if (!isDateWord(w) || DATE_PREPOSITION.test(w)) break;
    if (MONTH_TOKEN.test(w)) anchored = true;
  }
  const back = phraseWords(before).reverse();
  if (kind === "year" && back[0] === "at") return false;
  for (const w of back) {
    if (w === "between") return anchored;
    if (!isDateWord(w)) return false;
    if (MONTH_TOKEN.test(w)) anchored = true;
    if (anchored && DATE_PREPOSITION.test(w)) return true;
  }
  return false;
}

function phraseWords(text: string): string[] {
  return text
    .split(/\s+/)
    .map((w) => w.replace(/[,;:?!.)]+$/, ""))
    .filter(Boolean);
}

function isDateWord(w: string): boolean {
  return w === "or" || w === "and" || DATE_TOKEN.test(w);
}

/** `n / 10^s`. */
interface Dec {
  n: bigint;
  s: number;
}

/** Capture groups: dollar, int, frac, unit. */
const NUMBER_SRC =
  "(\\$)?(\\d{1,3}(?:,\\d{3})+|\\d+)(?:\\.(\\d+))?(\\s?(?:%|(?:bp|million|billion|[kmb])(?![a-z])))?(?=$|[\\s?;:!)]|[.,](?!\\d))";

const RANGE_SRC = `between (${NUMBER_SRC}) and (${NUMBER_SRC})`;

const TOPIC_COMPARISON = new RegExp(
  `^(?:be|close) (${COMPARISON_PHRASES.map(([p]) => p).join("|")}) (${NUMBER_SRC})`,
);
const TOPIC_RANGE = new RegExp(`^(?:be|close) ${RANGE_SRC}`);
const VERB_RANGE = new RegExp(`^${RANGE_SRC}`);
const VERB_COMPARISON = new RegExp(
  `^(${VERB_COMPARISONS.map(([p]) => p).join("|")}) (${NUMBER_SRC})`,
);
const JOINERS = /\b(or|and)\b/;
const ANY_COMPARISON = new RegExp(`\\b(?:${ANY_COMPARISON_SRC})\\b`);
const TIME_TOKEN = /^\d{1,2}:\d{2}(?::\d{2})?$/;
const ORDINAL_TOKEN = /^\d{1,2}(?:st|nd|rd|th)$/;
const UNIT_NUMBERS = new RegExp(`(?<![a-z0-9.,:])(${NUMBER_SRC})`, "g");
const FALLBACK_COMPARISON = new RegExp(
  `\\b(?:(?:be|close) )?(${ANY_COMPARISON_SRC}) (?=\\$?\\d)`,
  "gi",
);
const FALLBACK_NUMBERS = new RegExp(`(?<![A-Za-z0-9.,:])(${NUMBER_SRC})`, "gi");
const WHOLE_NUMBER = new RegExp(`^(${NUMBER_SRC})$`);

/** NUMBER_SRC's groups plus its enclosing one. */
const NUMBER_GROUPS = 5;

const MULTIPLIERS: Record<string, number> = {
  k: 3,
  m: 6,
  b: 9,
  million: 6,
  billion: 9,
};

interface ParsedNumber {
  value: Dec;
  text: string;
  hasUnit: boolean;
  isRate: boolean;
}

function numberFromMatch(m: RegExpExecArray, group: number): ParsedNumber {
  const dollar = m[group + 1];
  const int = m[group + 2].replace(/,/g, "");
  const frac = m[group + 3] ?? "";
  const unit = (m[group + 4] ?? "").trim();
  let value: Dec = { n: BigInt(int + frac), s: frac.length };
  const shift = MULTIPLIERS[unit];
  if (shift !== undefined)
    value = { n: value.n * 10n ** BigInt(shift), s: value.s };
  const text = formatNumber(value) + (unit === "%" ? "%" : "");
  return {
    value,
    text,
    hasUnit: Boolean(dollar || unit),
    isRate: unit === "%" || unit === "bp",
  };
}

function rangeFromMatch(m: RegExpExecArray, group: number): Parse<string> {
  const a = numberFromMatch(m, group);
  const b = numberFromMatch(m, group + NUMBER_GROUPS);
  if (compareDec(a.value, b.value) >= 0) return refuse({ kind: "RangeOrder" });
  const unitA = /[A-Z%]+$/.exec(a.text)?.[0];
  const unitB = /[A-Z%]+$/.exec(b.text)?.[0];
  const left =
    unitA && unitA === unitB ? a.text.slice(0, -unitA.length) : a.text;
  return ok(`${left}-${b.text}`);
}

function firstUnitNumber(text: string): string | null {
  for (const m of text.matchAll(UNIT_NUMBERS)) {
    const num = numberFromMatch(m as RegExpExecArray, 1);
    if (num.hasUnit) return num.text;
  }
  return null;
}

function compareDec(a: Dec, b: Dec): number {
  const s = Math.max(a.s, b.s);
  const x = a.n * 10n ** BigInt(s - a.s);
  const y = b.n * 10n ** BigInt(s - b.s);
  return x < y ? -1 : x > y ? 1 : 0;
}

const SUFFIXES = ["", "K", "M", "B"];

/** Exact below 1,000; above, four significant digits rounded half up
 *  (`999,950` → `1M`). */
function formatNumber(value: Dec): string {
  const { n, s } = value;
  const one = 10n ** BigInt(s);
  if (n < 1000n * one) return decString(n, s);
  let k = 1;
  while (k < SUFFIXES.length - 1 && n >= 10n ** BigInt(3 * (k + 1)) * one) k++;
  for (;;) {
    const scale = s + 3 * k;
    const intDigits = (n / 10n ** BigInt(scale)).toString().length;
    const d = Math.max(0, 4 - intDigits);
    let q: bigint;
    if (scale > d) {
      const div = 10n ** BigInt(scale - d);
      q = n / div;
      if ((n % div) * 2n >= div) q += 1n;
    } else {
      q = n * 10n ** BigInt(d - scale);
    }
    if (q >= 1000n * 10n ** BigInt(d) && k < SUFFIXES.length - 1) {
      k++;
      continue;
    }
    return decString(q, d) + SUFFIXES[k];
  }
}

function decString(n: bigint, s: number): string {
  if (s === 0) return n.toString();
  const digits = n.toString().padStart(s + 1, "0");
  const int = digits.slice(0, -s);
  const frac = digits.slice(-s).replace(/0+$/, "");
  return frac ? `${int}.${frac}` : int;
}

const MONTHS = [
  "JAN",
  "FEB",
  "MAR",
  "APR",
  "MAY",
  "JUN",
  "JUL",
  "AUG",
  "SEP",
  "OCT",
  "NOV",
  "DEC",
];

const MONTH_WORD =
  "(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\\.?";

const DEADLINE = new RegExp(
  `\\bend of\\b|\\bbefore\\b|\\bby (?:the end\\b|${MONTH_WORD}(?![a-z])|\\d{1,2}(?:st|nd|rd|th)? ${MONTH_WORD}(?![a-z])|\\d{4}\\b|q[1-4]\\b)|\\bin (?:${MONTH_WORD} )?\\d{4}\\b`,
);

const DAY_MS = 86_400_000;

const NO_DATE = "?";

function labelDate(
  settlementMs: bigint,
  question: string,
  today: Date,
): string {
  let ms = Number(settlementMs);
  const at = new Date(ms);
  if (Number.isNaN(at.getTime())) return NO_DATE;
  const midnightFirst = at.getUTCDate() === 1 && ms % DAY_MS === 0;
  if (midnightFirst && DEADLINE.test(question.toLowerCase())) ms -= DAY_MS;
  const d = new Date(ms);
  const y = d.getUTCFullYear();
  const shown = Date.UTC(y, d.getUTCMonth(), d.getUTCDate());

  // The year shows when the date is later than today's month and day next
  // year, or on or before them last year. Date.UTC rolls 29 February into
  // 1 March, as the spec counts it.
  const ty = today.getUTCFullYear();
  const tm = today.getUTCMonth();
  const td = today.getUTCDate();
  const nextYear = Date.UTC(ty + 1, tm, td);
  const lastYear = Date.UTC(ty - 1, tm, td);
  const label = `${MONTHS[d.getUTCMonth()]}${d.getUTCDate()}`;
  if (shown > nextYear || shown <= lastYear) {
    return `${label}'${String(((y % 100) + 100) % 100).padStart(2, "0")}`;
  }
  return label;
}

const DROPPED_WORDS = new Set([
  "will",
  "be",
  "the",
  "a",
  "an",
  "its",
  "as",
  "at",
  "by",
  "on",
  "of",
  "end",
  "to",
  "in",
  "before",
  "after",
  "than",
]);

const MAX_FALLBACK_CHARS = 32;

const DATE_TOKEN = new RegExp(
  `^(?:${MONTH_WORD}|\\d{1,2}(?:st|nd|rd|th)?|\\d{4}|q[1-4]|\\d{1,2}:\\d{2}(?::\\d{2})?|utc|am|pm|the|end|of|on|by|before|after|at|in|until|resolution)$`,
);

const DATE_PREPOSITION = /^(?:on|by|before|after|at|in|until)$/;

const DATE_ANCHOR = new RegExp(`^(?:${MONTH_WORD}|\\d{4}|q[1-4])$`);

const MONTH_TOKEN = new RegExp(`^${MONTH_WORD}$`);

function fallbackLabel(
  eventId: number,
  question: string,
  date: string,
): string {
  let text = question.replace(/\([^)]*\)/g, " ").replace(/\?\s*$/, "");
  text = dropTrailingDatePhrase(text.replace(/\s+/g, " ").trim());

  text = text.replace(FALLBACK_COMPARISON, (_whole, phrase: string) => {
    return SYMBOLS[ALL_COMPARISONS.get(phrase.toLowerCase())!];
  });
  text = text.replace(FALLBACK_NUMBERS, (whole: string) => {
    if (/^\d{4}$/.test(whole)) return whole;
    const m = WHOLE_NUMBER.exec(whole.toLowerCase());
    return m ? numberFromMatch(m, 1).text : whole;
  });

  const words = text
    .split(" ")
    .filter((w) => w !== "" && !DROPPED_WORDS.has(w.toLowerCase()));
  if (words.length === 0) return `EV${eventId}|${date}`;
  let kept = "";
  let cut = false;
  for (const w of words) {
    const next = kept ? `${kept} ${w}` : w;
    if (next.length > MAX_FALLBACK_CHARS) {
      cut = true;
      break;
    }
    kept = next;
  }
  if (!kept) return `EV${eventId}|${date}`;
  return `${kept}${cut ? "…" : ""} · ${date}`;
}

/** A trailing date phrase needs a month, a year or a quarter. */
function dropTrailingDatePhrase(text: string): string {
  const words = text.split(" ");
  let start = words.length;
  let anchored = false;
  for (let i = words.length - 1; i >= 0; i--) {
    const w = words[i].toLowerCase().replace(/,$/, "");
    if (!DATE_TOKEN.test(w)) break;
    if (DATE_ANCHOR.test(w)) anchored = true;
    if (anchored && DATE_PREPOSITION.test(w)) start = i;
  }
  return words.slice(0, start).join(" ");
}
