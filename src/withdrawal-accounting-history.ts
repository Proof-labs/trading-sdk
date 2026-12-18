import {
  sameAccountEventTransaction,
  type AccountEvent,
} from "./account-history.js";
import { historyOwner } from "./history.js";
import { U64_MAX } from "./read-values.js";

export interface WithdrawalHistoryEffect {
  event: AccountEvent;
  /** The retired direct withdrawal has no withdrawal ID. */
  withdrawalId: bigint | null;
  leg: "debit" | "refund";
  /** Net amount in micro-USDC. */
  amount: bigint;
  /** Frozen fee in micro-USDC, or null if the event did not record it. */
  fee: bigint | null;
  /** Exact micro-USDC balance change, or null for a principal-only event. */
  signedDelta: bigint | null;
}

function amount(value: unknown, field: string, allowZero = true): bigint {
  if (typeof value === "string" && /^[0-9]{1,20}$/.test(value)) {
    const parsed = BigInt(value);
    if (parsed <= U64_MAX && (allowZero || parsed > 0n)) return parsed;
  }
  throw new Error(`Invalid withdrawal history ${field}`);
}

function legKey(
  withdrawalId: bigint | null,
  leg: WithdrawalHistoryEffect["leg"],
): string {
  return `${withdrawalId}:${leg}`;
}

/**
 * Project an owner's saved account history into withdrawal cash effects.
 * Pass the combined rows of the history window, not each page separately:
 * a request or failure and its accounting row can straddle a page boundary.
 *
 * Accounting rows replace matching legacy rows from the same transaction.
 * Unmatched legacy requests and failures retain their principal without an
 * exact delta.
 * Duplicate withdrawal rows or conflicting accounting amounts throw.
 * Confirmations and unrelated events do not produce a withdrawal effect.
 * Results keep the input order of the retained rows. This does not fetch
 * history or establish that the supplied rows cover the window.
 */
export function projectWithdrawalHistoryEffects(
  addressHex: string,
  events: readonly AccountEvent[],
): WithdrawalHistoryEffect[] {
  const owner = historyOwner(addressHex);
  const accounted = new Map<string, WithdrawalHistoryEffect>();
  const legacyLegs = new Map<string, bigint>();
  const eventIds = new Set<bigint>();
  const effects: WithdrawalHistoryEffect[] = [];

  for (const event of events) {
    if (event.owner !== owner)
      throw new Error("Withdrawal history owner mismatch");
    const { eventType, payload } = event;
    if (
      eventType !== "withdrawal_accounted" &&
      eventType !== "withdraw_requested" &&
      eventType !== "withdrawal_failed" &&
      eventType !== "withdrawn"
    )
      continue;

    if (eventIds.has(event.eventId))
      throw new Error("Duplicate withdrawal history event ID");
    eventIds.add(event.eventId);

    if (
      (payload.owner !== undefined || eventType === "withdrawal_accounted") &&
      payload.owner !== owner
    )
      throw new Error("Withdrawal history payload owner mismatch");

    const withdrawalId =
      eventType === "withdrawn"
        ? null
        : amount(payload.withdrawal_id, "withdrawal_id");
    if (eventType === "withdrawal_accounted") {
      const { leg } = payload;
      if (leg !== "debit" && leg !== "refund")
        throw new Error("Invalid withdrawal history leg");
      const net = amount(payload.amount_micro_usdc, "amount_micro_usdc", false);
      const fee = amount(payload.fee_micro_usdc, "fee_micro_usdc");
      const gross = net + fee;
      if (gross > U64_MAX) throw new Error("Invalid withdrawal history gross");
      const effect: WithdrawalHistoryEffect = {
        event,
        withdrawalId,
        leg,
        amount: net,
        fee,
        signedDelta: leg === "debit" ? -gross : gross,
      };
      const key = legKey(withdrawalId, leg);
      if (accounted.has(key))
        throw new Error("Duplicate withdrawal accounting leg");
      const other = accounted.get(
        legKey(withdrawalId, leg === "debit" ? "refund" : "debit"),
      );
      if (other && (other.amount !== net || other.fee !== fee))
        throw new Error("Withdrawal history debit and refund mismatch");
      accounted.set(key, effect);
      effects.push(effect);
    } else {
      const net = amount(payload.amount, "amount");
      const leg = eventType === "withdrawal_failed" ? "refund" : "debit";
      if (withdrawalId !== null) {
        const key = legKey(withdrawalId, leg);
        if (legacyLegs.has(key))
          throw new Error("Duplicate legacy withdrawal leg");
        legacyLegs.set(key, net);
      }
      effects.push({
        event,
        withdrawalId,
        leg,
        amount: net,
        fee: null,
        signedDelta: eventType === "withdrawn" ? -net : null,
      });
    }
  }

  return effects.filter((effect) => {
    if (effect.signedDelta !== null) return true;
    const oppositeKey = legKey(
      effect.withdrawalId,
      effect.leg === "debit" ? "refund" : "debit",
    );
    const exactOpposite = accounted.get(oppositeKey);
    const legacyOpposite = legacyLegs.get(oppositeKey);
    if (
      (exactOpposite && exactOpposite.amount !== effect.amount) ||
      (legacyOpposite !== undefined && legacyOpposite !== effect.amount)
    )
      throw new Error("Withdrawal history debit and refund mismatch");
    const exact = accounted.get(legKey(effect.withdrawalId, effect.leg));
    if (!exact || !sameAccountEventTransaction(exact.event, effect.event))
      return true;
    if (exact.amount !== effect.amount)
      throw new Error("Withdrawal history companion amount mismatch");
    return false;
  });
}
