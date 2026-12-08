/**
 * The event label: a short `SUB|PRED|DATE` name derived from an event's
 * question, settlement time and oracle rule (`BTC|>81.45K|OCT21`). Nothing is
 * stored; every surface derives the same label from the same inputs.
 *
 * Source of truth: ProofOfBrain `delivery/epics/event-short-name.md` (Label
 * rules and Tables). Pure TypeScript, no WASM: callers need not `await
 * ready()`. Threshold maths is exact decimal in bigint; formatting never
 * depends on the locale.
 *
 * Tables are append-only. A new subject, verb or object is added to
 * {@link INITIAL_EVENT_LABEL_TABLES} with its label added to the test
 * vectors; an entry is never changed or removed.
 */

import type { PriceComparison } from "./types.js";

/** An event's oracle rule, as `EventInfo.oracleSource` carries it. A
 *  comparison of `"Unknown"` (the snapshot view's) counts as no rule. */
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

/** The event fields the label reads. An `EventInfo` fits as is. */
export interface EventLabelEvent {
  eventId: number;
  question: string;
  /** Settlement time, epoch milliseconds (UTC). */
  settlementMs: bigint;
  /** `undefined` / `null` means no oracle rule (`QuorumAttested`). */
  oracleSource?: EventLabelRule | null;
  /** The first entry's underlying names the ticker of an
   *  `UnderlyingPriceVsStrike` rule. */
  attachedConditionals?: readonly { underlyingMarket: number }[];
}

export interface EventLabelOptions {
  /** The market's ticker (`MarketConfig.ticker`); `undefined` or `null`
   *  when the market has none at runtime. */
  tickerOf: (market: number) => string | null | undefined;
  /** Today. Only its UTC calendar date is read; it decides the `'YY`
   *  suffix. */
  today: Date;
}

/** Why an event has no structured label. */
export type EventLabelRefusal =
  /** The question does not start with `Will ` and a subject-table topic. */
  | { kind: "Subject" }
  /** No comparison, range or verb-table entry follows the topic. */
  | { kind: "Predicate" }
  /** The question holds a negation (`not`, `n't`, `never`, `no longer`,
   *  `fail`). */
  | { kind: "Negation"; word: string }
  /** A second condition: a second number joined by `or`, or by `and`
   *  outside a range, or a second comparison after the first condition.
   *  `word` is the joining word (`or`, `and`, `while`). */
  | { kind: "Or"; word: string }
  /** A range whose first number is not below its second. */
  | { kind: "RangeOrder" }
  /** {@link checkEventQuestion}: the event has an oracle rule whose ticker
   *  cannot be resolved (no ticker for its market, no attached conditional,
   *  or an `"Unknown"` comparison), so the question cannot be compared. */
  | { kind: "RuleUnresolved" }
  /** {@link checkEventQuestion}: the question's subject, comparison or
   *  number differs from the oracle rule's. `question` and `rule` are the
   *  two values as the label writes them (`BTC`, `>=`, `84078.455`). */
  | {
      kind: "RuleMismatch";
      part: "subject" | "comparison" | "number";
      question: string;
      rule: string;
    };

/**
 * The derived label. `label` is always what a surface shows: the structured
 * label when `ok`, otherwise the question's own words compressed to at most
 * 32 characters plus ` · DATE` (or `EV{id}|DATE` when no words are left).
 * `refusal` says why the question has no structured label.
 */
export type EventLabelResult =
  | { ok: true; label: string }
  | { ok: false; label: string; refusal: EventLabelRefusal };

/** The subject, verb and object tables. Entries are `[text, code]`. */
export interface EventLabelTables {
  subjects: readonly (readonly [string, string])[];
  verbs: readonly (readonly [string, string])[];
  objects: readonly (readonly [string, string])[];
}

/** The tables this SDK release ships. Append-only. */
export const INITIAL_EVENT_LABEL_TABLES: EventLabelTables = {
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

/** Derive the event's label with the tables this SDK release ships. */
export function deriveEventLabel(
  event: EventLabelEvent,
  options: EventLabelOptions,
): EventLabelResult {
  return deriveEventLabelWithTables(INITIAL_EVENT_LABEL_TABLES, event, options);
}

/** {@link deriveEventLabel} with explicit tables. Not exported from the
 *  package: the shipped tables are the only ones a surface may use. */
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

/**
 * Check a new event's question before it is proposed (WebAdmin). Refuses a
 * question with no structured label and, when the event has an oracle rule,
 * a question that is not a comparison whose subject, comparison and number
 * equal the rule's market ticker, comparison and threshold. Events already
 * on chain are labelled by {@link deriveEventLabel} without this check.
 */
export function checkEventQuestion(
  event: EventLabelEvent,
  options: Pick<EventLabelOptions, "tickerOf">,
): { ok: true } | { ok: false; refusal: EventLabelRefusal } {
  return checkEventQuestionWithTables(
    INITIAL_EVENT_LABEL_TABLES,
    event,
    options,
  );
}

/** {@link checkEventQuestion} with explicit tables. Not exported from the
 *  package. */
export function checkEventQuestionWithTables(
  tables: EventLabelTables,
  event: EventLabelEvent,
  options: Pick<EventLabelOptions, "tickerOf">,
): { ok: true } | { ok: false; refusal: EventLabelRefusal } {
  const question = event.question.replace(/\s+/g, " ").trim();
  const parsed = parseQuestion(tables, question);
  if (!parsed.ok) return parsed;
  const source = event.oracleSource;
  if (!source || source.kind === "QuorumAttested") return { ok: true };
  const rule = resolveRule(event, options.tickerOf);
  if (!rule) return refuse({ kind: "RuleUnresolved" });
  const mismatch = ruleMismatch(parsed.value, rule);
  return mismatch ? refuse(mismatch) : { ok: true };
}

/**
 * Append ` #{id}` to every label that more than one entry of the
 * same list shares. Returns the labels in input order.
 */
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

/** A sentence for `refusal`, for a form that refuses the question. */
export function eventLabelRefusalMessage(refusal: EventLabelRefusal): string {
  switch (refusal.kind) {
    case "Subject":
      return "no known topic after “Will ”: start the question with the topic";
    case "Predicate":
      return "no comparison, range or known verb after the topic: start the question with the topic";
    case "Negation":
      return `the question is negated (“${refusal.word}”): rewrite it with the opposite comparison`;
    case "Or":
      return `a second number joined by “${refusal.word}”: ask about one threshold or one range`;
    case "RangeOrder":
      return "the range's first number must be below its second";
    case "RuleUnresolved":
      return "the oracle rule's market has no ticker: the question cannot be checked against it";
    case "RuleMismatch":
      return `the question's ${refusal.part} (${refusal.question}) differs from the oracle rule's (${refusal.rule})`;
  }
}

// ---------------------------------------------------------------------------
// Rule resolution. An UnderlyingPriceVsStrike rule names no market: it takes
// the first attached conditional's underlying. A rule whose ticker cannot be
// resolved counts as no rule.

interface ResolvedRule {
  ticker: string;
  strikePrice: bigint;
  comparison: PriceComparison;
}

function resolveRule(
  event: EventLabelEvent,
  tickerOf: EventLabelOptions["tickerOf"],
): ResolvedRule | null {
  const rule = event.oracleSource;
  if (!rule || rule.kind === "QuorumAttested") return null;
  if (rule.comparison === "Unknown") return null;
  let market: number | undefined;
  if (rule.kind === "MarketOracle") market = rule.market;
  else market = event.attachedConditionals?.[0]?.underlyingMarket;
  if (market === undefined) return null;
  const ticker = tickerOf(market);
  if (!ticker) return null;
  return { ticker, strikePrice: rule.strikePrice, comparison: rule.comparison };
}

function ruleMismatch(
  q: ParsedQuestion,
  rule: ResolvedRule,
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
  if (q.sub !== rule.ticker) return mismatch("subject", q.sub, rule.ticker);
  const ruleSymbol = SYMBOLS[rule.comparison];
  if (!q.comparison) return mismatch("comparison", q.pred, ruleSymbol);
  if (q.comparison.comparison !== rule.comparison) {
    return mismatch("comparison", SYMBOLS[q.comparison.comparison], ruleSymbol);
  }
  const { n, s } = q.comparison.value;
  // The question's number in micro-USDC, exactly; more than 6 decimals
  // cannot equal a micro-USDC strike, and a rate is not a price.
  if (
    q.comparison.isRate ||
    s > 6 ||
    n * 10n ** BigInt(6 - s) !== rule.strikePrice
  ) {
    return mismatch("number", decString(n, s), decString(rule.strikePrice, 6));
  }
  return null;
}

// ---------------------------------------------------------------------------
// Question grammar: "Will " TOPIC " " PREDICATE REST "?"

const SYMBOLS: Record<PriceComparison, string> = {
  GreaterThan: ">",
  GreaterThanOrEqual: ">=",
  LessThan: "<",
  LessThanOrEqual: "<=",
};

/** Comparison phrases before a number. `be`/`close` phrases follow the
 *  topic; the others follow a verb. Longest first within each kind. */
const COMPARISON_PHRASES: readonly (readonly [string, PriceComparison])[] = [
  ["at or above", "GreaterThanOrEqual"],
  ["at or below", "LessThanOrEqual"],
  ["above", "GreaterThan"],
  ["below", "LessThan"],
];

const VERB_COMPARISONS: readonly (readonly [string, PriceComparison])[] = [
  ["more than", "GreaterThan"],
  ["less than", "LessThan"],
  ["at least", "GreaterThanOrEqual"],
  ["at most", "LessThanOrEqual"],
];

/** Every comparison phrase, longest first, mapped to its comparison. */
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
  /** Set when the predicate is `be`/`close` + comparison + number. */
  comparison?: { comparison: PriceComparison; value: Dec; isRate: boolean };
}

type Parse<T> =
  { ok: true; value: T } | { ok: false; refusal: EventLabelRefusal };

function parseQuestion(
  tables: EventLabelTables,
  question: string,
): Parse<ParsedQuestion> {
  // Typographic apostrophes (`won’t`) match as `'`.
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
  // A number the grammar cannot read whole (`1e5`, `$80_000`) would be
  // dropped from the label, so the question has no structured label.
  if (unreadableNumber(p)) return refuse({ kind: "Predicate" });

  // be/close + comparison + number.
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

  // be/close + range.
  const range = TOPIC_RANGE.exec(p);
  if (range) {
    const r = rangeFromMatch(range, 1);
    if (!r.ok) return r;
    const joined = secondNumber(p.slice(range[0].length));
    if (joined) return refuse(joined);
    return ok({ sub, pred: r.value });
  }

  // Verb, then a range, a comparison and number, or an object and the
  // first number that carries a unit.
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

/** Whether `text` has a word starting with a digit (or `$` and a digit)
 *  that is not a whole number, a time or an ordinal day. */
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

/** Longest table entry that `text` starts with, ending on a word boundary. */
function longestMatch(
  table: readonly (readonly [string, string])[],
  text: string,
): { length: number; code: string } | null {
  let best: { length: number; code: string } | null = null;
  for (const [entry, code] of table) {
    const e = entry.toLowerCase().replace(/\s+/g, " ");
    if (!text.startsWith(e)) continue;
    const next = text.charAt(e.length);
    if (next !== "" && /[a-z0-9]/.test(next)) continue;
    if (!best || e.length > best.length) best = { length: e.length, code };
  }
  return best;
}

/** A second number joined by `or`, or by `and` outside a range. */
function secondNumber(text: string): EventLabelRefusal | null {
  // After the first condition, a comparison phrase anywhere is a second
  // condition (`or below`, `while ETH is below`). So is any number after
  // `or` / `and` other than a bare day (1-31) or a year (1900-2199).
  const joiner = JOINERS.exec(text);
  const word = joiner ? joiner[1] : (text.split(" ")[0] ?? "");
  if (ANY_COMPARISON.test(text)) return { kind: "Or", word };
  if (!joiner) return null;
  const after = text.slice(joiner.index + joiner[0].length);
  for (const m of after.matchAll(UNIT_NUMBERS)) {
    const bare = !m[2] && !m[4] && !m[5] && /^\d+$/.test(m[3]);
    const n = bare ? Number(m[3]) : NaN;
    const day = n >= 1 && n <= 31;
    const year = /^\d{4}$/.test(m[3]) && n >= 1900 && n <= 2199;
    if (!(bare && (day || year))) return { kind: "Or", word };
  }
  return null;
}

// ---------------------------------------------------------------------------
// Numbers

/** An exact decimal: `n / 10^s`. */
interface Dec {
  n: bigint;
  s: number;
}

/** A number in question text, lowercase: `$`, digits with optional thousands
 *  commas and decimals, then an optional unit. A token that continues past
 *  that (`1e5`, `1.2.3`, `1,2345`) is not a number. Capture groups: dollar,
 *  int, frac, unit. */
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

/** Groups per NUMBER_SRC, plus its enclosing group. */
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
  /** Written as `%` or `bp`: a rate, never a price. */
  isRate: boolean;
}

/** The number whose enclosing group is `m[group]`. */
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
  // A unit both ends share is written once: 80K-90K -> 80-90K.
  const unitA = /[A-Z%]+$/.exec(a.text)?.[0];
  const unitB = /[A-Z%]+$/.exec(b.text)?.[0];
  const left =
    unitA && unitA === unitB ? a.text.slice(0, -unitA.length) : a.text;
  return ok(`${left}-${b.text}`);
}

/** The first number in `text` that carries a unit, formatted. */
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

/**
 * Below 1,000 the number is written exactly, trailing zeros
 * dropped. From 1,000 it has four significant digits, rounded half up, and
 * `K`/`M`/`B` (`81,445` → `81.45K`, `999,950` → `1M`).
 */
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

// ---------------------------------------------------------------------------
// DATE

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

/** A settlement time outside the JavaScript date range (±8.64e15 ms) has
 *  no calendar date; its DATE is this. */
const NO_DATE = "?";

/** `DEC9`, `NOV8'28`. */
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

  // The year shows when the date is later than the same month and day next
  // year, or on or before it last year. Date.UTC rolls 29 February into
  // 1 March in a common year, as the spec counts it.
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

// ---------------------------------------------------------------------------
// The question's own words, compressed, for a question with no structured
// label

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

/** A word that may sit in a trailing date phrase. */
const DATE_TOKEN = new RegExp(
  `^(?:${MONTH_WORD}|\\d{1,2}(?:st|nd|rd|th)?|\\d{4}|q[1-4]|\\d{1,2}:\\d{2}(?::\\d{2})?|utc|am|pm|the|end|of|on|by|before|after|at|in|until|resolution)$`,
);

const DATE_PREPOSITION = /^(?:on|by|before|after|at|in|until)$/;

const DATE_ANCHOR = new RegExp(`^(?:${MONTH_WORD}|\\d{4}|q[1-4])$`);

function fallbackLabel(
  eventId: number,
  question: string,
  date: string,
): string {
  let text = question.replace(/\([^)]*\)/g, " ").replace(/\?\s*$/, "");
  text = dropTrailingDatePhrase(text.replace(/\s+/g, " ").trim());

  // Comparison phrase before a number -> its symbol, glued to the number.
  text = text.replace(FALLBACK_COMPARISON, (_whole, phrase: string) => {
    return SYMBOLS[ALL_COMPARISONS.get(phrase.toLowerCase())!];
  });
  // Shorten numbers; a bare four-digit year stays.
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

/** Drop a trailing phrase that starts with a preposition and holds only
 *  date words, at least one of them a month, a year or a quarter. */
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
