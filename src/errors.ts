/**
 * Decoder for engine `ExecError` codes returned in `TxResult.code`.
 *
 * The Rust enum lives at `exchange-wire/src/types.rs::ExecError`. Codes
 * are stable wire-format identifiers — adding a new variant goes at the
 * end with the next free integer. **Keep this map in sync with that
 * `code()` impl** (CI flags drift in the audit `api-drift` lane).
 *
 * Use `decodeExecError(code, log)` to translate a `TxResult.code` into a
 * structured `{ name, description }`. UI can render `name` directly
 * (machine-readable) or `description` (human-readable). Code `0` is
 * success and returns `null` from this decoder — call sites should
 * branch on `code === 0` first.
 */

/** Fail-closed bounded read failure. Caller cancellation retains the original
 * AbortSignal reason; HTTP refusals remain GatewayHttpError. */
export class GatewayReadError extends Error {
  readonly name = "GatewayReadError";
  constructor(
    readonly kind:
      | "deadline"
      | "limit"
      | "malformed"
      | "binding"
      | "configuration"
      | "transport",
    readonly field: string,
    message = `Invalid gateway read: ${field}`,
    options?: ErrorOptions,
  ) {
    super(message, options);
  }
}

export interface ExecErrorInfo {
  /** Rust variant name when the code is one-to-one, or a grouped wire-code name. Stable. */
  name: string;
  /** One-line human-readable message — what the engine prints in
   *  `Display`. Suitable for toast notifications. */
  description: string;
}

/**
 * Named engine `ExecError` codes — the machine-readable half of the {@link TABLE}
 * below, so callers can branch on `code === ExecErrorCode.InsufficientMargin`
 * instead of a bare `12`. Values are the stable wire codes; names mirror the
 * Rust `ExecError` variants. `errors.test.ts` asserts this enum and `TABLE`
 * stay in agreement.
 */
export enum ExecErrorCode {
  DecodeError = 1,
  OrderNotFound = 2,
  NotOwner = 3,
  UnauthorizedOracle = 4,
  Overflow = 5,
  InvalidPrice = 6,
  InvalidQuantity = 7,
  InvalidSide = 8,
  UnknownMarket = 9,
  StateCorruption = 10,
  InsufficientBalance = 11,
  InsufficientMargin = 12,
  /** The signer is not on the key list the action requires. */
  UnauthorizedSigner = 13,
  WithdrawalNotFound = 14,
  WithdrawalAlreadyProcessed = 15,
  DuplicateDeposit = 16,
  InvalidSignature = 17,
  SignatureRequired = 18,
  AgentNotAuthorized = 19,
  AgentCannotWithdraw = 20,
  /** Timestamp nonce failed replay-window validation. Named `InvalidNonce` to
   *  match the engine `ExecError` variant and the Rust/Python bindings. */
  InvalidNonce = 21,
  MarketAlreadyExists = 22,
  InvalidMarketConfig = 23,
  // 24 and 25 belonged to the retired impact-market family; never reassigned.
  MarketClosedForTrading = 26,
  BinaryPriceOutOfRange = 27,
  InvalidResolution = 28,
  PositionLimitExceeded = 29,
  // 30 was OracleTimestampNotMonotonic, retired with OracleUpdate; never reassigned.
  // 31 belonged to the retired impact-market family; never reassigned.
  SettlementPriceMismatch = 32,
  OracleNotApplicable = 33,
  PostOnlyWouldCross = 34,
  ReduceOnlyRefused = 35,
  // 36 was TestActionRejected, retired with RunFundingTick; never reassigned.
  // 37, 77, 82 and 97 are the wire's `Unpriced`, one code per reason.
  UnpricedStale = 37,
  UserLeverageBelowMarketIm = 38,
  TickSizeViolation = 39,
  LotSizeViolation = 40,
  // 41 was OracleStaleNotElapsed, retired with OracleUpdate; never reassigned.
  FeeBpsOutOfRange = 42,
  FeeOverrideStaleSeq = 43,
  ClientOrderIdNotFound = 44,
  DuplicateClientOrderId = 45,
  InvalidClientOrderId = 46,
  FillOrKillWouldNotFill = 47,
  InvalidCancelReplaceTarget = 48,
  AmendBelowFilled = 49,
  /**
   * AtomicBasketOrder `SlippageExceeded`. Receipts from before the
   * renumbering used 50 for `OpenInterestLimitExceeded`; pass the DeliverTx
   * log to {@link decodeExecError} to read those correctly.
   */
  SlippageExceeded = 50,
  /** Distinct open-interest-cap rejection emitted by upgraded engines. */
  OpenInterestLimitExceeded = 51,
  /** Admin governance action submitted while no signer registry exists. */
  AdminGovernanceInactive = 52,
  /** Signer is not the declared admin actor / not in the signer registry. */
  NotAdminSigner = 53,
  // Proposal-lifecycle family (multisig governance), mirrored from the engine
  // ExecError codes 54-71. Decode-only: emitted by the propose/approve/reject
  // and emergency admin paths.
  ProposalNotFound = 54,
  ProposalNotPending = 55,
  ProposalExpired = 56,
  DuplicateApproval = 57,
  DuplicateRejection = 58,
  ProposalRegistryVersionMismatch = 59,
  ProposalContentMismatch = 60,
  InvalidAdminAction = 61,
  AdminActionTooLarge = 62,
  TooManyPendingProposals = 63,
  ProposalIdExhausted = 64,
  ConflictingVote = 65,
  MarketIdOutOfRange = 66,
  EmergencyRateLimited = 67,
  EmergencyGlobalRateLimited = 68,
  EmergencyActionRetired = 69,
  // 70 was AdminActionRequiresProposal, retired with the single-key admin
  // routes; never reassigned.
  InvalidAdminRegistry = 71,
  BridgeReceiptRegistryInactive = 72,
  BridgeReceiptInvalid = 73,
  BridgeReceiptMismatch = 74,
  WithdrawalBelowMinimum = 75,
  // 76 was WithdrawalTerminalGated, retired with the single-signer bridge
  // terminals; never reassigned.
  /** The block has no certified oracle-policy verdict for the market, so a
   *  mark-dependent action is refused until a later block certifies a price
   *  — the market is stale or unpriceable this block, not misconfigured. */
  UnpricedNoVerdict = 77,
  // 78-81 remain reserved on the wire for oracle-policy errors.
  UnpricedGuardUnset = 82,
  SubAccountNotFound = 83,
  SubAccountAlreadyExists = 84,
  SubAccountTransferSameAccount = 85,
  SubAccountTransferBothChildren = 86,
  SubAccountTransferInsufficientBalance = 87,
  SubAccountIdZero = 88,
  SubAccountTransferZeroAmount = 89,
  // 90 was SubAccountsInactive, retired with the engine's sub-account switch
  // (sub-accounts are always on); never reassigned.
  // 91 and 128 (the retired payout lease) and 129 are unassigned on the wire.
  EventAlreadyExists = 92,
  EventNotFound = 93,
  UnderlyingAlreadyAttached = 94,
  TooManyAttachedConditionals = 95,
  TooManyActiveEvents = 96,
  /** No mark price exists for the market (no trade EWMA, no fallback). */
  UnpricedNoMark = 97,
  /** F2 trigger expansion: the order cannot carry attached SL/TP limbs. */
  TriggerOrderIncompatible = 98,
  /** The withdrawal would push the account's rolling-window outflow past
   *  the configured per-account cap; capacity returns gradually as in-window
   *  outflows age out. */
  WithdrawalLimitExceeded = 99,
  /** The account already holds the maximum number of resting orders. */
  AccountOrderCapReached = 100,
  // 101 is unassigned on the wire.
  InsuranceFundingReplayed = 102,
  InsuranceWithdrawalReplayed = 103,
  MarketlessInsurancePool = 104,
  InsufficientInsuranceBalance = 105,
  InsuranceTransferZeroAccount = 106,
  InsuranceAllocationCount = 107,
  InsuranceAllocationOrder = 108,
  InsuranceAllocationZeroAmount = 109,
  InsuranceAmountExceedsI64 = 110,
  /** A liquidation attempt was refused and kept no writes; the
   *  `liquidation_failed` event's `refusal` names why. */
  LiquidationRefused = 111,
  // 112 was InvalidPlpConfig, retired with the engine's liquidity-provider
  // backstop; never reassigned.
  // 113 was InsuranceAccountWithdrawal, retired with the direct Withdraw it
  // refused; never reassigned.
  InsuranceActionRefused = 114,
  LiquidationBatchTooManyOwners = 115,
  LiquidationBatchOverBudget = 116,
  // 123 was DepositLimitExceeded, retired with the direct Deposit it
  // refused; never reassigned.
  EventPoolMismatch = 124,
  ConditionalLotOffUnderlyingGrid = 125,
  MarketReduceOnly = 130,
  MarketDelisted = 131,
  MarketStatusTransitionRefused = 132,
  MarketBacksLiveEvent = 133,
  MarketHalted = 134,
  OffCurveWithdrawalDestination = 135,
  PositionEpochMismatch = 136,
  TriggerBracketNotFound = 137,
  TriggerAlreadyCrossed = 138,
  PositionNotFound = 139,
  AccountPositionCapReached = 140,
  SubAccountCapReached = 141,
  WorkCapReached = 142,
  UserImAboveNotional = 143,
  /** The bridge is paused: payout records and bridge votes are refused
   *  until the admin multisig's UnpauseBridge clears the pause. */
  BridgePaused = 144,
  /** The payout record names a Squads payout that a threshold of dead votes
   *  already cleared from this withdrawal. */
  WithdrawalPayoutCleared = 145,
  /** A bridge vote failed verification: the signature did not verify against
   *  the named registry roster, or the vote names a non-current epoch. */
  BridgeVoteInvalid = 146,
  /** The payout record's signature verifies against no key of the roster it
   *  names. */
  BridgeUnauthorizedOperator = 147,
  /** A payout record failed its binding checks: the vault is not the
   *  governed payout multisig, the deployment or chain is not this bridge's,
   *  or the epoch is after the current one or no longer retained. */
  BridgePayoutReportInvalid = 148,
  /** The withdrawal held a payout record of the retired lease model at the
   *  upgrade, so it refuses payout records. */
  WithdrawalQuarantined = 149,
  WithdrawalPayoutSlotOccupied = 150,
  DepositReceiptLimitExceeded = 151,
  // 152 is unassigned on the wire.
  OwnerPendingWithdrawalsFull = 153,
  PayoutRecordedForAnotherWithdrawal = 154,
  MarketSettingsChanged = 155,
  PostOnlyNotResting = 156,
  // 157 was AuthorityDomainRetired, retired with the authority lists it
  // named; never reassigned.
  // 158 was DirectCustodyClosed, retired with the direct Deposit and
  // Withdraw; never reassigned.
  /** A `ResolveEvent` for an event no `MarketOracle` rule decides: it
   *  settles only through the admin quorum's `SettleEvent` or `VoidEvent`. */
  EventSettlesByQuorum = 159,
  /** A version 3 envelope names an address with no registered key. Send
   *  `RegisterKey` first; the key signs from the next block. */
  KeyNotRegistered = 160,
  /** A `SetValidators` the engine cannot apply; the log names the refusal. */
  ValidatorSetRefused = 161,
  /** An ML-DSA-65 key signed more than one order, cancel, amend or leg. */
  BatchNotAllowed = 162,
  InternalError = 255,
}

const OPEN_INTEREST_LIMIT_EXCEEDED: ExecErrorInfo = {
  name: "OpenInterestLimitExceeded",
  description:
    "fill would push aggregate market open interest past MarketConfig.maxOpenInterest",
};

const SLIPPAGE_EXCEEDED: ExecErrorInfo = {
  name: "SlippageExceeded",
  description:
    "atomic basket aggregate slippage exceeded the submitted maxSlippageBps budget",
};

const TABLE: Record<number, ExecErrorInfo> = {
  1: { name: "DecodeError", description: "transaction decode error" },
  2: { name: "OrderNotFound", description: "order not found" },
  3: { name: "NotOwner", description: "not the owner of the order" },
  4: { name: "UnauthorizedOracle", description: "unauthorized oracle signer" },
  5: { name: "Overflow", description: "arithmetic overflow" },
  6: { name: "InvalidPrice", description: "invalid price" },
  7: { name: "InvalidQuantity", description: "invalid quantity" },
  8: { name: "InvalidSide", description: "invalid side" },
  9: { name: "UnknownMarket", description: "unknown market" },
  10: { name: "StateCorruption", description: "engine state corruption" },
  11: { name: "InsufficientBalance", description: "insufficient balance" },
  12: {
    name: "InsufficientMargin",
    description: "post-trade equity below initial margin requirement",
  },
  13: {
    name: "UnauthorizedSigner",
    description: "unauthorized signer",
  },
  14: { name: "WithdrawalNotFound", description: "withdrawal not found" },
  15: {
    name: "WithdrawalAlreadyProcessed",
    description: "withdrawal already processed",
  },
  16: {
    name: "DuplicateDeposit",
    description: "duplicate deposit signature (replay protection)",
  },
  17: { name: "InvalidSignature", description: "invalid Ed25519 signature" },
  18: {
    name: "SignatureRequired",
    description: "signed (V2) envelope required",
  },
  19: {
    name: "AgentNotAuthorized",
    description: "signer is not the owner or an authorized agent",
  },
  20: {
    name: "AgentCannotWithdraw",
    description: "agent wallets cannot perform withdrawals",
  },
  21: {
    name: "InvalidNonce",
    description:
      "timestamp nonce failed replay-window validation — sign a fresh envelope",
  },
  22: { name: "MarketAlreadyExists", description: "market already exists" },
  23: {
    name: "InvalidMarketConfig",
    description: "invalid market configuration",
  },
  26: {
    name: "MarketClosedForTrading",
    description:
      "order on a conditional or binary book whose event is past settlement or resolved",
  },
  27: {
    name: "BinaryPriceOutOfRange",
    description:
      "prediction-binary order price outside the [0, 1_000_000] (= $1) range",
  },
  28: {
    name: "InvalidResolution",
    description:
      "resolve rejected — already resolved, before settlement, attachments still open, or outcome contradicts the oracle source",
  },
  29: {
    name: "PositionLimitExceeded",
    description:
      "fill would push the taker's net position past MarketConfig.max_position_size",
  },
  32: {
    name: "SettlementPriceMismatch",
    description:
      "net-delta margin grouping found legs of the same group with disagreeing settle prices (upstream data corruption)",
  },
  33: {
    name: "OracleNotApplicable",
    description:
      "the oracle action targets a conditional or prediction-binary book, which marks off its own trades and has no oracle layer",
  },
  34: {
    name: "PostOnlyWouldCross",
    description:
      "post-only order would have crossed the book — rejected to preserve maker semantics",
  },
  35: {
    name: "ReduceOnlyRefused",
    description:
      "A reduce-only order has nothing to reduce: the account holds no position on the market, or the order is on the position's side and would increase exposure. The log names which.",
  },
  37: {
    name: "UnpricedStale",
    description:
      "oracle for this market is older than MarketConfig.mark_price_max_oracle_age_ms; order placement, margin, and liquidation refuse to use a stale oracle (BE-33)",
  },
  38: {
    name: "UserLeverageBelowMarketIm",
    description:
      "SetUserMarketLeverage rejected: user_im_bps below market.im_bps. The engine only allows users to deleverage (more margin), never the other direction (BE-16)",
  },
  39: {
    name: "TickSizeViolation",
    description:
      "PlaceOrder price is not a multiple of MarketConfig.tickSize (BE-48)",
  },
  40: {
    name: "LotSizeViolation",
    description:
      "PlaceOrder/MarketOrder quantity is not a multiple of MarketConfig.lotSize (BE-48)",
  },
  42: {
    name: "FeeBpsOutOfRange",
    description: "fee bps value outside the [0, 10_000] basis-point range",
  },
  43: {
    name: "FeeOverrideStaleSeq",
    description:
      "fee override rejected — seq not strictly greater than last accepted",
  },
  44: {
    name: "ClientOrderIdNotFound",
    description:
      "cancel-by-client-order-id rejected because no active resting order exists for that owner/clientOrderId pair",
  },
  45: {
    name: "DuplicateClientOrderId",
    description:
      "place order rejected because an active resting order already uses that owner/clientOrderId pair",
  },
  46: {
    name: "InvalidClientOrderId",
    description:
      "clientOrderId 0 is reserved for absent IDs in exchange events; submit a positive 64-bit value",
  },
  47: {
    name: "FillOrKillWouldNotFill",
    description:
      "FOK place order rejected because visible crossing liquidity could not fill the whole order immediately",
  },
  48: {
    name: "InvalidCancelReplaceTarget",
    description:
      "cancel-replace rejected because exactly one of cancelOrderId or cancelClientOrderId must be supplied",
  },
  49: {
    name: "AmendBelowFilled",
    description:
      "amended total quantity is below the quantity already filled while the order rested",
  },
  51: OPEN_INTEREST_LIMIT_EXCEEDED,
  52: {
    name: "AdminGovernanceInactive",
    description:
      "admin governance action submitted while no admin signer registry exists on this chain; multisig administration is inactive and every governance path fails closed",
  },
  53: {
    name: "NotAdminSigner",
    description:
      "tx signer does not match the action's declared proposer/approver/rejecter/signer field, or is not a member of the current admin signer registry",
  },
  54: {
    name: "ProposalNotFound",
    description:
      "no admin proposal exists under this id (never created, or pruned from terminal retention)",
  },
  55: {
    name: "ProposalNotPending",
    description:
      "the admin proposal is already terminal — votes are only accepted while pending",
  },
  56: {
    name: "ProposalExpired",
    description:
      "the admin proposal passed its TTL — re-propose and collect fresh approvals",
  },
  57: {
    name: "DuplicateApproval",
    description:
      "this signer already approved the proposal (the proposer approves at creation)",
  },
  58: {
    name: "DuplicateRejection",
    description: "this signer already rejected the proposal",
  },
  59: {
    name: "ProposalRegistryVersionMismatch",
    description:
      "registry version differs from the current signer registry — re-read and re-sign",
  },
  60: {
    name: "ProposalContentMismatch",
    description:
      "approval context does not byte-match the stored proposal — rebuild from the proposals query",
  },
  61: {
    name: "InvalidAdminAction",
    description:
      "inner admin/emergency action is invalid: unknown or not-admitted arm, non-zero inner signer, or out-of-bounds field",
  },
  62: {
    name: "AdminActionTooLarge",
    description: "canonical inner action bytes exceed MAX_ADMIN_ACTION_BYTES",
  },
  63: {
    name: "TooManyPendingProposals",
    description: "MAX_PENDING_PROPOSALS admin proposals are already pending",
  },
  64: {
    name: "ProposalIdExhausted",
    description: "a governance id counter is exhausted; ids never wrap",
  },
  65: {
    name: "ConflictingVote",
    description:
      "the opposite vote already exists — votes are immutable and disjoint",
  },
  66: {
    name: "MarketIdOutOfRange",
    description:
      "market id exceeds the signed-32-bit identity bound (i32::MAX)",
  },
  67: {
    name: "EmergencyRateLimited",
    description:
      "per-signer emergency action bound reached within the rolling window",
  },
  68: {
    name: "EmergencyGlobalRateLimited",
    description:
      "chain-wide emergency action bound reached within the rolling window",
  },
  69: {
    name: "EmergencyActionRetired",
    description: "this emergency arm was retired; new submissions fail closed",
  },
  71: {
    name: "InvalidAdminRegistry",
    description:
      "proposed signer roster violates the registry invariants (threshold bounds, sorted unique members, roster size, version headroom)",
  },
  72: {
    name: "BridgeReceiptRegistryInactive",
    description:
      "receipt-gated withdrawal action while no operator receipt registry exists; the path fails closed",
  },
  73: {
    name: "BridgeReceiptInvalid",
    description:
      "operator quorum proof failed verification (structure, member count or signature)",
  },
  74: {
    name: "BridgeReceiptMismatch",
    description:
      "signed receipt does not bind to this withdrawal or deployment; the log names the field",
  },
  75: {
    name: "WithdrawalBelowMinimum",
    description:
      "net withdrawal amount is below the effective minimum (dust-griefing gate)",
  },
  77: {
    name: "UnpricedNoVerdict",
    description:
      "the oracle policy has no certified verdict for this market in this block (stale, unpriceable, or not yet committed) — mark-dependent actions are refused until a later block certifies a price",
  },
  82: {
    name: "UnpricedGuardUnset",
    description:
      "the oracle-guard gate is active and the market's max oracle age is unset; every mark-dependent action is refused until governance sets one",
  },
  83: {
    name: "SubAccountNotFound",
    description: "no sub-account for this master and id",
  },
  84: {
    name: "SubAccountAlreadyExists",
    description: "a sub-account with this master and id already exists",
  },
  85: {
    name: "SubAccountTransferSameAccount",
    description: "sub-account transfer from and to are the same account",
  },
  86: {
    name: "SubAccountTransferBothChildren",
    description: "neither side of the sub-account transfer is the master",
  },
  87: {
    name: "SubAccountTransferInsufficientBalance",
    description: "source sub-account balance is below the transfer amount",
  },
  88: {
    name: "SubAccountIdZero",
    description: "sub-account id zero is not valid",
  },
  89: {
    name: "SubAccountTransferZeroAmount",
    description: "sub-account transfer amount must be greater than zero",
  },
  92: { name: "EventAlreadyExists", description: "event id already exists" },
  93: { name: "EventNotFound", description: "no event under this id" },
  94: {
    name: "UnderlyingAlreadyAttached",
    description: "this underlying is already attached to the event",
  },
  95: {
    name: "TooManyAttachedConditionals",
    description: "the event's attachment cap is reached",
  },
  96: {
    name: "TooManyActiveEvents",
    description:
      "account would touch more events than the scenario margin engine can enumerate (per-account cap)",
  },
  97: {
    name: "UnpricedNoMark",
    description:
      "no mark price is available for the market: a conditional or prediction-binary book has no recent-trade EWMA and no oracle fallback value",
  },
  98: {
    name: "TriggerOrderIncompatible",
    description:
      "order cannot carry attached SL/TP (reduce-only order, ineligible market, or inactive feature)",
  },
  99: {
    name: "WithdrawalLimitExceeded",
    description:
      "the withdrawal would push the account's rolling-window outflow past the configured per-account cap — the attempted debit, the cap, and when the oldest in-window outflow expires are in the log; capacity returns as in-window outflows age out",
  },
  100: {
    name: "AccountOrderCapReached",
    description:
      "the account already holds the maximum number of resting orders — cancel one before placing another",
  },
  102: {
    name: "InsuranceFundingReplayed",
    description:
      "Insurance-fund funding id has already executed; each funding id executes at most once.",
  },
  103: {
    name: "InsuranceWithdrawalReplayed",
    description: "Insurance withdrawal id has already executed.",
  },
  104: {
    name: "MarketlessInsurancePool",
    description: "Insurance transfer pool has no registered market.",
  },
  105: {
    name: "InsufficientInsuranceBalance",
    description: "Insurance withdrawal would make the pool balance negative.",
  },
  106: {
    name: "InsuranceTransferZeroAccount",
    description:
      "Insurance transfer names the zero account; a funding source or withdrawal recipient must be a real 20-byte address.",
  },
  107: {
    name: "InsuranceAllocationCount",
    description:
      "Insurance transfer must carry between 1 and the per-transfer allocation cap (8) allocations.",
  },
  108: {
    name: "InsuranceAllocationOrder",
    description:
      "Insurance transfer allocations must list each pool once, in strictly ascending pool order.",
  },
  109: {
    name: "InsuranceAllocationZeroAmount",
    description:
      "An insurance transfer allocation is zero; every allocation moves a positive amount.",
  },
  110: {
    name: "InsuranceAmountExceedsI64",
    description:
      "An insurance transfer amount, or their sum, exceeds the ledger's signed 64-bit bound.",
  },
  111: {
    name: "LiquidationRefused",
    description:
      "A liquidation attempt was refused (a changed position, a malformed book or an unavailable reference) and kept no writes; the liquidation_failed event's refusal names why.",
  },
  114: {
    name: "InsuranceActionRefused",
    description:
      "Governed insurance action is undecodable, not canonical, not permitted for an insurance account, or not owned by the pool's insurance account.",
  },
  115: {
    name: "LiquidationBatchTooManyOwners",
    description:
      "LiquidateAccounts names more owners than one batch may; split the owners across batches.",
  },
  116: {
    name: "LiquidationBatchOverBudget",
    description:
      "The owners a LiquidateAccounts batch names hold more positions together than its position budget; the batch is refused whole, so name fewer owners.",
  },
  124: {
    name: "EventPoolMismatch",
    description:
      "AttachConditional names an underlying whose insurance pool differs from the event's; an event and its conditionals share one pool.",
  },
  125: {
    name: "ConditionalLotOffUnderlyingGrid",
    description:
      "A lot_size change would leave an unresolved event's conditional lot not a multiple of its underlying perpetual's lot.",
  },
  130: {
    name: "MarketReduceOnly",
    description:
      "The market is reduce-only: an order or fill there must shrink its owner's position.",
  },
  131: {
    name: "MarketDelisted",
    description: "The market is delisted and takes no orders.",
  },
  132: {
    name: "MarketStatusTransitionRefused",
    description:
      "SetMarketStatus or PauseMarket names a move the market cannot make: any market moves Trading to Halted and back; a perpetual also moves Trading or Halted to ReduceOnly and back, then ReduceOnly to Delisted.",
  },
  133: {
    name: "MarketBacksLiveEvent",
    description:
      "The perpetual backs a Conditional on an unresolved event and cannot wind down until the event resolves.",
  },
  134: {
    name: "MarketHalted",
    description:
      "The market is halted and takes no orders or fills; cancels still work.",
  },
  135: {
    name: "OffCurveWithdrawalDestination",
    description:
      "Withdrawal destination must be an on-curve Solana wallet owner; no funds were debited.",
  },
  136: {
    name: "PositionEpochMismatch",
    description:
      "expected_position_epoch is not the position's current epoch: the position was reopened or flipped since it was read (a now-flat position is refused with 139 on set and 137 on cancel). Re-read the position and resubmit.",
  },
  137: {
    name: "TriggerBracketNotFound",
    description:
      "The account has no stop-loss/take-profit bracket on this market, so there is nothing to cancel.",
  },
  138: {
    name: "TriggerAlreadyCrossed",
    description:
      "A stop-loss or take-profit price is already crossed at placement and would fire at once: a long's stop must sit below the reference price and its take-profit above, a short's the reverse.",
  },
  139: {
    name: "PositionNotFound",
    description:
      "The account holds no position on this market. A position opened by an order in the same block does not exist yet when triggers run; resubmit in a later block.",
  },
  140: {
    name: "AccountPositionCapReached",
    description:
      "The account already holds positions on the maximum number of markets; close one before opening another.",
  },
  141: {
    name: "SubAccountCapReached",
    description:
      "The master already owns the maximum number of sub-accounts; no sub-account was created.",
  },
  142: {
    name: "WorkCapReached",
    description:
      "A chain-wide bound on consensus work is full (resting orders, live positions, markets or sub-accounts); the log names which. Retry once capacity frees.",
  },
  143: {
    name: "UserImAboveNotional",
    description:
      "User-selected initial margin is above 10000 bps (below 1x leverage); pick a ratio between the market's and 10000, or 0 to clear.",
  },
  144: {
    name: "BridgePaused",
    description:
      "The bridge is paused by the admin quorum; payout records and bridge votes refuse until UnpauseBridge clears the flag.",
  },
  145: {
    name: "WithdrawalPayoutCleared",
    description:
      "The payout record names a Squads payout the dead votes already cleared from this withdrawal; record a new payout proposal instead.",
  },
  146: {
    name: "BridgeVoteInvalid",
    description:
      "A bridge vote failed verification: bad signature, or a vote naming a non-current registry epoch.",
  },
  147: {
    name: "BridgeUnauthorizedOperator",
    description:
      "The signer is not a bridge operator: no key of the named operator registry signed the payout record.",
  },
  148: {
    name: "BridgePayoutReportInvalid",
    description:
      "A payout record failed its binding checks: the governed Squads payout configuration is unset or its address differs from the record's vault field, the deployment or chain is not this bridge's, or the epoch is after the current one or no longer retained.",
  },
  149: {
    name: "WithdrawalQuarantined",
    description:
      "The withdrawal held a payout record of the retired lease model at the upgrade and is quarantined; it refuses payout records until operators resolve it.",
  },
  150: {
    name: "WithdrawalPayoutSlotOccupied",
    description:
      "The withdrawal already has a recorded payout; a new one needs the recorded payout voted dead first.",
  },
  151: {
    name: "DepositReceiptLimitExceeded",
    description:
      "The vote-credited deposit would pass the SetDepositReceiptLimit per-deposit maximum or rolling-window cap; the agreed deposit is parked or queued instead, and the queue credits it once the window has room.",
  },
  153: {
    name: "OwnerPendingWithdrawalsFull",
    description:
      "The owner already holds the most pending withdrawals one owner may; the request was refused before any debit. Retry once one settles.",
  },
  154: {
    name: "PayoutRecordedForAnotherWithdrawal",
    description:
      "The Squads payout (vault, transaction index) already settled another withdrawal Paid; one payout settles one withdrawal, so this payout record or Paid vote is refused.",
  },
  155: {
    name: "MarketSettingsChanged",
    description:
      "A quorum UpdateMarketFees names a settings sequence its market is not at, as when the settings changed after the proposal was made. Re-read the market's settings_sequence and propose the change again.",
  },
  156: {
    name: "PostOnlyNotResting",
    description:
      "A post-only order with IOC or FOK time in force: it may neither take nor rest, so it could never fill.",
  },
  159: {
    name: "EventSettlesByQuorum",
    description:
      "ResolveEvent for an event no MarketOracle rule decides. Settle it through the admin quorum's SettleEvent or VoidEvent.",
  },
  160: {
    name: "KeyNotRegistered",
    description:
      "The version 3 envelope names an address with no registered key. Send RegisterKey first; the key can sign from the next block.",
  },
  161: {
    name: "ValidatorSetRefused",
    description:
      "A SetValidators the engine cannot apply: an empty or duplicated set, more than 100 addresses, a power of 0, powers adding up to more than CometBFT accepts, an address with no registered key, a chain with no recorded validator set, or a change still pending. The refusal names which.",
  },
  162: {
    name: "BatchNotAllowed",
    description:
      "An ML-DSA-65 key signed a batch: a list of more than one order, cancel or amend, or a basket of more than one leg. Send them one at a time, or approve an Ed25519 or FN-DSA-512 agent to batch.",
  },
  255: { name: "InternalError", description: "unexpected runtime failure" },
};

/**
 * Translate a `TxResult.code` to the corresponding `ExecError` variant
 * info. Returns `null` for code 0 (success) or codes that have no entry
 * in the table (treat as unknown).
 *
 * Example:
 *   const r = await client.placeOrder(...);
 *   if (r.code !== 0) {
 *     const err = decodeExecError(r.code, r.log);
 *     console.error(`${err?.name ?? "Unknown"} (code ${r.code}): ${err?.description ?? r.log}`);
 *   }
 */
const OPEN_INTEREST_LOG_PREFIX = "open interest limit exceeded on market ";

export function decodeExecError(
  code: number,
  log?: string,
): ExecErrorInfo | null {
  if (code === 0) return null;
  if (code === 50) {
    if (log?.startsWith(OPEN_INTEREST_LOG_PREFIX)) {
      return OPEN_INTEREST_LIMIT_EXCEEDED;
    }
    return SLIPPAGE_EXCEEDED;
  }
  return TABLE[code] ?? null;
}

/**
 * Returns just the variant name for a code, or `"UnknownError"` if the
 * code isn't in the table. Useful when you want to log a stable error
 * tag without rendering the full description.
 */
export function execErrorName(code: number, log?: string): string {
  if (code === 0) return "Ok";
  return decodeExecError(code, log)?.name ?? "UnknownError";
}

/**
 * Non-success gateway HTTP response; its unconsumed body remains available to
 * callers. `detail` is the gateway's own error text, when the caller already
 * read it; the message carries it in place of the bare `errorCode`.
 */
export class GatewayHttpError extends Error {
  public readonly errorCode: string | undefined;
  constructor(
    public readonly status: number,
    public readonly response: Response,
    errorCode?: string,
    detail?: string,
  ) {
    const reason = detail ?? errorCode;
    super(
      reason
        ? `Gateway request failed (${status}): ${reason}`
        : `Gateway request failed (${status})`,
    );
    this.name = "GatewayHttpError";
    this.errorCode = errorCode;
  }
}

/**
 * The gateway refused a `/ws` subscription with an `error` frame (for example
 * an unknown market). `code` and `gatewayMessage` are the frame's own fields.
 */
export class FeedSubscriptionError extends Error {
  constructor(
    public readonly channel: string,
    public readonly gatewayMessage: string,
    public readonly code?: number,
  ) {
    super(
      code === undefined
        ? `Gateway refused the ${channel} subscription: ${gatewayMessage}`
        : `Gateway refused the ${channel} subscription (${code}): ${gatewayMessage}`,
    );
    this.name = "FeedSubscriptionError";
  }
}

/**
 * Type guard: true when the error is a 503 `GatewayHttpError` whose
 * `errorCode` is `"MissingMark"` — a required oracle mark was unavailable
 * for account valuation. Callers should retry after the oracle recovers.
 */
export function isMissingMark(error: unknown): error is GatewayHttpError {
  return (
    error instanceof GatewayHttpError &&
    error.status === 503 &&
    error.errorCode === "MissingMark"
  );
}
