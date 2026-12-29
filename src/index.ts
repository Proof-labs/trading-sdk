export { decodeFinalizedReadWitness, verifyWitness } from "./bounded-read.js";
export {
  openWithdrawalProgressSession,
  readWithdrawalProgress,
  revokeWithdrawalProgressSession,
  type WithdrawalProgressSigner,
  type WithdrawalProgressSession,
  type WithdrawalProgress,
  type WitnessedWithdrawalProgress,
} from "./withdrawal-progress.js";
export {
  decodeInsuranceFundHistory,
  type InsuranceFundHistoryParams,
  type InsuranceFundHistoryPage,
  type InsuranceHistoryCoordinate,
  type InsuranceHistoryEvent,
  type InsuranceHistoryPhase,
  type InsuranceHistoryStream,
} from "./insurance-fund-history.js";
export { GatewayReadError } from "./errors.js";
export type { FinalizedAuthorizedAgents } from "./authorized-agents.js";
export type {
  EventView,
  MarketStatusReading,
  MarketView,
  MarketsSnapshotView,
} from "./markets-snapshot-view.js";
export type {
  FinalizedInsuranceFunds,
  FinalizedInsuranceFund,
  InsuranceFundLedger,
  InsuranceFundPosition,
  InsurancePositionNotional,
} from "./insurance-funds.js";
export {
  hexAddress,
  hash32,
  marketId,
  type HexAddress,
  type Hash32Hex,
  type MarketId,
} from "./read-values.js";
// Types
export {
  type FinalizedAccountInfo,
  type FinalizedAccountState,
  type FinalizedAgentAuthorization,
  type FinalizedRecentNonces,
  type FinalizedOpenOrders,
  type FinalizedOpenOrdersOptions,
  type RawOpenOrder,
} from "./finalized-account-reads.js";
export type {
  FinalizedMarketsSnapshot,
  FinalizedFinancialState,
} from "./finalized-state-reads.js";
export type {
  BoundedReadOptions,
  FinalizedReadWitness,
} from "./bounded-read.js";
export type {
  TransactionEvidence,
  TransactionEvidenceEvent,
  TransactionEvidenceSelection,
} from "./committed-transaction.js";
export type { BlockEvidenceHeader } from "./block-header.js";
export type {
  BlockResultsEvidence,
  BlockResultsRange,
  BlockResultsRangeSelection,
  BlockResultsWindow,
  BlockTransactionEvidence,
  BlockResultsWindowSelection,
} from "./block-results-window.js";
export {
  type FinalizedOrderbook,
  type FinalizedOrderbookDepth,
  type FinalizedOrderbookOptions,
} from "./finalized-orderbook.js";
export {
  type ParticipantTrade,
  type TradeHistoryOptions,
  type TradeHistoryPage,
} from "./trade-history.js";
export { type RecentTrade, type RecentTradesOptions } from "./recent-trades.js";
export {
  type AccountEvent,
  type AccountEventsOptions,
  type AccountEventsPage,
  type FundingPayment,
  type FundingPaymentsOptions,
  type FundingPaymentsPage,
} from "./account-history.js";
export {
  projectWithdrawalHistoryEffects,
  type WithdrawalHistoryEffect,
} from "./withdrawal-accounting-history.js";
export {
  type Address,
  Side,
  TimeInForce,
  ActionType,
  type ActionTypeValue,
  type Action,
  type TraderAction,
  type OperatorAction,
  type PlaceOrder,
  type CancelOrder,
  type CancelClientOrder,
  type PlaceOrders,
  type CancelOrders,
  type CancelClientOrders,
  type AmendEntry,
  type AmendOrders,
  type OrderEntry,
  type LimitOrderEntry,
  type MarketOrderEntry,
  MAX_ORDERS_PER_BATCH,
  type CancelAllOrders,
  type CancelReplaceOrder,
  type AmendOrder,
  type AtomicBasketLeg,
  type AtomicBasketOrder,
  type MarketOrder,
  type MarketsSnapshot,
  type MarketOpenInterest,
  type CreateMarket,
  type SubmitOracleObservation,
  type ConfigureOraclePolicy,
  type WithdrawRequest,
  type DepositLocator,
  type VoteWithdrawalPaid,
  type VoteWithdrawalPayoutDead,
  type VoteDeposit,
  type TriggerLimb,
  type SetPositionTriggers,
  type CancelPositionTriggers,
  type RetiredTriggerMarketConfig,
  type DecodedAdminAction,
  type RetiredAdminAction,
  type DecodedAction,
  type SetOracleGuards,
  type FundInsuranceFund,
  type InsuranceFundAllocation,
  type WithdrawInsuranceFund,
  type VoidEvent,
  type SettleEvent,
  type SetMarketStatus,
  type QuorumUpdateMarketFees,
  type AccountFeeOverrideChange,
  type MarketSettingsChange,
  type MarketStatus,
  type FundLimits,
  type LiquidationConfig,
  type LiquidationConfigInfo,
  type SetLiquidationConfig,
  type SetMarginOffsetPolicy,
  type MarginOffsetPair,
  type ScheduleUpgrade,
  type CancelUpgrade,
  type ApproveAgent,
  type RevokeAgent,
  KeyScheme,
  type RegisteredPublicKey,
  type Validator,
  type RegisterKey,
  type SetValidators,
  type ValidatorPower,
  type EventOracleSource,
  type PriceComparison,
  type ResolveEvent,
  type CreateEvent,
  type AttachConditional,
  type AttachedConditional,
  type EventInfo,
  type EventStatus,
  type CreateSubAccount,
  type SubAccountTransfer,
  type RecordWithdrawalPayout,
  type VotePauseBridge,
  type SetBridgePayoutConfig,
  type SetDepositReceiptLimit,
  type SetWithdrawalPolicy,
  type BridgePayoutConfig,
  type BridgeStatus,
  type OperatorMember,
  type OperatorRegistry,
  type PayoutVerdict,
  type WithdrawalPayoutVote,
  type WithdrawalPayoutReport,
  type PendingWithdrawal,
  type ClearedPayout,
  type PendingWithdrawalPage,
  type PendingDepositVote,
  type AgreedDeposit,
  type QueuedDeposit,
  type QueuedDepositPage,
  type ParkCause,
  type ParkedDeposit,
  type ParkedDepositPage,
  type PendingDeposit,
  type PendingDepositPage,
  type SetUserMarketLeverage,
  type GovernanceAction,
  type AdminAction,
  type AdminBatchItem,
  type EmergencyAction,
  type UpdateAdminSignerRegistry,
  type CancelAllOrdersForAccount,
  type ProposeAdminAction,
  type ApproveAdminAction,
  type RejectAdminAction,
  type EmergencyAdminAction,
  type AdminSignerRegistry,
  type AuthoritiesSnapshot,
  type PendingUpgradePlan,
  type ExecutedUpgrade,
  type UpgradesInfo,
  type NodeVersion,
  type ExpiryReason,
  type ProposalStatus,
  type ProposalDisplayInfo,
  type ProposalPage,
  Branch,
  Outcome,
  type TxResult,
  type CloseOutcome,
  type TxOutcome,
  type GatewayRefusalCode,
  type TxEvent,
  type ExchangeEvent,
  type OrderPlacedEvent,
  type OrderCancelledEvent,
  type CancelReason,
  type OrderMigratedEvent,
  type PositionMigratedEvent,
  type TradeExecutedEvent,
  type PositionUpdatedEvent,
  type PositionClosedEvent,
  type PriceUpdatedEvent,
  type FundingAppliedEvent,
  type FundingSettledEvent,
  type AccountLiquidatedEvent,
  type InsuranceFundUpdatedEvent,
  type PositionAutoDeleveragedEvent,
  type MarketCreatedEvent,
  type AdlQueueEntry,
  type Ticker,
  type Orderbook,
  type OrderbookLevel,
  type OpenOrder,
  type TriggerKind,
  type StoredTriggerKind,
  type TriggerLimbState,
  type TriggerOutcomeReason,
  type TriggerEvaluation,
  type StoredTriggerLimb,
  type TriggerMarketConfig,
  type TriggerEffectiveAvailability,
  type TriggerEffectiveAvailabilityKind,
  type PositionTriggerBracket,
  type PositionTriggerInfo,
  type TriggerStatus,
  type TriggerHistoryTime,
  type PositionTriggerHistoryFilters,
  type TriggerMarketHistoryFilters,
  type PositionTriggerHistoryEventType,
  type TriggerMarketHistoryEventType,
  type TriggerHistoryEventType,
  type TriggerHistoryPayloadBase,
  type OwnerTriggerHistoryPayloadBase,
  type PendingTriggerHistoryPayloadBase,
  type PendingTriggersAttachedHistoryPayload,
  type PendingTriggersDiscardedHistoryPayload,
  type PendingTriggerDiscardReason,
  type TriggerHistoryLimbKind,
  type TriggerExecutionResult,
  type PositionTriggersSetHistoryPayload,
  type PositionTriggersCancelledHistoryPayload,
  type PositionTriggersInvalidatedHistoryPayload,
  type PositionTriggerActivatedHistoryPayload,
  type PositionTriggerExecutedHistoryPayload,
  type PositionTriggerDeferredHistoryPayload,
  type TriggerMarketDeferredHistoryPayload,
  type TriggerMarketResumedHistoryPayload,
  type TriggerHistoryEvent,
  type PositionTriggerHistoryEvent,
  type TriggerMarketHistoryEvent,
  type PositionTriggerHistoryPage,
  type TriggerMarketHistoryPage,
  type AccountInfo,
  type AccountView,
  type AccountSnapshot,
  type PositionSummary,
  type UnpricedPosition,
  type SettlementReferenceUnavailable,
  type PositionInfo,
  type MarketConfig,
  type MarketListing,
  type RefusedMarketRow,
  type EventListing,
  type RefusedEventRow,
  type MarkSourceMode,
  type BindingScenarioEntry,
  type HistoryCashFlow,
  type HistoryFill,
  type HistoryFillsPage,
  type HistoryResolution,
  type ConversionFallbackReason,
  type HistoryPositionSnapshot,
  type HistoryPosition,
  type HistoryPositionsPage,
  type WithdrawalStatus,
  type WithdrawalRecord,
  type MarketKind,
  type FeeTier,
  type AgentApprovedEvent,
  type AgentRevokedEvent,
  type FeesCollectedEvent,
} from "./types.js";

export {
  MAX_TRIGGER_SLIPPAGE_BPS,
  ENGINE_TRIGGER_SLIPPAGE_CEILING_BPS,
  validateSetPositionTriggers,
  validateCancelPositionTriggers,
  validateOrderTriggers,
  type OrderTriggerFields,
  decodePositionTriggerInfos,
  decodeTriggerStatusJson,
} from "./triggers.js";

export { validateSetOracleGuards } from "./oracle-guards.js";
export {
  MAX_TICKER_LEN,
  InvalidTickerError,
  checkTicker,
  tickerRefusalMessage,
  validateTicker,
  type TickerRefusal,
} from "./ticker.js";
export {
  checkEventQuestion,
  deriveEventLabel,
  disambiguateEventLabels,
  eventLabelRefusalMessage,
  type EventLabelEvent,
  type EventLabelOptions,
  type EventLabelRefusal,
  type EventLabelResult,
  type EventLabelRule,
} from "./event-label.js";
export { validateScheduleUpgrade } from "./upgrade-plan.js";
export {
  MAX_MARGIN_OFFSET_PAIRS,
  MAX_MARGIN_OFFSET_RATE_BPS,
  decodeMarginOffsetEvent,
  validateSetMarginOffsetPolicy,
  type MarginOffsetEvent,
  type MarginOffsetPairConfiguredEvent,
  type MarginOffsetPolicySetEvent,
} from "./margin-offsets.js";
export {
  INITIAL_FUND_LIMITS,
  INITIAL_TAKEOVER_DISCOUNT_BPS,
  MAX_PARTIAL_PENALTY_BPS,
  MAX_TAKEOVER_DISCOUNT_BPS,
  RATIO_ONE_BPS,
  validateLiquidationConfig,
  validateSetLiquidationConfig,
} from "./liquidation-config.js";
export {
  ADL_SKIP_REASONS,
  LIQUIDATION_MODES,
  LIQUIDATION_PROGRESS_OUTCOMES,
  LIQUIDATION_REFUSALS,
  LIQUIDATION_REFUSED_CODE,
  decodeLiquidationEvent,
  type AdlCounterpartySkippedEvent,
  type AdlSkipReason,
  type LiquidationConfigSetEvent,
  type LiquidationEvent,
  type LiquidationEventInput,
  type LiquidationFailedEvent,
  type LiquidationMode,
  type LiquidationProgress,
  type LiquidationProgressReportedEvent,
  type LiquidationRefusal,
  type PartialLiquidationFeeEvent,
  type PositionLiquidatedEvent,
} from "./liquidation-events.js";
export type { AbciEventInput } from "./abci-event.js";
export {
  cancellationsOf,
  decodeOrdersEvent,
  orderCancellations,
  orderPlacements,
  placementsOf,
  type CancelOrdersResult,
  type CancelTarget,
  type OrderCancellation,
  type OrdersEvent,
  type OrderPlacement,
  type OrdersCancelledEvent,
  type OrdersPlacedEvent,
  type PlaceOrdersResult,
  type UnfilledReason,
} from "./order-lists.js";
export {
  decodeVoidSettlementEvent,
  type ConditionalVoidSettledEvent,
  type EventVoidedEvent,
  type VoidSettlementEvent,
} from "./void-events.js";
export {
  LIQUIDATION_HISTORY_EVENT_TYPES,
  decodeLiquidationHistoryPage,
  liquidationHistorySearchParams,
  type LiquidationHistoryEventType,
  type LiquidationHistoryFilters,
  type LiquidationHistoryPage,
  type LiquidationHistoryRow,
} from "./liquidation-history.js";
export {
  ORDER_SUMMARY_MAX_MARKETS,
  decodeOrderSummaryPage,
  orderSummarySearchParams,
  type OrderSummary,
  type OrderSummaryFilters,
  type OrderSummaryPage,
} from "./order-summaries.js";
export {
  decodeHoldingStepPage,
  holdingStepOwners,
  holdingStepSearchParams,
  type HoldingStep,
  type HoldingStepFilters,
  type HoldingStepKind,
  type HoldingStepClose,
  type HoldingStepOpen,
  type HoldingStepPage,
  type HoldingStepStep,
} from "./holding-steps.js";

export {
  BINARY_PRICE_MAX,
  BinaryPriceError,
  type BinaryErrorName,
  type BinaryPositionView,
  type NoOrder,
  binaryPositionView,
  yesLimb,
  yesOrder,
  yesSide,
} from "./binary.js";

export {
  decodePositionTriggerHistoryPage,
  decodeTriggerMarketHistoryPage,
  positionTriggerHistorySearchParams,
  triggerMarketHistorySearchParams,
} from "./trigger-history.js";

// Codec
export {
  ENVELOPE_VERSION,
  REGISTERED_ENVELOPE_VERSION,
  type RegisteredKey,
  signAndEncodeRegistered,
  registeredSigningMessage,
  encodeRegisteredTx,
  type DecodedTx,
  encodeSignedTx,
  signAndEncode,
  signEnvelopeFromPayload,
  encodePayloadBytes,
  isSubmittableAction,
  isSubmittableAdminAction,
  decodeTx,
  decodeSigningMessage,
  type DecodedSigningMessage,
  peekActionType,
  adminProposalContentHash,
  type AdminProposalContext,
} from "./codec.js";
// WASM codec/signing core init. `await ready()` once before any codec/signing
// call (the `ExchangeClient` does this for you). See ADR 0001.
export { ready } from "./wasm-loader.js";

// Governance read-model decoders. Exported so a caller holding raw proxy
// bytes (an offline signer tool reconstructing an approval, say) can decode
// them with the same pinned implementation the client uses, rather than
// re-deriving the engine's positional layout by hand.
export {
  decodeAdminAction,
  decodeAdminSignerRegistry,
  decodeAdminSignerRegistryInfo,
  decodeAuthoritiesSnapshot,
  decodeUpgradesInfo,
  decodeLiquidationConfigInfo,
  decodeNodeVersion,
  decodeProposalPage,
  decodeProposalDisplayInfo,
  decodeProposalStatus,
} from "./governance-query.js";
export { fetchChainId } from "./client.js";

// Bridge custody: the messages bridge operators sign, and the canonical
// bridge-core v1 payload the engine's withdrawal authorization binds.
export {
  VAULT_TIER_COLD,
  VAULT_TIER_HOT,
  VAULT_TIER_WARM,
  WITHDRAWAL_AUTHORIZATION_LEN,
  encodeWithdrawalAuthorization,
  withdrawalAuthorizationDigest,
  bridgeMessagePreimage,
  signVoteWithdrawalPaid,
  signRecordWithdrawalPayout,
  signVoteWithdrawalPayoutDead,
  signVoteDeposit,
  signVotePauseBridge,
  type BridgeBinding,
  type SignedBridgeBinding,
  type BridgeMessageFields,
  type BridgeMessageSigner,
  type BridgeSigner,
  type PayoutIdentity,
  type WithdrawalAuthorizationV1,
} from "./bridge.js";

// Errors
export {
  FeedSubscriptionError,
  GatewayHttpError,
  isMissingMark,
  type ExecErrorInfo,
  ExecErrorCode,
  decodeExecError,
  execErrorName,
} from "./errors.js";

// Registered keys (version 3 envelopes)
export {
  generateRegisteredKey,
  registeredPublicKey,
  registeredAddress,
} from "./registered-keys.js";

// Crypto
export {
  generateKeypair,
  getPublicKey,
  pubkeyToOwner,
  deriveSubAccount,
  SUB_ACCOUNT_DERIVATION_DOMAIN,
  ownerToHex,
  hexToBytes,
  bytesToHex,
  signingMessage,
  sign,
  verify,
  chainIdFromString,
  UNBOUND_CHAIN_ID,
  DOMAIN_PREFIX,
} from "./crypto.js";

// Client
export { ExchangeClient, type ExchangeClientOptions } from "./client.js";
export {
  defaultExchangeHttpTransport,
  exchangeHttpPriorityForAction,
  type ExchangeHttpPriority,
  type ExchangeHttpPurpose,
  type ExchangeHttpRequestContext,
  type ExchangeHttpTransport,
} from "./http-transport.js";
export {
  decodeOraclePermissions,
  ORACLE_DIAGNOSTIC_BITS,
  ORACLE_FAULT_BITS,
} from "./oracle-permissions.js";
export {
  decodeFinancialState,
  type FinancialStateSelection,
  type FinancialState,
  type FinancialAccountState,
  type FinancialMarketState,
  type FinancialStateView,
  type AccountLedger,
  type FeeOverrideSeqRead,
  type MarketLedger,
  type LedgerPosition,
} from "./financial-state.js";
export {
  decodeAccountState,
  type AccountState,
  type RawAccountPosition,
} from "./account-state.js";
export { decodeFundingInfo, type FundingInfo } from "./funding.js";
export type {
  OraclePermissions,
  OraclePolicyEpoch,
  OraclePolicySource,
  CommittedOracleVerdict,
  OracleVerdictStatus,
  OracleVerdictReason,
  OracleSelectedSource,
  OracleVerdictDiagnostic,
} from "./oracle-permissions.js";
export { type FinalizedOraclePermissions } from "./finalized-oracle-read.js";

export {
  GatewayFeed,
  type GatewayFeedOptions,
  type AccountFeedAuth,
  type AccountAuthProvider,
  type WebSocketLike,
  type WebSocketFactory,
} from "./feed.js";
export type {
  FeedChannel,
  FeedOrderbookLevel,
  OrderbookSnapshotFrame,
  OrderbookUpdateFrame,
  OrderbookFrame,
  TradeFrame,
  AccountSnapshotFrame,
  AccountEventFrame,
  AccountFrame,
  FeedFrame,
  FeedErrorFrame,
  FeedState,
} from "./feed-types.js";
export type {
  AccountEventKey,
  AccountRecoveryStatus,
} from "./account-recovery.js";
export {
  type GatewayReads,
  type GatewayReadOptions,
  type GatewayFetch,
  type HistoryWindow,
  type OwnerHistoryParams,
  type CandleHistoryParams,
  type AccountEventsParams,
  type ExplorerBlocksParams,
} from "./gateway-reads.js";
export {
  decodeSubAccountList,
  type SubAccountListRow,
} from "./sub-accounts.js";
export type { ExternalSigner } from "./client.js";
export type {
  PortfolioHistoryOptions,
  PortfolioHistoryPage,
} from "./portfolio-history.js";
export {
  DEPOSIT_ADDRESS_ERROR_CODES,
  DEPOSIT_ADDRESS_TIMEOUT_MS,
  isDepositAddressErrorCode,
  type DepositAddressErrorCode,
  type DepositAddressReady,
} from "./deposit-address.js";
export {
  queryOraclePriceHistoryPage,
  type OraclePriceHistoryPoint,
  type OraclePriceHistoryPage,
  type OraclePriceHistoryOptions,
} from "./oracle-price-history.js";
export {
  queryEventsCreated,
  type EventCreatedQueryOptions,
  type EventCreatedRecord,
} from "./event-created-history.js";
export {
  queryEventVoided,
  type EventVoidedQueryOptions,
} from "./event-voided-history.js";

export {
  queryMarketStats,
  decodeMarketStatsResponse,
  type MarketStatsResponse,
  type MarketStats,
  type MarketStatsStatus,
} from "./market-stats.js";
