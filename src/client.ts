import {
  GatewayFeed,
  type GatewayFeedOptions,
  type AccountFeedAuth,
} from "./feed.js";
import type {
  AccountFrame,
  FeedErrorFrame,
  OrderbookFrame,
  OrderbookSnapshotFrame,
  TradeFrame,
} from "./feed-types.js";
import {
  portfolioHistorySearchParams,
  decodePortfolioHistoryPage,
  type PortfolioHistoryOptions,
  type PortfolioHistoryPage,
} from "./portfolio-history.js";
import {
  queryOraclePriceHistoryPage,
  type OraclePriceHistoryOptions,
  type OraclePriceHistoryPage,
} from "./oracle-price-history.js";
import type { GatewayFetch } from "./gateway-reads.js";
import { TypedGatewayReads } from "./typed-gateway-reads.js";
import {
  recoveringAccountHandler,
  type AccountHistoryPage,
  type AccountHistoryRow,
  type AccountRecoveryStatus,
} from "./account-recovery.js";
import {
  FeedSubscriptionError,
  GatewayHttpError,
  GatewayReadError,
} from "./errors.js";
import {
  decodeCashFlowEvents,
  decodeHistoryPositionsPage,
  historyInterval,
  historyOwner,
  historySearchParams,
} from "./history.js";
import {
  ACCOUNT_EVENTS_MAX_BYTES,
  accountEventsParams,
  decodeAccountEventsPage,
  decodeFundingPaymentsPage,
  fundingPaymentsSearchParams,
  type AccountEventsOptions,
  type AccountEventsPage,
  type FundingPaymentsOptions,
  type FundingPaymentsPage,
} from "./account-history.js";
import {
  decodeRecentTrades,
  recentTradesLimit,
  type RecentTrade,
  type RecentTradesOptions,
} from "./recent-trades.js";
import {
  asReadError,
  boundedGatewayJson,
  type BoundedReadOptions,
} from "./bounded-read.js";
import {
  decodeLiquidationHistoryPage,
  liquidationHistorySearchParams,
  type LiquidationHistoryFilters,
  type LiquidationHistoryPage,
} from "./liquidation-history.js";
import {
  decodeOrderSummaryPage,
  orderSummarySearchParams,
  type OrderSummaryFilters,
  type OrderSummaryPage,
} from "./order-summaries.js";
import {
  decodeHoldingStepPage,
  holdingStepOwners,
  holdingStepSearchParams,
  type HoldingStepFilters,
  type HoldingStepPage,
} from "./holding-steps.js";
import {
  accountInfoFromWasm,
  accountViewFromWasm,
  financialStateViewFromWasm,
  openOrdersFromWasm,
  eventInfoFromWasm,
  marketConfigFromWasm,
  bridgeStatusFromWasm,
  bridgePayoutConfigFromWasm,
  validatorsFromWasm,
  agreedDepositsFromWasm,
  parkedDepositsFromWasm,
  bridgeRegistryFromWasm,
  pendingWithdrawalsFromWasm,
  pendingDepositsFromWasm,
  mapOrderEntries,
  toWasmFields,
} from "./codec-adapter.js";
import {
  signAndEncode,
  signAndEncodeRegistered,
  type RegisteredKey,
  encodePayloadBytes,
  encodeSignedTx,
  rejectFloats,
} from "./codec.js";
import {
  registeredAddress,
  registeredPublicKey,
  signRegisteredMessage,
} from "./registered-keys.js";
import { decodeAccountState, type AccountState } from "./account-state.js";
import { decodeFundingInfo, type FundingInfo } from "./funding.js";
import {
  bindFinancialStateView,
  canonicalFinancialSelection,
  fetchFinancialState,
  type FinancialState,
  type FinancialStateSelection,
  type FinancialStateView,
} from "./financial-state.js";
import { getWasm, ready as initWasm, type WasmCore } from "./wasm-loader.js";
import {
  txEngineError,
  txFromEngineCode,
  txFromQueryResponse,
  txOk,
  txRefusal,
  txTimeout,
  txTransportError,
} from "./tx-result.js";
import {
  getPublicKey,
  pubkeyToOwner,
  ownerToHex,
  bytesToHex,
  sign,
  verify,
  signingMessage,
  UNBOUND_CHAIN_ID,
  chainIdFromString,
} from "./crypto.js";
import type {
  Action,
  TxEvent,
  TxResult,
  CloseOutcome,
  PlaceOrder,
  OrderEntry,
  MarketOrder,
  AccountInfo,
  AccountSnapshot,
  HistoryCashFlow,
  HistoryFillsPage,
  HistoryPositionSnapshot,
  HistoryPositionsPage,
  HistoryResolution,
  MarketConfig,
  MarketListing,
  RefusedMarketRow,
  OpenOrder,
  AdlQueueEntry,
  Orderbook,
  OrderbookLevel,
  Ticker,
  WithdrawalRecord,
  WithdrawalStatus,
  AdminSignerRegistry,
  AuthoritiesSnapshot,
  ProposalPage,
  EventInfo,
  EventListing,
  RefusedEventRow,
  SetPositionTriggers,
  PositionTriggerInfo,
  TriggerStatus,
  PositionTriggerHistoryFilters,
  PositionTriggerHistoryPage,
  TriggerMarketHistoryFilters,
  TriggerMarketHistoryPage,
  NodeVersion,
  UpgradesInfo,
  LiquidationConfigInfo,
  BridgeStatus,
  BridgePayoutConfig,
  Validator,
  OperatorRegistry,
  ParkedDepositPage,
  QueuedDepositPage,
  PendingWithdrawalPage,
  PendingDepositPage,
} from "./types.js";
import {
  decodeAdminSignerRegistryInfo,
  decodeAuthoritiesSnapshot,
  decodeNodeVersion,
  decodeUpgradesInfo,
  decodeLiquidationConfigInfo,
  decodeProposalPage,
} from "./governance-query.js";
import { Decoder } from "@msgpack/msgpack";
import { readMarketsSnapshot } from "./market-snapshot.js";
import {
  defaultExchangeHttpTransport,
  exchangeHttpPriorityForAction,
  gatewayReadContext,
  readContext,
  surfaceFor,
  type ExchangeHttpTransport,
} from "./http-transport.js";
import { yesOrder, type NoOrder } from "./binary.js";
import {
  cancellationsOf,
  placementsOf,
  readOrderLists,
  type CancelOrdersResult,
  type PlaceOrdersResult,
} from "./order-lists.js";
import {
  depositAccount,
  queryDepositAddressAnswer,
  type DepositAddressReady,
} from "./deposit-address.js";
import { Side } from "./types.js";
import type { MarketsSnapshot } from "./types.js";
import { sha256 } from "@noble/hashes/sha2.js";
import {
  decodePositionTriggerInfos,
  decodeTriggerStatusJson,
  validateCancelPositionTriggers,
  validateOrderTriggers,
  validateSetPositionTriggers,
} from "./triggers.js";
import {
  decodePositionTriggerHistoryPage,
  decodeTriggerMarketHistoryPage,
  positionTriggerHistorySearchParams,
  triggerMarketHistorySearchParams,
  validateTriggerHistoryMarket,
} from "./trigger-history.js";

const msgpackDecoder = new Decoder({ useBigInt64: true });
const U64_MAX = 0xffff_ffff_ffff_ffffn;
import {
  decodeOraclePermissions,
  validateOraclePermissionMarket,
  type OraclePermissions,
} from "./oracle-permissions.js";

/**
 * Fetch the 32-byte chain_id binding from a CometBFT RPC's `/status`
 * endpoint. Hashes `result.node_info.network` via `chainIdFromString`.
 *
 * `ExchangeClient` resolves this lazily on first submit and caches it
 * — most callers don't need this directly. Use it from offline tooling
 * (raw `signAndEncode` callers, gateway-side helpers) that build wire
 * bytes without going through a client instance.
 */
export async function fetchChainId(
  rpcUrl: string,
  httpTransport: ExchangeHttpTransport = defaultExchangeHttpTransport,
): Promise<Uint8Array> {
  const res = await httpTransport(`${rpcUrl}/status`, undefined, {
    purpose: "chain_id",
    priority: "critical",
    surface: "status_chain_id",
  });
  if (!res.ok) throw new Error(`/status returned HTTP ${res.status}`);
  const json = (await res.json()) as {
    result?: { node_info?: { network?: string } };
  };
  const network = json.result?.node_info?.network;
  if (!network) {
    throw new Error("/status response missing result.node_info.network");
  }
  return chainIdFromString(network);
}

/** Vendor-neutral Ed25519 signer. The SDK owns domain, encoding and nonces. */
export interface ExternalSigner {
  publicKey: Uint8Array;
  signRaw(message: Uint8Array): Promise<Uint8Array>;
}

export interface ExchangeClientOptions {
  /**
   * Override for the CometBFT RPC endpoint on the **internal**
   * direct-node path (`useGateway: false`). Optional — when omitted it is
   * derived from `gatewayUrl` (remapping local gateway port 9080 → 26657).
   * When `useGateway` is true (the default, and the only supported mode for
   * external clients) chain reads, tx-result polling, and chain-id resolution
   * go through `gatewayUrl` (`/v1/*`) and this value is ignored.
   */
  rpcUrl?: string;
  /**
   * Override for the Go API server endpoint on the **internal**
   * direct-node read path (`useGateway: false`). Optional — when omitted
   * it is derived from `gatewayUrl` (remapping local gateway port
   * 9080 → 8080). When `useGateway` is true (the default) every read/query
   * goes through `gatewayUrl` and this value is ignored. External clients
   * must not rely on direct API-server reachability.
   */
  apiUrl?: string;
  /**
   * WebSocket base URL for the gateway's multiplexed `/ws` feed. Defaults to `gatewayUrl` (or `rpcUrl` on the
   * direct-node path) with the scheme swapped to `ws`/`wss`. The gateway
   * serves its feed on a dedicated listener; for a local stack whose WS
   * port differs from the HTTP port, set this explicitly
   * (e.g. `ws://localhost:9091`).
   */
  wsUrl?: string;
  /**
   * CometBFT `chain_id` string — e.g. "proof-testnet-1". Signatures
   * are bound to this value via the v3 envelope
   * (`crypto::signing_message`), closing the cross-chain replay
   * vector audit B4 identified.
   *
   * If omitted, the client auto-resolves it on first submit from the
   * gateway's `/v1/status` (`result.node_info.network`), or from
   * `${rpcUrl}/status` on the direct-node path, and caches it. Pre-warm with
   * `await client.ready()` to surface resolution errors at init time. Pinning
   * `chainId` explicitly is still recommended for production — it keeps
   * signatures deterministic across SDK rebuilds.
   *
   * If `/status` is unreachable AND `allowUnbound: true` is set, the client
   * falls back to `UNBOUND_CHAIN_ID`; otherwise it throws.
   */
  chainId?: string;
  /**
   * When true, allow falling back to `UNBOUND_CHAIN_ID` if `chainId`
   * is omitted AND the chain's `/status` is unreachable (the gateway's
   * `/v1/status`, or `${rpcUrl}/status` on the direct path). Default false.
   *
   * The fallback exists for local fixtures where the chain isn't up
   * yet (e.g. constructing a client that will never submit, just to
   * sign offline). Any production or CI path that submits MUST leave
   * this false: an UNBOUND signature against a real chain is
   * replayable across deployments and will be rejected by any engine
   * with a real chain_id binding.
   */
  allowUnbound?: boolean;
  /**
   * Public API gateway endpoint — the single source of truth for where
   * the SDK points. Under the default `useGateway: true` every request
   * (submission, reads, chain queries, WebSocket) goes here, and the
   * direct-node URLs (`rpcUrl` / `apiUrl`) are derived from it. Defaults
   * to `https://api.dev.proof.trade`.
   */
  gatewayUrl?: string;
  /**
   * Master traffic selector. Controls **all** network paths, not just
   * submission, so the SDK honours the gateway-only network policy (see
   * CLAUDE.md → "Network policy — gateway only").
   *
   * - `true` (default, the only supported mode for external clients):
   *   every request — submission, reads/queries, chain status/blocks
   *   (`/v1/status`, `/v1/block`, …), tx-result polling, chain-id resolution,
   *   and the WebSocket feed — goes through `gatewayUrl`. Submission POSTs the
   *   signed wire bytes to `gatewayUrl/exchange`; the gateway verifies the
   *   signature, applies rate limiting, and forwards to CometBFT. This is the
   *   production-facing path.
   *
   * - `false`: the legacy direct-node path — submission goes to CometBFT
   *   `broadcast_tx_sync` over `rpcUrl`, reads to `apiUrl`, and chain
   *   queries to `rpcUrl`. Kept only for in-cluster tools (MMs, the PLP,
   *   oracle feeder, retail-flow taker) and the scenario harness that
   *   reach the node directly and don't need the gateway. Never expose
   *   this to external callers.
   *
   * The submission paths are wire-compatible: both submit the same V3
   * signed envelope. Switching only changes which surface validates and
   * forwards the bytes. The nonce in that envelope is a client-chosen
   * millisecond Unix timestamp; code=21 means pick a fresh timestamp.
   */
  useGateway?: boolean;
  /**
   * X-Api-Key header value sent with every gateway-path submission.
   * Required when the gateway is started with `--api-key <key>`. Read
   * endpoints (`POST /info`, `GET /health`) ignore this header.
   * Ignored when `useGateway` is false.
   */
  apiKey?: string;
  /**
   * Deprecated compatibility option. Timestamp nonces are inherently
   * concurrency-safe, so the SDK ignores this flag.
   */
  concurrentNonces?: boolean;
  /**
   * Transport for every HTTP request the client makes: reads, submission,
   * confirmation polls and the chain-id lookup. Each call carries a context
   * naming its purpose, priority and endpoint, so an embedding process can
   * apply its own admission, pacing, deadlines and retries. Defaults to
   * `globalThis.fetch`. Not used by the WebSocket feed.
   */
  httpTransport?: ExchangeHttpTransport;
  /** Defaults for legacy JSON reads through the shared GET and `/info` helpers. */
  readOptions?: BoundedReadOptions;
}

export class ExchangeClient {
  private rpcUrl: string;
  private apiUrl: string;
  private gatewayUrl: string;
  private useGateway: boolean;
  private apiKey: string | null;
  private httpTransport: ExchangeHttpTransport;
  private readonly readOptions: BoundedReadOptions;
  private wsUrl: string;
  /**
   * 32-byte chain_id binding for v3 signatures (audit B4). `null` until
   * either an explicit `opts.chainId` is hashed in the constructor or
   * `resolveChainId()` fetches `${chainBase}/status` (the gateway's
   * `/v1/status`, or `${rpcUrl}/status` on the direct path) on first submit.
   */
  private chainId: Uint8Array | null;
  /** Inventory reconciliation requires the caller's pin, not auto-discovery. */
  private readonly inventoryChainId: Uint8Array | null;
  private allowUnbound: boolean;
  /** Single-flight guard so concurrent submits share one /status fetch. */
  private chainIdPromise: Promise<Uint8Array> | null = null;
  private privateKey: Uint8Array | null = null;
  private externalSigner: ExternalSigner | null = null;
  private signerRevision = 0;
  private gatewayFeed: GatewayFeed | null = null;
  /** Dedicated feeds behind pending `orderbookSnapshot` calls, so
   *  `disconnect()` closes them too. */
  private readonly snapshotFeeds = new Set<GatewayFeed>();
  /** Reconnect recoveries of live `subscribeAccount` calls, closed with the feed. */
  private readonly accountRecoveries = new Set<() => void>();
  private publicKey: Uint8Array | null = null;
  /** `#`, not `private`, so printing the client does not print the seed. */
  #registeredKey: RegisteredKey | null = null;
  private address: Uint8Array | null = null;
  private addressHex: string | null = null;
  private lastTimestampNonce = 0n;
  /** Unsubscribe handles for every open WebSocket stream, so `disconnect()`
   *  can tear them all down at once. */
  /**
   * In-flight DeliverTx verification promises spawned by submitTx. Awaiting
   * this set lets callers serialize against block inclusion when they need to;
   * timestamp nonces do not require drift reconciliation.
   */
  private pendingVerifies = new Set<Promise<void>>();
  /**
   * Completed DeliverTx results collected by background verifiers. Cleared on
   * each `awaitPendingVerifies()` call. Non-zero code entries indicate a tx
   * passed CheckTx but failed at inclusion time — the caller should handle
   * these (e.g. retry or log).
   */
  private deliveryResults: TxResult[] = [];
  /**
   * When true, submitTx is the safe-by-default fire-and-spawn-verifier mode.
   * Callers that need maximum throughput and don't need inclusion polling can
   * flip this off via setUnsafeFastSubmit(true).
   */
  private autoVerifyDelivery = true;

  constructor(opts: ExchangeClientOptions = {}) {
    // `gatewayUrl` is the single source of truth for where the SDK points.
    // Everything else is derived from it. The direct-node URLs (`rpcUrl`,
    // `apiUrl`) are only consulted on the internal `useGateway: false`
    // path; when omitted they are derived from the gateway by remapping
    // the conventional local gateway port (9080) to the node ports
    // (26657 for CometBFT RPC, 8080 for the Go API). Those port remaps are
    // best-effort fallbacks — deployments that differ should pass `rpcUrl`
    // / `apiUrl` explicitly.
    this.gatewayUrl = stripTrailingSlash(
      opts.gatewayUrl ?? "https://api.dev.proof.trade",
    );
    this.useGateway = opts.useGateway ?? true;
    this.rpcUrl = stripTrailingSlash(
      opts.rpcUrl ?? deriveNodeUrl(this.gatewayUrl, "26657"),
    );
    this.apiUrl = stripTrailingSlash(
      opts.apiUrl ?? deriveNodeUrl(this.gatewayUrl, "8080"),
    );
    this.apiKey = opts.apiKey ?? null;
    this.httpTransport = opts.httpTransport ?? defaultExchangeHttpTransport;
    this.readOptions = { ...opts.readOptions };
    // WebSocket base URL (no path); the feed appends `/ws`. Mirrors the
    // Python SDK, which derives the WS base by swapping the gateway URL's
    // scheme. Local stacks whose WS listener is on a different port must pass
    // `wsUrl`.
    this.wsUrl = stripTrailingSlash(
      opts.wsUrl ??
        (this.useGateway ? this.gatewayUrl : this.rpcUrl).replace(
          /^http/,
          "ws",
        ),
    );
    // Bind chainId eagerly when supplied, else leave null. On the direct
    // path resolveChainId() fetches /status on first submit; on the gateway
    // path chainId must be pinned (the gateway does not serve /status).
    this.chainId = opts.chainId ? chainIdFromString(opts.chainId) : null;
    this.inventoryChainId = this.chainId?.slice() ?? null;
    this.allowUnbound = opts.allowUnbound ?? false;
    void opts.concurrentNonces;
  }

  /**
   * Base URL for read/query endpoints (`/v1/*`). Routes through the
   * gateway under the default `useGateway: true`; only the internal
   * direct-node path (`useGateway: false`) targets the bare `apiUrl`.
   */
  private get readBaseUrl(): string {
    return this.useGateway ? this.gatewayUrl : this.apiUrl;
  }

  /**
   * URL for the transaction-status lookup by hash. On the gateway path
   * (default) this is the gateway's native `/v1/tx/{hash}` route, which
   * proxies CometBFT's `/tx?hash=` and returns the body verbatim. On the
   * internal direct-node path (`useGateway: false`) it is CometBFT's native
   * `/tx?hash=0x{hash}`. Both yield the same `{ result: { tx_result, height } }`
   * shape, so callers parse the response identically.
   */
  private txStatusUrl(txHash: string): string {
    return this.useGateway
      ? `${this.gatewayUrl}/v1/tx/${txHash}`
      : `${this.rpcUrl}/tx?hash=0x${txHash}`;
  }

  /**
   * Base URL for CometBFT-style chain reads (`/status`, `/block`,
   * `/block_results`) and the chain-id bootstrap. On the gateway path
   * (default) this is the gateway's `/v1` proxy prefix — the gateway fronts
   * these as `/v1/status`, `/v1/block`, `/v1/block_results` (api-gateway #69)
   * and returns the CometBFT body verbatim. On the internal direct-node path
   * (`useGateway: false`) it is the bare `rpcUrl`. Append the endpoint
   * (`/status`, …); both paths yield the same response shape.
   */
  private get chainBase(): string {
    return this.useGateway ? `${this.gatewayUrl}/v1` : this.rpcUrl;
  }

  /**
   * Resolve and cache the 32-byte chain_id binding. Idempotent and
   * single-flight: concurrent callers share one in-flight promise.
   *
   * Resolution order:
   *   1. Explicit `opts.chainId` from the constructor (already hashed) — return it.
   *   2. Fetch `${chainBase}/status` (the gateway's `/v1/status`, or
   *      `${rpcUrl}/status` on the direct path), hash `result.node_info.network`.
   *   3. On fetch failure: if `allowUnbound`, warn and use `UNBOUND_CHAIN_ID`;
   *      otherwise throw.
   *
   * Public via `ready()`. `broadcastSigned` calls this internally before every
   * submit; the cache means only the first submit pays the round-trip.
   */
  private resolveChainId(): Promise<Uint8Array> {
    if (this.chainId) return Promise.resolve(this.chainId);
    if (this.chainIdPromise) return this.chainIdPromise;
    this.chainIdPromise = (async () => {
      try {
        // `fetchChainId` appends `/status`, so the gateway path resolves from
        // `${gatewayUrl}/v1/status` and the direct path from `${rpcUrl}/status`.
        const bound = await fetchChainId(this.chainBase, this.httpTransport);
        this.chainId = bound;
        return bound;
      } catch (err) {
        // Reset so a future caller can retry (e.g. node was momentarily down).
        this.chainIdPromise = null;
        if (this.allowUnbound) {
          console.warn(
            `ExchangeClient: failed to resolve chain_id from ${this.chainBase}/status ` +
              `(${(err as Error).message}); falling back to UNBOUND_CHAIN_ID. ` +
              "Production callers should pin chainId or fix the gateway/rpc URL.",
          );
          // Copy the shared singleton — it cannot be frozen, so caching it
          // directly would let an external mutation corrupt our signing key.
          const unbound = UNBOUND_CHAIN_ID.slice();
          this.chainId = unbound;
          return unbound;
        }
        throw new Error(
          `ExchangeClient could not resolve chain_id from ${this.chainBase}/status: ` +
            `${(err as Error).message}. Pass opts.chainId explicitly, or set ` +
            "opts.allowUnbound = true if you intend to sign for an unbound chain.",
        );
      }
    })();
    return this.chainIdPromise;
  }

  /**
   * Pre-resolve the chain_id binding before any `submitTx` call. Surfaces
   * `/status`-fetch errors at init time rather than mid-flow. Optional —
   * `submitTx` resolves lazily on its own.
   */
  async ready(): Promise<void> {
    // Initialize the WASM codec/signing core and pre-resolve the chain_id.
    await Promise.all([initWasm(), this.resolveChainId()]);
  }

  /**
   * Return the cached chain_id binding. `null` if `ready()` hasn't run
   * and no explicit `opts.chainId` was passed. Callers that bypass
   * `submitTx` (e.g. signing wire bytes for an out-of-band submit
   * path) should `await client.ready()` first, then use this to feed
   * `signAndEncode`.
   */
  getChainId(): Uint8Array | null {
    return this.chainId;
  }

  // -----------------------------------------------------------------------
  // Chain-id discovery
  // -----------------------------------------------------------------------

  // -----------------------------------------------------------------------
  // Wallet management
  // -----------------------------------------------------------------------

  /** Set the private key for signing transactions. */
  setPrivateKey(key: Uint8Array): void {
    this.externalSigner = null;
    this.#registeredKey = null;
    this.signerRevision++;
    this.privateKey = key;
    this.publicKey = getPublicKey(key);
    this.address = pubkeyToOwner(this.publicKey);
    this.addressHex = ownerToHex(this.address);
  }

  /** Replace the signing connection; no private key is retained. */
  setExternalSigner(signer: ExternalSigner): void {
    if (signer.publicKey.length !== 32)
      throw new Error("External signer public key must be 32 bytes");
    this.signerRevision++;
    this.privateKey = null;
    this.#registeredKey = null;
    this.externalSigner = {
      publicKey: signer.publicKey.slice(),
      signRaw: signer.signRaw.bind(signer),
    };
    this.publicKey = this.externalSigner.publicKey.slice();
    this.address = pubkeyToOwner(this.publicKey);
    this.addressHex = ownerToHex(this.address);
  }

  /**
   * Sign with a registered key of any `KeyScheme`: every transaction is a
   * version 3 envelope from the key's address. Submit `RegisterKey` first;
   * the key signs other actions from the next block. Needs `await ready()`.
   */
  setRegisteredKey(key: RegisteredKey): void {
    // A copy: `slice` on a Node Buffer would share the caller's memory.
    const own = { scheme: key.scheme, seed: Uint8Array.from(key.seed) };
    const publicKey = registeredPublicKey(own);
    this.signerRevision++;
    this.privateKey = null;
    this.externalSigner = null;
    this.#registeredKey = own;
    this.publicKey = publicKey.bytes;
    this.address = registeredAddress(publicKey);
    this.addressHex = ownerToHex(this.address);
  }

  /**
   * Sign only. Cancellation or a replaced connection prevents submission.
   *
   * `minimumNonceExclusive` makes the allocated nonce strictly greater than a
   * caller-held floor, for example the nonce of signed bytes a process stored
   * durably before a restart. The floor must be an unsigned-64 value; a floor
   * that would put the nonce more than 60 seconds ahead of the clock throws
   * instead of signing.
   */
  async signTx(
    action: Action,
    opts: { signal?: AbortSignal; minimumNonceExclusive?: bigint } = {},
  ): Promise<Uint8Array> {
    opts.signal?.throwIfAborted();
    const signer = this.externalSigner;
    const registered = this.#registeredKey;
    const key = this.privateKey?.slice();
    const revision = this.signerRevision;
    if (!signer && !registered && !key) throw new Error("No signer set");
    if (action.type === "RegisterKey" && !registered) {
      // The engine refuses it in a version 2 envelope.
      throw new Error(
        "RegisterKey must be signed by the key it registers: use setRegisteredKey, submitRegisteredTx or signAndEncodeRegistered",
      );
    }
    const floor = opts.minimumNonceExclusive;
    if (
      floor !== undefined &&
      (typeof floor !== "bigint" || floor < 0n || floor >= U64_MAX)
    ) {
      throw new Error(
        "minimumNonceExclusive must be an unsigned-64 nonce floor",
      );
    }
    // Freeze caller-owned inputs before any await (wallet prompts may be long).
    const snapshot = cloneSigningInput(
      action,
      action.type === "PlaceOrder" ||
        action.type === "MarketOrder" ||
        action.type === "PlaceOrders",
    );
    const [chainId] = await Promise.all([this.resolveChainId(), initWasm()]);
    opts.signal?.throwIfAborted();
    if (revision !== this.signerRevision)
      throw new Error("Signing connection changed");
    const seq = this.nextTimestampNonce(floor);
    if (registered)
      return signAndEncodeRegistered(chainId, snapshot, seq, registered);
    if (!signer) return signAndEncode(chainId, snapshot, seq, key!);
    const payload = encodePayloadBytes(snapshot);
    const message = signingMessage(
      chainId,
      toWasmFields(snapshot).actionType,
      seq,
      payload,
    );
    const signature = cloneSigningInput(await signer.signRaw(message.slice()));
    opts.signal?.throwIfAborted();
    if (revision !== this.signerRevision)
      throw new Error("Signing connection changed");
    if (
      !(signature instanceof Uint8Array) ||
      signature.length !== 64 ||
      !verify(signer.publicKey, signature, message)
    ) {
      throw new Error("External signer returned an invalid signature");
    }
    return encodeSignedTx(snapshot, seq, signer.publicKey, signature);
  }

  /** Sign the gateway's account-stream auth bytes for an `accountEvents`
   * subscription on `/ws`; call again per reconnect.
   * Direct owner keys only; no delegated-owner authorization is inferred.
   */
  async accountAuth(
    owner = this.addressHex ?? "",
    afterId = 0n,
  ): Promise<AccountFeedAuth> {
    const ownerHex = owner.replace(/^0x/i, "").toLowerCase();
    if (!/^[0-9a-f]{40}$/.test(ownerHex) || ownerHex !== this.addressHex)
      throw new Error("Account auth owner does not match signer");
    if (afterId < 0n || afterId > BigInt(Number.MAX_SAFE_INTEGER))
      throw new Error("Invalid account auth cursor");
    const signer = this.externalSigner;
    const registered = this.#registeredKey;
    const key = this.privateKey?.slice();
    const publicKey = this.publicKey?.slice();
    const revision = this.signerRevision;
    if (!publicKey || (!signer && !registered && !key))
      throw new Error("No signer set");
    const chainId = await this.resolveChainId();
    if (revision !== this.signerRevision)
      throw new Error("Signing connection changed");
    const timestampMs = BigInt(Date.now());
    const message = accountWsAuthMessage(
      chainId,
      ownerHex,
      afterId,
      timestampMs,
    );
    const cursor = afterId > 0n ? { after_id: Number(afterId) } : {};
    if (registered)
      return {
        signer: ownerHex,
        signature: bytesToHex(signRegisteredMessage(registered, message)),
        timestamp_ms: Number(timestampMs),
        ...cursor,
      };
    const signature = signer
      ? cloneSigningInput(await signer.signRaw(message.slice()))
      : sign(key!, message);
    if (revision !== this.signerRevision)
      throw new Error("Signing connection changed");
    if (
      !ArrayBuffer.isView(signature) ||
      signature.byteLength !== 64 ||
      !verify(publicKey, signature, message)
    )
      throw new Error("External signer returned an invalid signature");
    return {
      public_key: bytesToHex(publicKey),
      signature: bytesToHex(signature),
      timestamp_ms: Number(timestampMs),
      ...cursor,
    };
  }

  private hasSigner(): boolean {
    return (
      (this.privateKey ?? this.externalSigner ?? this.#registeredKey) !== null
    );
  }

  getAddress(): Uint8Array | null {
    return this.address;
  }

  getAddressHex(): string | null {
    return this.addressHex;
  }

  getPublicKey(): Uint8Array | null {
    return this.publicKey;
  }

  /**
   * Return the private key the client is signing with. Exposed so
   * adjacent ops tools can build a signed envelope without re-loading
   * the key from disk. Callers that don't need to bypass the normal
   * `submitTx` path should not use this.
   */
  getPrivateKey(): Uint8Array | null {
    return this.privateKey;
  }

  // -----------------------------------------------------------------------
  // Nonce diagnostics
  // -----------------------------------------------------------------------

  /** Fetch the retained timestamp nonce set from the node, for diagnostics. */
  async getRecentNonces(addressHex?: string): Promise<bigint[]> {
    const hex = addressHex ?? this.addressHex;
    if (!hex) throw new Error("No address available");
    const url = `${this.readBaseUrl}/v1/account/${hex}/recent-nonces`;
    const res = await this.httpTransport(
      url,
      undefined,
      readContext(url, "account"),
    );
    const json = await res.json();
    if (json.error) throw new Error(json.error);
    const recent = (json.recent ?? []) as Array<number | bigint | string>;
    return recent.map((n) => BigInt(n));
  }

  /**
   * Allocate the next timestamp nonce.
   *
   * Algorithm: `max(now_ms, last_nonce + 1, floor + 1)`. Refuse allocation
   * above `now_ms + 60s` without rewinding or repeating the last nonce.
   *
   * Engine window: `[block_time - 2 days, block_time + 1 day]`, except that
   * orders, cancels and position triggers get
   * `[block_time - 2 minutes, block_time + 1 minute]`. All four rejection modes (too old, too far future, replay, below oldest) map to
   * code 21 `InvalidNonce`. Nonces are burned on success — no rewinding.
   *
   * Concurrent calls on this client reserve distinct nonces synchronously.
   */
  private nextTimestampNonce(minimumNonceExclusive?: bigint): bigint {
    const now = BigInt(Date.now());
    const max = now + 60_000n;
    let next =
      this.lastTimestampNonce >= now ? this.lastTimestampNonce + 1n : now;
    if (minimumNonceExclusive !== undefined && minimumNonceExclusive >= next)
      next = minimumNonceExclusive + 1n;
    if (next > max)
      throw new Error("Timestamp nonce allocation exceeds clock safety window");
    this.lastTimestampNonce = next;
    return next;
  }

  /** Highest locally allocated nonce; never rewound after rejection. */
  get currentNonce(): bigint {
    return this.lastTimestampNonce;
  }

  // -----------------------------------------------------------------------
  // Transaction submission
  // -----------------------------------------------------------------------

  /**
   * Sign and submit a transaction via broadcast_tx_sync.
   *
   * The SDK signs each transaction with a fresh millisecond timestamp nonce
   * before submitting. Whenever the response has a tx hash but no final chain
   * verdict, a fire-and-forget verifier polls `/tx?hash=...` for the actual
   * `DeliverTx` result. It never rewinds or resyncs nonce state: included failed
   * transactions still burn their timestamp nonce by design.
   *
   * Callers that need to know definitively whether a tx landed should use
   * `submitTxCommit`, which awaits the same verification synchronously.
   *
   * Callers needing to serialize against in-flight verifications (e.g. before
   * issuing a tx that depends on the previous tx's effect) can call
   * `awaitPendingVerifies()` first.
   *
   * No nonce sync call is required before the first transaction.
   */
  async submitTx(action: Action): Promise<TxResult> {
    const r = await this.broadcastSigned(action);
    // Spawn the background DeliverTx verifier only if the outcome is still
    // unknown. A synchronous gateway (api-gateway#90) already returns the
    // executed result, so polling for it would be pure waste — and a CheckTx
    // reject is terminal, so there is nothing to verify either.
    //
    // The `timeout` case is the one that still needs it: the gateway broadcast
    // the tx but could not report the outcome in time, so the SDK reconciles by
    // hash on the caller's behalf, exactly as before.
    if (this.autoVerifyDelivery && r.hash && !this.isFinalResult(r)) {
      this.spawnDeliveryVerifier(r.hash, action);
    }
    return r;
  }

  /**
   * Submit **externally signed** wire bytes — the public counterpart of
   * `submitTx` for callers that never load a private key into the client
   * (hardware or CLI signers, multisig proposers/approvers). Build the bytes
   * with `signingMessage()` → sign anywhere → `encodeSignedTx()`; this method
   * is pure transport for the result.
   *
   * The caller owns everything the loaded-key path normally does: the
   * chain id, a fresh millisecond-timestamp `seq` (one per signature), and
   * the signature itself. The bytes are deliberately treated as opaque —
   * never decoded or validated here — so wire-valid action types this SDK
   * build does not know yet still submit; the gateway and engine are the
   * authorities that reject malformed bytes.
   *
   * Routes exactly like `submitTx` (gateway by default, CometBFT
   * `broadcast_tx_sync` on the internal `useGateway: false` opt-out) with the
   * same delivery-verification semantics: a synchronous gateway verdict is
   * final and returns as-is; a hash-only ambiguous response spawns the same
   * fire-and-forget `/tx?hash=` reconciliation, awaitable via
   * `awaitPendingVerifies()`.
   *
   * `opts.action` is the action the bytes carry, when the caller knows it.
   * It only labels the transport requests (the submission and its
   * confirmation polls) so a cancellation keeps its `urgent` priority; it is
   * never encoded, sent or checked against the bytes.
   */
  async submitSignedTx(
    txBytes: Uint8Array,
    opts: { action?: Action } = {},
  ): Promise<TxResult> {
    const r = await this.broadcastSignedBytes(txBytes, opts.action);
    if (this.autoVerifyDelivery && r.hash && !this.isFinalResult(r)) {
      this.spawnDeliveryVerifier(r.hash, opts.action);
    }
    return r;
  }

  /**
   * Sign `action` with a registered key, as a version 3 envelope under a
   * fresh timestamp nonce, and submit it like `submitSignedTx`. The client's
   * own signer is not used. Submit `RegisterKey` for the key first; the key
   * signs other actions from the block after it registers.
   */
  async submitRegisteredTx(
    action: Action,
    key: RegisteredKey,
  ): Promise<TxResult> {
    // Freeze caller-owned inputs before any await, as `signTx` does.
    const snapshot = cloneSigningInput(
      action,
      action.type === "PlaceOrder" ||
        action.type === "MarketOrder" ||
        action.type === "PlaceOrders",
    );
    const signingKey = { scheme: key.scheme, seed: Uint8Array.from(key.seed) };
    const [chainId] = await Promise.all([this.resolveChainId(), initWasm()]);
    const seq = this.nextTimestampNonce();
    return this.submitSignedTx(
      signAndEncodeRegistered(chainId, snapshot, seq, signingKey),
      { action: snapshot },
    );
  }

  /**
   * Internal: route pre-signed wire bytes to the configured transport —
   * gateway (`POST /exchange`, default) or CometBFT `broadcast_tx_sync` on
   * the internal `useGateway: false` opt-out. Both submit identical bytes.
   * Shared by `submitSignedTx` and `submitSignedTxCommit`.
   */
  private async broadcastSignedBytes(
    txBytes: Uint8Array,
    action?: Action,
  ): Promise<TxResult> {
    const result = this.useGateway
      ? await this.submitViaGateway(txBytes, action)
      : await this.submitViaCometBFT(txBytes, action);
    return readOrderLists(result);
  }

  /**
   * Internal: sign + submit with a fresh timestamp nonce. Does NOT spawn a
   * background verifier — the public `submitTx` adds that.
   * `submitTxCommit` uses this directly so it can run its own
   * synchronous verification without two pollers racing for the same
   * tx hash.
   *
   * Routes via the gateway (`POST gatewayUrl/exchange`) when
   * `useGateway` is true (default), or via CometBFT
   * `broadcast_tx_sync` when false (internal-tools opt-out path).
   * Both paths submit identical signed wire bytes.
   */
  private async broadcastSigned(action: Action): Promise<TxResult> {
    return this.broadcastSignedBytes(await this.signTx(action), action);
  }

  /**
   * Submit signed wire bytes via the public API gateway
   * (`POST gatewayUrl/exchange`). Sends the **pre-signed** JSON shape
   * the gateway accepts (`{"action": "<base64-wire-bytes>"}`) since
   * the SDK already has the wire bytes — saves the gateway from
   * re-encoding from structured JSON.
   *
   * The gateway re-verifies the signature, applies rate limiting and,
   * when configured with `--api-key`, checks the `X-Api-Key` header.
   * On success it forwards the wire bytes to CometBFT's
   * `broadcast_tx_sync`.
   *
   * The gateway response is an `ExchangeResponse`: a structured chain verdict
   * carries `code` and optionally `height`/`events`; an admitted-but-ambiguous
   * submission carries `txHash` without `code` and must be reconciled; a
   * `status: "refused"` answer was never admitted, so it is terminal and keeps
   * the gateway's `errorCode`. We map every shape to `TxResult`. Engine
   * rejections retain the compatibility error string `"<code>: <message>"`,
   * while the structured `code` is authoritative. For transport-level failures
   * (rate limit, auth, etc.) we synthesize a code from the HTTP status.
   */
  private async submitViaGateway(
    txBytes: Uint8Array,
    action?: Action,
  ): Promise<TxResult> {
    const txHash = computeCometTxHash(txBytes);
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
    };
    if (this.apiKey) headers["X-Api-Key"] = this.apiKey;

    const body = JSON.stringify({ action: toBase64(txBytes) });
    let res: Response;
    let gatewayBody: Awaited<ReturnType<typeof readGatewayBody>>;
    try {
      res = await this.httpTransport(
        `${this.gatewayUrl}/exchange`,
        { method: "POST", headers, body },
        {
          purpose: "submit",
          priority: action ? exchangeHttpPriorityForAction(action) : "critical",
          surface: "gateway_exchange",
          action,
        },
      );
      gatewayBody = await readGatewayBody(res);
    } catch {
      // A dropped response does not prove the signed transaction was rejected.
      return txTimeout(
        txHash,
        "gateway transport interrupted; reconcile by hash",
      );
    }

    // The gateway's `status` states where the submission ended (api-gateway
    // 7.0.0); nothing is inferred from which fields are present. Any other
    // body falls through to the HTTP-status handling below.
    const stated = gatewayBody.json as GatewayResponseBody | undefined;
    // An answer naming another tx's hash says nothing about this one.
    const foreignHash =
      stated?.txHash !== undefined &&
      String(stated.txHash).toUpperCase() !== txHash;
    switch (stated?.status) {
      case "ok":
      case "error":
        // An engine verdict always carries its code and arrives as a 200.
        if (res.status !== 200 || typeof stated.code !== "number") break;
        // `ok` with a non-zero code, or `error` with code 0, contradicts itself.
        if ((stated.status === "ok") !== (stated.code === 0) || foreignHash)
          return txTimeout(
            txHash,
            "gateway verdict contradicts itself; reconcile by hash",
          );
        return txFromEngineCode(stated.code, {
          hash: txHash,
          height: stated.height,
          log: stated.log ?? stated.error,
          info: stated.info,
          events: stated.events,
        });
      case "refused":
        // A malformed refusal is not evidence of non-admission. Presence of
        // execution fields contradicts it, even when their value is null.
        if (
          ["txHash", "tx_hash", "code", "height", "events", "log", "info"].some(
            (key) => Object.prototype.hasOwnProperty.call(stated, key),
          ) ||
          typeof stated.errorCode !== "string" ||
          !stated.errorCode.trim() ||
          (Object.prototype.hasOwnProperty.call(stated, "error") &&
            typeof stated.error !== "string")
        )
          return txTimeout(
            txHash,
            "malformed gateway refusal; reconcile by hash",
          );
        // Only a validated envelope proves this attempt was not admitted.
        return txRefusal(
          res.status === 200 ? 1 : res.status,
          stated.errorCode,
          stated.error ?? stated.errorCode,
        );
      case "pending":
        // Reconcile the hash of the bytes sent, never one the answer names.
        return txTimeout(
          txHash,
          stated.error ??
            "gateway returned no on-chain result; reconcile by hash",
        );
    }

    // Auth/rate-limit transport failures don't have a JSON body the
    // engine produced — synthesize an HTTP-status code and tag the result
    // `outcome: "transport"` so callers don't read it as an ExecError.
    if (res.status === 401) {
      return txTransportError(
        401,
        gatewayBody.error ?? "unauthorized: invalid or missing X-Api-Key",
      );
    }
    if (res.status === 429) {
      return txTransportError(
        429,
        gatewayBody.error ?? gatewayBody.raw ?? "rate limited by gateway",
      );
    }
    if (res.status === 413) {
      return txTransportError(
        413,
        gatewayBody.error ??
          gatewayBody.raw ??
          "request body exceeds max size (default 8192 bytes)",
      );
    }
    if (res.status >= 500) {
      return txTimeout(
        txHash,
        `gateway HTTP ${res.status}; reconcile by hash${gatewayBody.error || gatewayBody.raw ? `: ${gatewayBody.error ?? gatewayBody.raw}` : ""}`,
      );
    }

    if (!res.ok) {
      const errMsg =
        gatewayBody.error ??
        gatewayBody.raw ??
        `gateway returned HTTP ${res.status} ${res.statusText}`;
      // Non-JSON / unexpected HTTP error with no engine body — transport, not
      // an ExecError. `code` stays 1 for back-compat; `outcome` disambiguates.
      return txTransportError(1, errMsg);
    }

    const json = gatewayBody.json as GatewayResponseBody | undefined;

    // The gateway is synchronous on the on-chain result (api-gateway#90): it
    // parks the response on the tx hash and answers with the chain's own
    // `code` / `log` / `height` / `events`. A body carrying a `height` is a
    // FINISHED verdict — the tx is in a block and there is nothing left to
    // poll for, so `submitTx` skips its background verifier and
    // `submitTxCommit` returns immediately instead of polling `/tx?hash=` for
    // up to 9 seconds.
    //
    // Older gateways answer `{status: "ok"}` with no `code`/`height`, so the
    // absence of those fields still means "CheckTx accepted, execution
    // unknown" and the polling paths below stay exactly as they were. That
    // fallback is what makes this safe against a gateway that has not been
    // upgraded yet.
    if (typeof json?.code === "number") {
      const hash = json.txHash ?? txHash;
      // `height` present  → committed: the code IS the ExecTxResult code.
      // `height` absent   → CheckTx reject: never entered a block, and equally
      //                     terminal — no DeliverTx will ever run for it.
      return txFromEngineCode(json.code, {
        hash,
        height: json.height,
        log: json.log ?? json.error,
        info: json.info,
        events: json.events,
      });
    }

    if (json?.status === "ok") {
      // Legacy gateway: CheckTx ack only, execution still unknown.
      return txOk({ hash: txHash });
    }

    // `status: error` with a `txHash` but NO `code` is not a rejection — it is
    // the gateway saying "I broadcast this and could not tell you the outcome
    // in time" (park deadline exceeded, a byte-identical tx already in flight,
    // or a result it could not parse). The tx may well still commit, so this is
    // a `timeout` outcome to be reconciled by hash, NOT an engine error. Calling
    // it an engine error here would report a phantom rejection for an order
    // that is about to fill.
    if (json?.txHash) {
      return txTimeout(
        json.txHash,
        json.error ?? "gateway returned no on-chain result; reconcile by hash",
      );
    }

    // Fallback: the code embedded in the string as "<engine_code>: <message>".
    // The gateway still emits this format for compatibility, so this path also
    // covers a pre-#90 gateway that sends ONLY the string. Parse the leading code;
    const errMsg = json?.error ?? gatewayBody.raw ?? "unknown gateway error";
    const code = parseLeadingErrorCode(errMsg);
    if (code !== null) return txEngineError(code, { log: errMsg });
    return txTimeout(txHash, "gateway returned no verdict; reconcile by hash");
  }

  /**
   * Whether a `TxResult` is already final — i.e. nothing is gained by polling
   * for it.
   *
   * A `height` means the tx executed in a block (the synchronous gateway
   * response carries it). An `engine` outcome without a height is a CheckTx
   * reject: it never entered a block and never will, so DeliverTx will not run.
   * A `transport` failure never reached the chain at all.
   */
  private isFinalResult(r: TxResult): boolean {
    return (
      r.height !== undefined ||
      r.outcome === "engine" ||
      r.outcome === "transport" ||
      r.outcome === "unreadable"
    );
  }

  /**
   * Submit signed wire bytes via CometBFT `broadcast_tx_sync`. Used
   * when `useGateway` is false (internal-tools opt-out). Bypasses
   * gateway auth/rate-limit and goes directly to CometBFT.
   */
  private async submitViaCometBFT(
    txBytes: Uint8Array,
    action?: Action,
  ): Promise<TxResult> {
    const b64 = toBase64(txBytes);
    const res = await this.httpTransport(
      this.rpcUrl,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "broadcast_tx_sync",
          params: { tx: b64 },
        }),
      },
      {
        purpose: "submit",
        priority: action ? exchangeHttpPriorityForAction(action) : "critical",
        surface: "rpc_broadcast_tx_sync",
        action,
      },
    );

    const json = await res.json();
    if (json.error) {
      throw new Error(json.error.message ?? JSON.stringify(json.error));
    }

    const r = json.result;
    return txFromEngineCode(r.code, { hash: r.hash, log: r.log });
  }

  /**
   * Internal: spawn a fire-and-forget verifier that polls /tx?hash for the
   * DeliverTx result. Timestamp nonces are intentionally not reconciled on
   * DeliverTx failure or timeout.
   * The promise is added to `pendingVerifies` so callers can await it via
   * `awaitPendingVerifies()` when they need synchronization.
   *
   * The cleanup (Set deletion) is performed INSIDE the verifier's finally
   * block rather than via a chained .finally() so there's no microtask race
   * between p settling and the awaitPendingVerifies() loop seeing size==0.
   */
  private spawnDeliveryVerifier(txHash: string, action?: Action): void {
    let self: Promise<void>;
    const verify = async (): Promise<void> => {
      try {
        const result = await this.pollDelivery(
          txTimeout(txHash, "awaiting delivery"),
          { timeoutMs: 5_000 },
          action,
        );
        if (result.outcome !== "timeout") this.deliveryResults.push(result);
      } finally {
        this.pendingVerifies.delete(self);
      }
    };
    self = verify();
    this.pendingVerifies.add(self);
  }

  /**
   * Wait for every in-flight DeliverTx verifier spawned by submitTx to settle,
   * then return the collected delivery results. Each entry is the DeliverTx
   * result observed by the background poller — `code === 0` means the tx was
   * included successfully, non-zero means it passed CheckTx but failed at
   * inclusion. Call this before a tx that depends on a previous tx's state
   * having actually landed.
   *
   * Results are drained from the internal buffer: subsequent calls return
   * only verifications that completed *after* the previous drain.
   */
  async awaitPendingVerifies(): Promise<TxResult[]> {
    // Snapshot then await — verifiers self-remove from the set in their
    // finally blocks, but new ones could be spawned mid-wait. Loop until
    // the set is genuinely empty.
    while (this.pendingVerifies.size > 0) {
      const snapshot = Array.from(this.pendingVerifies);
      await Promise.allSettled(snapshot);
    }
    const results = [...this.deliveryResults];
    this.deliveryResults = [];
    return results;
  }

  /**
   * Opt out of background DeliverTx verification. Only use this for
   * high-throughput stress workloads that do not need inclusion polling.
   */
  setUnsafeFastSubmit(unsafe: boolean): void {
    this.autoVerifyDelivery = !unsafe;
  }

  /**
   * Submit and wait for block inclusion (slower, but confirms execution).
   *
   * A synchronous gateway verdict returns immediately. If the gateway only
   * acknowledges CheckTx (legacy) or returns a hash-only ambiguous response,
   * this falls back to polling `/tx?hash=...`. The direct-node path likewise
   * uses `broadcast_tx_sync` plus polling instead of CometBFT's less reliable
   * `broadcast_tx_commit` subscription.
   */
  async submitTxCommit(action: Action): Promise<TxResult> {
    // Step 1: broadcast via sync (returns after CheckTx). Use the internal
    // path so we don't double-spawn a background verifier — we're going to
    // do our own synchronous verification below.
    const sync = await this.broadcastSigned(action);
    return this.awaitCommit(sync, action);
  }

  /**
   * Submit **externally signed** wire bytes and wait for block inclusion —
   * the commit counterpart of `submitSignedTx`, for the same callers
   * (hardware/CLI signers, multisig propose/approve) that never load a
   * private key into the client. Shares `submitTxCommit`'s exact finality
   * logic: a synchronous gateway verdict returns immediately; a hash-only
   * ambiguous response or a legacy CheckTx-only ack falls back to polling
   * `/tx?hash=...` (~9 s), scoped to THIS call — no background verifier, no
   * draining the client-global `awaitPendingVerifies()` buffer. Use this
   * when the caller must know definitively whether the tx landed (an
   * operator action, a multisig proposal) rather than fire-and-forget.
   * `opts.action` is the same transport priority hint as on `submitSignedTx`.
   */
  async submitSignedTxCommit(
    txBytes: Uint8Array,
    opts: { action?: Action } = {},
  ): Promise<TxResult> {
    const sync = await this.broadcastSignedBytes(txBytes, opts.action);
    return this.awaitCommit(sync, opts.action);
  }

  /**
   * Internal: shared commit-semantics tail of `submitTxCommit` and
   * `submitSignedTxCommit` — take a broadcast's sync result and return the
   * final chain verdict, polling `/tx?hash=` only when the outcome is still
   * unknown.
   */
  private async awaitCommit(
    sync: TxResult,
    action?: Action,
  ): Promise<TxResult> {
    return this.pollDelivery(sync, {}, action);
  }

  /** Per-submission finality. Timeout/cancellation retains the hash as unknown.
   * Never resubmits writes. Use setUnsafeFastSubmit(true) to avoid a second poller.
   * `opts.action` labels the confirmation polls with that action's transport
   * priority, as on `submitSignedTx`; it is never checked against the hash.
   * An executed result whose order events do not decode is `unreadable`.
   */
  async waitForDelivery(
    sync: TxResult,
    opts: { timeoutMs?: number; signal?: AbortSignal; action?: Action } = {},
  ): Promise<TxResult> {
    return this.pollDelivery(sync, opts, opts.action);
  }

  /** `waitForDelivery`, with the originating action (when the client signed
   *  it) passed to the transport so its confirmation keeps the action's
   *  priority. */
  private async pollDelivery(
    sync: TxResult,
    opts: { timeoutMs?: number; signal?: AbortSignal },
    action?: Action,
  ): Promise<TxResult> {
    if (this.isFinalResult(sync)) return readOrderLists(sync);
    if (!sync.hash) throw new Error("submitTx returned no tx hash");
    const timeoutMs = opts.timeoutMs ?? 9_000;
    if (!Number.isFinite(timeoutMs) || timeoutMs < 0)
      throw new Error("Invalid delivery timeout");
    const deadline = Date.now() + timeoutMs;
    let pollDelay = 200;
    while (Date.now() < deadline && !opts.signal?.aborted) {
      await abortableDelay(
        Math.min(pollDelay, deadline - Date.now()),
        opts.signal,
      );
      pollDelay = Math.min(pollDelay + 100, 600);
      const remaining = deadline - Date.now();
      if (remaining <= 0 || opts.signal?.aborted) break;
      const request = readDeadline(Math.ceil(remaining), opts.signal);
      try {
        const url = this.txStatusUrl(sync.hash);
        const res = await this.httpTransport(
          url,
          { signal: request.signal },
          {
            purpose: "confirmation",
            priority: action
              ? exchangeHttpPriorityForAction(action)
              : "critical",
            surface: surfaceFor(url),
            action,
          },
        );
        if (!res.ok) continue;
        const result = txFromQueryResponse(await res.json(), sync.hash);
        if (!opts.signal?.aborted && result) return readOrderLists(result);
      } catch {
        /* Read failures leave the write outcome unknown. */
      } finally {
        request.dispose();
      }
    }
    return txTimeout(
      sync.hash,
      opts.signal?.aborted
        ? "delivery wait cancelled; reconcile by hash"
        : "delivery wait timed out; reconcile by hash",
    );
  }

  // -----------------------------------------------------------------------
  // Convenience action builders
  //
  // Thin wrappers over `submitTx` for the common trader actions. Each fills
  // `owner` from the loaded signer key so callers don't repeat their own
  // address on every action, and returns the same `TxResult` as `submitTx`
  // (CheckTx result + background DeliverTx verification). For inclusion-
  // waiting semantics, build the action yourself and call `submitTxCommit`.
  // -----------------------------------------------------------------------

  /**
   * The loaded signer's 20-byte owner address, or throw if no key is set.
   * Every convenience builder needs it, so the guard lives here.
   */
  private requireOwner(): Uint8Array {
    if (!this.address) {
      throw new Error(
        "No signer key loaded — call setPrivateKey() before submitting actions",
      );
    }
    return this.address;
  }

  /**
   * Place a limit order for the loaded signer: a `PlaceOrders` batch of one.
   * Returns `{ tx, orders }` as {@link ExchangeClient.placeOrders}; the
   * order's outcome is `orders[0]`. The other single-order methods return
   * the same way.
   * Optional `stopLoss`/`takeProfit` limbs attach a pre-fill bracket that
   * installs on the order's first fill (validated client-side here and in
   * the codec path; encoded as the proof-wire 2.1.0 trailing fields).
   */
  async placeOrder(
    params: Omit<PlaceOrder, "owner">,
  ): Promise<PlaceOrdersResult> {
    params = cloneSigningInput(params, true);
    validateOrderTriggers(params);
    const owner = this.requireOwner();
    const tx = await this.submitTx({
      type: "PlaceOrder",
      data: { ...params, owner },
    });
    return { tx, orders: placementsOf(tx) };
  }

  /**
   * Place a market order (crosses immediately) for the loaded signer: a
   * `PlaceOrders` of one market entry. Optional `worstPrice` stops the walk
   * through the book at that price; `reduceOnly` only reduces the position.
   * Optional `stopLoss`/`takeProfit` limbs are validated like
   * {@link ExchangeClient.placeOrder}, and the result reads the same way.
   */
  async marketOrder(
    params: Omit<MarketOrder, "owner">,
  ): Promise<PlaceOrdersResult> {
    params = cloneSigningInput(params, true);
    validateOrderTriggers(params);
    const owner = this.requireOwner();
    const tx = await this.submitTx({
      type: "MarketOrder",
      data: { ...params, owner },
    });
    return { tx, orders: placementsOf(tx) };
  }

  /**
   * Buy No on an event's binary book: places the Yes sell at `$1 − price`.
   * `market` is the event's book (`EventInfo.ebyMarket`); `price` and any
   * `stopLoss`/`takeProfit` trigger prices are No prices. Reduce-only,
   * post-only, client order id and time in force carry over unchanged.
   * Throws {@link BinaryPriceError} for a No price with no Yes mirror (0 or
   * `$1`).
   */
  async buyNo(params: Omit<NoOrder, "side">): Promise<PlaceOrdersResult> {
    return this.placeOrder(
      yesOrder({ ...cloneSigningInput(params, true), side: Side.Buy }),
    );
  }

  /**
   * Sell No on an event's binary book: places the Yes buy at `$1 − price`.
   * Selling No that an account holds is a reduce-only Yes buy: pass
   * `reduceOnly: true` to close without flipping. See {@link ExchangeClient.buyNo}.
   */
  async sellNo(params: Omit<NoOrder, "side">): Promise<PlaceOrdersResult> {
    return this.placeOrder(
      yesOrder({ ...cloneSigningInput(params, true), side: Side.Sell }),
    );
  }

  /** Cancel a resting order by its engine-assigned order ID: a batch of one,
   *  read as {@link ExchangeClient.cancelOrders} (`refused` code 2 when no
   *  such order rests). */
  async cancelOrder(orderId: bigint): Promise<CancelOrdersResult> {
    const owner = this.requireOwner();
    const tx = await this.submitTx({
      type: "CancelOrder",
      data: { orderId, owner },
    });
    return { tx, orders: cancellationsOf(tx) };
  }

  /** Cancel a resting order by the owner-scoped client order ID; read as
   *  {@link ExchangeClient.cancelOrder}. */
  async cancelClientOrder(clientOrderId: bigint): Promise<CancelOrdersResult> {
    const owner = this.requireOwner();
    const tx = await this.submitTx({
      type: "CancelClientOrder",
      data: { clientOrderId, owner },
    });
    return { tx, orders: cancellationsOf(tx) };
  }

  /**
   * Place 1 to `MAX_ORDERS_PER_BATCH` limit or market orders (`kind: "market"`)
   * for the loaded signer in one batch under one signature (`PlaceOrders`).
   * Each order stands or is rejected on its own: `tx` succeeds and `orders`
   * gives each order's outcome in the order sent. `orders` is `null` while
   * `tx` has no executed verdict; read them later with
   * `placementsOf(await waitForDelivery(tx))`. An executed `tx` whose
   * results do not read is `unreadable`: reconcile by hash, never resubmit.
   */
  async placeOrders(orders: OrderEntry[]): Promise<PlaceOrdersResult> {
    const owner = this.requireOwner();
    const tx = await this.submitTx({
      type: "PlaceOrders",
      data: { owner, orders },
    });
    return { tx, orders: placementsOf(tx) };
  }

  /** Cancel 1 to `MAX_ORDERS_PER_BATCH` resting orders by order ID
   *  (`CancelOrders`); `orders` gives each cancel's outcome in order. */
  async cancelOrders(orderIds: bigint[]): Promise<CancelOrdersResult> {
    const owner = this.requireOwner();
    const tx = await this.submitTx({
      type: "CancelOrders",
      data: { owner, orderIds },
    });
    return { tx, orders: cancellationsOf(tx) };
  }

  /** Cancel 1 to `MAX_ORDERS_PER_BATCH` resting orders by client order ID
   *  (`CancelClientOrders`); `orders` gives each cancel's outcome in order. */
  async cancelClientOrders(
    clientOrderIds: bigint[],
  ): Promise<CancelOrdersResult> {
    const owner = this.requireOwner();
    const tx = await this.submitTx({
      type: "CancelClientOrders",
      data: { owner, clientOrderIds },
    });
    return { tx, orders: cancellationsOf(tx) };
  }

  /**
   * Cancel all resting orders for the loaded signer. Pass a `market` to
   * scope the cancel to one market; omit it to cancel across all markets.
   */
  async cancelAllOrders(market?: number | null): Promise<TxResult> {
    return this.submitTx({
      type: "CancelAllOrders",
      data: { owner: this.requireOwner(), market: market ?? null },
    });
  }

  /**
   * Close the loaded signer's entire position on `market`: a reduce-only
   * market order on the opposite side for the position's size, read first
   * with {@link ExchangeClient.queryAccount}. A flat account sends nothing
   * and returns `nothingToClose`. Otherwise it returns `sent` with the
   * transaction and the close order's outcome: `rejected` with code 35 when
   * the position went flat before the close ran, 12 when the account cannot
   * afford it; `order` is `null` without an executed verdict. The size and
   * `nothingToClose` come from the account read, which can trail a fill made just before; the close never sends more
   * than the position read.
   */
  async closePosition(market: number): Promise<CloseOutcome> {
    const owner = this.requireOwner();
    const account = await this.queryAccount();
    const position = account?.positions.find(
      (p) => p.market === market && p.size > 0n,
    );
    if (!position) return { kind: "nothingToClose" };
    const tx = await this.submitTx({
      type: "MarketOrder",
      data: {
        market,
        owner,
        side: position.side === "Buy" ? Side.Sell : Side.Buy,
        quantity: position.size,
        reduceOnly: true,
      },
    });
    return { kind: "sent", tx, order: placementsOf(tx)?.[0] ?? null };
  }

  /** Atomically replace a complete SL/TP bracket. When `owner` is omitted,
   * use the loaded signer; a version-active trading agent may pass the
   * delegated owner explicitly. The engine remains the authorization source. */
  async setPositionTriggers(
    params: Omit<SetPositionTriggers, "owner"> & { owner?: Uint8Array },
  ): Promise<TxResult> {
    const data: SetPositionTriggers = {
      ...params,
      owner: params.owner ?? this.requireOwner(),
    };
    validateSetPositionTriggers(data);
    return this.submitTx({ type: "SetPositionTriggers", data });
  }

  /** Cancel the loaded signer's bracket for one exact position generation. */
  async cancelPositionTriggers(
    market: number,
    expectedPositionEpoch: bigint,
    owner?: Uint8Array,
  ): Promise<TxResult> {
    const data = {
      market,
      owner: owner ?? this.requireOwner(),
      expectedPositionEpoch,
    };
    validateCancelPositionTriggers(data);
    return this.submitTx({ type: "CancelPositionTriggers", data });
  }

  // -----------------------------------------------------------------------
  // Query endpoints
  // -----------------------------------------------------------------------

  /**
   * Owner-scoped reads (account, open orders, withdrawal) are deliberately
   * NOT exposed as GETs on the gateway — it 404s them and requires
   * `POST /info` instead (see `api-gateway/src/server.rs`
   * `is_public_node_path`). On the gateway path we POST the matching
   * `/info` request; on the internal `useGateway: false` path we hit the
   * Go API GET directly. The gateway proxies the node body verbatim, so
   * both return the same `{ data: <base64-msgpack> }` shape and callers
   * decode identically.
   */
  private async queryOwnerScoped(
    info: { type: string } & Record<string, unknown>,
    nodePath: string,
    body: string = JSON.stringify(info),
  ): Promise<Record<string, unknown>> {
    if (!this.useGateway) {
      return this.apiWireJson(`${this.apiUrl}${nodePath}`, "account");
    }
    return (await boundedGatewayJson(
      `${this.gatewayUrl}/info`,
      this.httpTransport,
      this.readOptions,
      {
        info: {
          body,
          context: {
            purpose: "account",
            priority: "urgent",
            surface: `api_info_${info.type}`,
          },
        },
        maxBytes: LEGACY_READ_MAX_BYTES,
        prepare: initWasm,
      },
    )) as Record<string, unknown>;
  }

  private apiWireJson(
    url: string,
    purpose: "account" | "query" = "query",
    options?: BoundedReadOptions,
  ): Promise<Record<string, unknown>> {
    return this.apiJson(url, purpose, options, initWasm);
  }

  private async apiJson(
    url: string,
    purpose: "account" | "query" = "query",
    options?: BoundedReadOptions,
    prepare?: () => Promise<void>,
  ): Promise<Record<string, unknown>> {
    const json = (await boundedGatewayJson(
      url,
      this.httpTransport,
      { ...this.readOptions, ...options },
      { purpose, maxBytes: LEGACY_READ_MAX_BYTES, prepare },
    )) as Record<string, unknown>;
    if (json.error) {
      throw new GatewayReadError(
        "malformed",
        "error",
        `API error: ${String(json.error)}`,
      );
    }
    return json;
  }

  /** Decode gateway MessagePack bytes after the authoritative strict preflight
   *  (`rejectFloats`). Reads now route through the WASM core, so this
   *  initialises it on first use. Unlike `ready()` it does not resolve the
   *  chain-id binding, which a read never needs. */
  private async strictDecode(bytes: Uint8Array): Promise<unknown> {
    await initWasm();
    return strictDecodeMessagePack(bytes);
  }

  /** Strictly decode a wire-typed read response in the Rust core. */
  private async decodeRead(
    kind: keyof WasmCore["ReadKind"],
    bytes: Uint8Array,
  ): Promise<unknown> {
    await initWasm();
    return this.decodeReadReady(kind, bytes);
  }

  private decodeReadReady(
    kind: keyof WasmCore["ReadKind"],
    bytes: Uint8Array,
  ): unknown {
    const wasm = getWasm();
    try {
      return wasm.decode_read(wasm.ReadKind[kind], bytes);
    } catch (e) {
      throw new GatewayReadError(
        "malformed",
        "data",
        `${kind} decode: ${e instanceof Error ? e.message : String(e)}`,
        { cause: e },
      );
    }
  }

  async queryOrderbook(
    market: number,
    options?: BoundedReadOptions,
  ): Promise<Orderbook> {
    const path = `/v1/orderbook/${market}`;
    const json = await this.apiWireJson(
      `${this.readBaseUrl}${path}`,
      "query",
      options,
    );
    return asReadError("data", () => {
      const bytes = fromBase64(requireEncodedData(json, path));
      const raw = strictDecodeMessagePack(bytes) as [unknown[], unknown[]];
      const parseLevel = (arr: unknown[]): OrderbookLevel => {
        if (!Array.isArray(arr) || arr.length !== 3)
          throw new GatewayReadError("malformed", "data", "orderbook level");
        return {
          price: BigInt(arr[0] as number | bigint),
          totalQty: BigInt(arr[1] as number | bigint),
          orderCount: Number(arr[2]),
        };
      };
      return {
        bids: (raw[0] as unknown[][]).map(parseLevel),
        asks: (raw[1] as unknown[][]).map(parseLevel),
      };
    });
  }

  /** One market's funding state: rate, cumulative index, mark EWMA and
   *  oracle price (`GET /v1/funding/{market}`). The engine answers an unknown
   *  market with zeroed fields rather than an error. */
  async queryFunding(market: number): Promise<FundingInfo> {
    const path = `/v1/funding/${market}`;
    const json = await this.apiWireJson(`${this.readBaseUrl}${path}`);
    const bytes = fromBase64(requireEncodedData(json, path));
    return decodeFundingInfo(strictDecodeMessagePack(bytes));
  }

  /** One atomic committed inventory. Requires explicit chainId; never falls
   * back to a node or synthesizes inventory from independent list reads. */
  async queryMarketsSnapshot(): Promise<MarketsSnapshot> {
    if (!this.inventoryChainId) {
      throw new Error("market snapshot requires an explicit pinned chainId");
    }
    return readMarketsSnapshot(
      this.gatewayUrl,
      this.inventoryChainId,
      this.httpTransport,
    );
  }

  /** List all registered market configs. */
  async queryMarkets(options?: BoundedReadOptions): Promise<MarketConfig[]> {
    const path = "/v1/markets";
    const json = await this.apiWireJson(
      `${this.readBaseUrl}${path}`,
      "query",
      options,
    );
    return asReadError("data", () => {
      const bytes = fromBase64(requireEncodedData(json, path));
      const raw = this.decodeReadReady("Markets", bytes) as unknown[];
      return raw.map(marketConfigFromWasm);
    });
  }

  /** The market listing decoded row by row (`MarketListing`): the rows that
   *  decode as `queryMarkets` decodes them, each one's field count (so a
   *  caller can refuse a layout the pinned wire does not have), and the rows
   *  that do not decode, each named by its market, reported instead of
   *  refusing the whole listing. A row that cannot be tied to a market of its
   *  own, a missing envelope, or a payload that is not a list or fails the
   *  strict preflight is a refusal. */
  async queryMarketListing(): Promise<MarketListing> {
    const json = await this.apiWireJson(`${this.readBaseUrl}/v1/markets`);
    const bytes = fromBase64(requireEncodedData(json, "/v1/markets"));
    const wasm = getWasm();
    let decoded: {
      markets: unknown[];
      rowFieldCounts: number[];
      refusedRows: RefusedMarketRow[];
    };
    try {
      decoded = wasm.decode_market_listing(bytes) as typeof decoded;
    } catch (e) {
      throw new Error(
        `Markets decode: ${e instanceof Error ? e.message : String(e)}`,
      );
    }
    return {
      markets: decoded.markets.map(marketConfigFromWasm),
      rowFieldCounts: decoded.rowFieldCounts,
      pinnedFieldCount: wasm.market_config_fields(),
      refusedRows: decoded.refusedRows.map((row) => ({
        index: row.index,
        market: row.market,
        fieldCount: row.fieldCount,
        error: row.error,
      })),
    };
  }

  /** The events listing decoded row by row (`EventListing`): the events that
   *  decode as `queryEvents` decodes them (rows must be arrays, as the engine
   *  writes them), and the rows that do not, reported
   *  instead of refusing every event. A missing envelope, a payload that is
   *  not a list, or one that fails the strict MessagePack preflight is a
   *  refusal. */
  async queryEventListing(): Promise<EventListing> {
    const json = await this.apiWireJson(`${this.readBaseUrl}/v1/events`);
    const bytes = fromBase64(requireEncodedData(json, "/v1/events"));
    let decoded: {
      events: unknown[];
      refusedRows: RefusedEventRow[];
    };
    try {
      decoded = getWasm().decode_event_listing(bytes) as typeof decoded;
    } catch (e) {
      throw new Error(
        `Events decode: ${e instanceof Error ? e.message : String(e)}`,
      );
    }
    return {
      events: decoded.events.map(eventInfoFromWasm),
      refusedRows: decoded.refusedRows,
    };
  }

  /** All events: each is its binary book under one `EventInfo`, plus every
   *  conditional attached to it. Fail-closed: a missing envelope or
   *  malformed row is a refusal. */
  async queryEvents(): Promise<EventInfo[]> {
    const json = await this.apiWireJson(`${this.readBaseUrl}/v1/events`);
    const raw = this.decodeReadReady(
      "Events",
      fromBase64(requireEncodedData(json, "/v1/events")),
    );
    return (raw as unknown[]).map(eventInfoFromWasm);
  }

  /** A single event by id, or `null` if it does not exist. The node returns
   *  404 for a missing event (the engine's msgpack-nil), so a raw fetch is used
   *  here to map 404 -> null while still throwing on real transport / decode
   *  failures. */
  async queryEvent(eventId: number): Promise<EventInfo | null> {
    const url = `${this.readBaseUrl}/v1/event/${eventId}`;
    const res = await this.httpTransport(
      url,
      undefined,
      readContext(url, "query"),
    );
    if (res.status === 404) return null;
    const json = (await res.json()) as Record<string, unknown>;
    if (!res.ok || json.error) {
      const msg = (json.error as string) ?? `HTTP ${res.status}`;
      throw new Error(`API error: ${msg}`);
    }
    const raw = await this.decodeRead(
      "Event",
      fromBase64(requireEncodedData(json, `/v1/event/${eventId}`)),
    );
    return raw == null ? null : eventInfoFromWasm(raw);
  }

  /** Current whole-position trigger brackets for one owner. Immutable
   * lifecycle history is a separate gateway/indexer query below. */
  async queryPositionTriggers(
    addressHex?: string,
  ): Promise<PositionTriggerInfo[]> {
    const hex = addressHex ?? this.addressHex;
    if (!hex) throw new Error("No address available");
    if (!/^[0-9a-fA-F]{40}$/.test(hex)) {
      throw new Error("trigger owner must be a 40-character hex address");
    }
    const path = `/v1/triggers/${hex.toLowerCase()}`;
    const json = await this.apiWireJson(
      `${this.readBaseUrl}${path}`,
      "account",
    );
    const bytes = fromBase64(requireEncodedData(json, path));
    return decodePositionTriggerInfos(strictDecodeMessagePack(bytes));
  }

  /** Read the fail-closed next-height trigger admission predicate. Heights
   * are parsed from raw JSON into bigint without a lossy Number round-trip.
   *
   * @deprecated `GET /v1/triggers/status` is deleted upstream: the node
   * dropped it with its activation gates (exchange#619, genesis-first) and
   * the gateway drops it in gateway 4.0.0 (api-gateway#175). Trigger actions
   * are permanently active, so there is nothing to read. Against a gateway or
   * node that no longer serves the route this rejects with an `API error`
   * for the 404 response. It will be removed in the next major version. */
  async queryTriggerStatus(): Promise<TriggerStatus> {
    const path = "/v1/triggers/status";
    const url = `${this.readBaseUrl}${path}`;
    const res = await this.httpTransport(
      url,
      undefined,
      readContext(url, "query"),
    );
    const text = await res.text();
    if (!res.ok) {
      let message = `HTTP ${res.status}`;
      try {
        const body = JSON.parse(text) as { error?: unknown };
        if (typeof body.error === "string") message = body.error;
      } catch {
        // Keep the HTTP fallback for a non-JSON upstream response.
      }
      throw new Error(`API error: ${message}`);
    }
    return decodeTriggerStatusJson(text);
  }

  /** One committed oracle dependency, not provider health or action authorization. */
  async queryOraclePermissions(market: number): Promise<OraclePermissions> {
    validateOraclePermissionMarket(market);
    const path = `/v1/oracle/permissions/${market}`;
    const json = await this.apiWireJson(`${this.readBaseUrl}${path}`);
    const bytes = fromBase64(requireEncodedData(json, path));
    return decodeOraclePermissions(strictDecodeMessagePack(bytes), market);
  }

  /** Immutable owner-bearing trigger lifecycle history. This always uses the
   * public gateway, including when the client is configured for direct-node
   * current-state reads; the node does not own indexer history. */
  async queryPositionTriggerHistory(
    addressHex?: string,
    filters: PositionTriggerHistoryFilters = {},
  ): Promise<PositionTriggerHistoryPage> {
    const hex = addressHex ?? this.addressHex;
    if (!hex) throw new Error("No address available");
    if (!/^[0-9a-fA-F]{40}$/.test(hex)) {
      throw new Error(
        "trigger history owner must be a 40-character hex address",
      );
    }
    const canonicalOwner = hex.toLowerCase();
    const params = positionTriggerHistorySearchParams(filters);
    const qs = params.toString();
    const json = await this.apiJson(
      `${this.gatewayUrl}/v1/history/triggers/${canonicalOwner}${qs ? `?${qs}` : ""}`,
      "account",
    );
    return decodePositionTriggerHistoryPage(
      json,
      canonicalOwner,
      filters.market,
    );
  }

  /** One page of an owner's `position_liquidated` and `liquidation_failed`
   * events (`GET /v1/history/liquidations/{owner}`), newest first unless
   * `order: "asc"`. Pass a non-empty `nextCursor` back as `filters.cursor`
   * with the other filters unchanged; an empty one ends the history. Always
   * uses the gateway: the indexer, not the node, serves history. */
  async queryLiquidationHistory(
    addressHex?: string,
    filters: LiquidationHistoryFilters = {},
  ): Promise<LiquidationHistoryPage> {
    const hex = addressHex ?? this.addressHex;
    if (!hex) throw new Error("No address available");
    const owner = historyOwner(hex);
    const qs = liquidationHistorySearchParams(filters).toString();
    const json = await this.apiJson(
      `${this.gatewayUrl}/v1/history/liquidations/${owner}${qs ? `?${qs}` : ""}`,
      "account",
    );
    return decodeLiquidationHistoryPage(json, owner);
  }

  /** One page of an owner's fills grouped into one row per order
   * (`GET /v1/history/order-summaries/{owner}`), newest last fill first,
   * optionally restricted to `filters.markets`. Only fills inside
   * `fromMs`/`toMs` count. Pass a non-empty `nextCursor` back as
   * `filters.cursor` with the other filters unchanged; an empty one ends the
   * read. Always uses the gateway: the indexer, not the node, serves history. */
  async queryOrderSummaries(
    addressHex?: string,
    filters: OrderSummaryFilters = {},
  ): Promise<OrderSummaryPage> {
    const hex = addressHex ?? this.addressHex;
    if (!hex) throw new Error("No address available");
    const owner = historyOwner(hex);
    const qs = orderSummarySearchParams(filters).toString();
    const json = await this.apiJson(
      `${this.gatewayUrl}/v1/history/order-summaries/${owner}${qs ? `?${qs}` : ""}`,
      "account",
    );
    return decodeOrderSummaryPage(json);
  }

  /**
   * Holdings of one or more owners (an account and its sub-accounts) at fixed
   * steps over `[fromMs, toMs)`: per owner and market the last snapshot in
   * each `stepMs` step (`kind: "step"`), plus every held→flat change at its
   * exact snapshot (`"close"`) and every flat→held change at the first
   * sampled snapshot after it (`"open"`). A `close` with no held row before
   * it is a holding opened and closed between two samples, or one opened
   * before `fromMs` that closed before the end of the first step; a lone
   * `close` in the first step is ambiguous unless the read starts one step
   * earlier. Rows come newest first, so judge this only after reading every
   * page. Pass `nextCursor` back as `cursor` with the same owners and
   * filters. Reads
   * `GET /v1/history/positions/{owner}?interval=…&transitions=true`.
   *
   * The server refuses a read of more than 20,000 owner × market × step
   * probes with 400 `read_too_large`. With `markets` the SDK checks this
   * before fetching. Without `markets` the server counts every market the
   * owners have ever held, so the same request can start failing as the
   * account ages; pass the held markets explicitly, split owners or markets
   * across calls, or widen `stepMs`.
   */
  async queryHoldingSteps(
    owners: readonly string[],
    filters: HoldingStepFilters,
  ): Promise<HoldingStepPage> {
    const [first] = holdingStepOwners(owners);
    const qs = holdingStepSearchParams(owners, filters).toString();
    const json = await this.apiJson(
      `${this.gatewayUrl}/v1/history/positions/${first}?${qs}`,
      "account",
    );
    return decodeHoldingStepPage(json, owners, filters.markets);
  }

  /** Shared market-level deferred/resumed trigger transitions. These are not
   * duplicated into every owner's history and always route through gateway. */
  async queryTriggerMarketHistory(
    market: number,
    filters: TriggerMarketHistoryFilters = {},
  ): Promise<TriggerMarketHistoryPage> {
    validateTriggerHistoryMarket(market);
    const params = triggerMarketHistorySearchParams(filters);
    const qs = params.toString();
    const json = await this.apiJson(
      `${this.gatewayUrl}/v1/history/trigger-markets/${market}${qs ? `?${qs}` : ""}`,
    );
    return decodeTriggerMarketHistoryPage(json, market);
  }

  /**
   * Read the current on-chain admin signer registry via the gateway proxy
   * (`GET /v1/admin/signer-registry`). The engine wraps the
   * registry in an `Option`, so the proxy returns MessagePack `[registry|nil]`.
   *
   * Returns `null` when no registry is seeded — which means admin multisig is
   * **inactive** (fail-closed), NOT an empty roster; callers must treat the two
   * differently.
   */
  async queryAdminSignerRegistry(): Promise<AdminSignerRegistry | null> {
    const json = await this.apiWireJson(
      `${this.readBaseUrl}/v1/admin/signer-registry`,
    );
    const bytes = fromBase64(
      requireEncodedData(json, "/v1/admin/signer-registry"),
    );
    return decodeAdminSignerRegistryInfo(strictDecodeMessagePack(bytes));
  }

  /**
   * Read the engine's oracle authority set via the gateway proxy
   * (`GET /v1/admin/authorities`). An empty set means no signer holds that
   * authority; a failed read throws, so it can never render as an empty
   * set.
   */
  async queryAuthorities(): Promise<AuthoritiesSnapshot> {
    const json = await this.apiWireJson(
      `${this.readBaseUrl}/v1/admin/authorities`,
    );
    const bytes = fromBase64(requireEncodedData(json, "/v1/admin/authorities"));
    return decodeAuthoritiesSnapshot(strictDecodeMessagePack(bytes));
  }

  /**
   * Read the pending protocol-upgrade plan and the executed activation
   * ledger via the gateway proxy (`GET /v1/upgrades`).
   */
  async queryUpgrades(): Promise<UpgradesInfo> {
    const json = await this.apiWireJson(`${this.readBaseUrl}/v1/upgrades`);
    const bytes = fromBase64(requireEncodedData(json, "/v1/upgrades"));
    return decodeUpgradesInfo(strictDecodeMessagePack(bytes));
  }

  /**
   * Read the global liquidation configuration every market shares and its
   * sequence via the gateway proxy (`GET /v1/liquidation-config`). A chain
   * always holds one; a failed read throws rather than returning a default.
   */
  async queryLiquidationConfig(): Promise<LiquidationConfigInfo> {
    const path = "/v1/liquidation-config";
    const json = await this.apiWireJson(`${this.readBaseUrl}${path}`);
    const bytes = fromBase64(requireEncodedData(json, path));
    return decodeLiquidationConfigInfo(strictDecodeMessagePack(bytes));
  }

  /**
   * The answering node's binary and loaded engine release
   * (`GET /v1/version`). Node-local: behind a load balancer it describes
   * whichever node served the request.
   */
  async queryNodeVersion(): Promise<NodeVersion> {
    const json = await this.apiJson(`${this.readBaseUrl}/v1/version`);
    return decodeNodeVersion(json);
  }

  /**
   * List admin governance proposals via the gateway proxy
   * (`GET /v1/proposals`). Optional `status` / `cursor` /
   * `limit` are forwarded as query params (the node clamps oversized limits).
   * The proxy returns MessagePack `[proposals, nextCursor|nil]`.
   *
   * Each proposal is decoded into a `ProposalDisplayInfo` — including the
   * canonical action bytes and content hash an approving signer needs to
   * rebuild their approval locally. Decoding fails closed: a proposal
   * carrying an operation or status this SDK build does not know throws
   * rather than being returned partially rendered.
   */
  async queryProposals(opts?: {
    status?: string;
    cursor?: bigint;
    limit?: number;
  }): Promise<ProposalPage> {
    const params = new URLSearchParams();
    if (opts?.status) params.set("status", opts.status);
    if (opts?.cursor != null) params.set("cursor", String(opts.cursor));
    if (opts?.limit != null) params.set("limit", String(opts.limit));
    const qs = params.toString();
    const json = await this.apiWireJson(
      `${this.readBaseUrl}/v1/proposals${qs ? `?${qs}` : ""}`,
    );
    const bytes = fromBase64(requireEncodedData(json, "/v1/proposals"));
    return decodeProposalPage(strictDecodeMessagePack(bytes));
  }

  /** One order by id (`POST /info` `orderStatus`), with exact bigint
   * metadata and canonical legacy defaults; null when the engine holds no
   * such order (filled, cancelled or never placed). An answer naming another
   * order is rejected. The request names an order id, not an owner: the
   * order's owner is returned, not checked. A
   * malformed or float-bearing response, or one over 4 KiB, is rejected.
   * This read does not verify a finalized witness. */
  async queryOrderStatus(orderId: bigint): Promise<OpenOrder | null> {
    if (
      typeof orderId !== "bigint" ||
      orderId < 0n ||
      orderId > BigInt(Number.MAX_SAFE_INTEGER)
    )
      throw new Error("Invalid order id");
    const json = await this.queryOwnerScoped(
      { type: "orderStatus", oid: Number(orderId) },
      `/v1/order/${orderId}`,
    );
    const encoded = requireEncodedData(json, "orderStatus");
    if (
      encoded.length > 4 * Math.ceil(4096 / 3) ||
      !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(
        encoded,
      )
    )
      throw new Error("Invalid order status data envelope");
    const order = asReadError("data", () =>
      getWasm().decode_order_status(fromBase64(encoded), orderId),
    );
    return order === null ? null : openOrdersFromWasm([order])[0];
  }

  /** Resting orders with exact bigint metadata and canonical legacy defaults.
   * Malformed responses, foreign owners, invalid ordering and payloads over
   * 1 MiB are rejected. This read does not verify a finalized witness. */
  async queryOpenOrders(addressHex?: string): Promise<OpenOrder[]> {
    const address = addressHex ?? this.addressHex;
    if (address == null) return [];
    const hex = address.replace(/^0x/i, "").toLowerCase();
    if (!/^[0-9a-f]{40}$/.test(hex))
      throw new Error("Invalid open orders owner");
    const owner = Uint8Array.from(hex.match(/../g)!, (byte) =>
      parseInt(byte, 16),
    );
    const json = await this.queryOwnerScoped(
      { type: "openOrders", user: hex },
      `/v1/orders/${hex}`,
    );
    const encoded = requireEncodedData(json, "openOrders");
    if (
      encoded.length > 4 * Math.ceil((1024 * 1024) / 3) ||
      !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(
        encoded,
      )
    )
      throw new Error("Invalid open orders data envelope");
    const bytes = fromBase64(encoded);
    return openOrdersFromWasm(
      asReadError("data", () => getWasm().decode_open_orders(bytes, owner)),
    );
  }

  /** Fetch a withdrawal record by unsigned 64-bit id. Returns `null` when
   *  the engine encodes "not found" as MessagePack `nil`. Rejects a record
   *  whose id differs from the requested id. */
  async queryWithdrawal(id: bigint): Promise<WithdrawalRecord | null> {
    if (typeof id !== "bigint" || id < 0n || id > U64_MAX) {
      throw new RangeError("Withdrawal id must be an unsigned 64-bit bigint");
    }
    // Write the decimal digits directly: the gateway expects a JSON u64.
    const json = await this.queryOwnerScoped(
      { type: "withdrawalStatus" },
      `/v1/withdrawal/${id}`,
      `{"type":"withdrawalStatus","withdrawalId":${id}}`,
    );
    const bytes = fromBase64(json.data as string);
    const raw = strictDecodeMessagePack(bytes);
    if (raw === null) return null;
    if (!Array.isArray(raw)) {
      throw new GatewayReadError(
        "malformed",
        "withdrawal",
        "Invalid withdrawal response",
      );
    }
    if (!wireU64Equals(raw[0], id)) {
      throw new GatewayReadError(
        "binding",
        "withdrawal.id",
        "Withdrawal response id does not match the requested id",
      );
    }
    return {
      id,
      owner: toBytes(raw[1]),
      amount: BigInt(raw[2] as number | bigint),
      solanaDestination: toBytes(raw[3]),
      status: raw[4] as WithdrawalStatus,
      requestHeight: BigInt(raw[5] as number | bigint),
    };
  }

  // -------------------------------------------------------------------------
  // Bridge custody reads (`/v2/bridge/*`). Responses decode in the WASM core
  // (`query_v2` views); these methods only page the route and rename
  // fields. Bridge operators submit their signed messages with `submitTx`
  // (`VoteWithdrawalPaid`, `RecordWithdrawalPayout`, `VoteDeposit`,
  // `VotePauseBridge`, `VoteWithdrawalPayoutDead`), built by the `sign*`
  // helpers in `bridge.ts`.
  // -------------------------------------------------------------------------

  /** GET one `/v2/bridge/*` read and decode it in the core as `kind`.
   *  `params` become the query string (a cursor and a page limit). */
  private async readBridge(
    path: string,
    kind: keyof WasmCore["ReadKind"],
    params?: { cursor?: bigint | string; limit?: number },
  ): Promise<unknown> {
    const query = new URLSearchParams();
    if (params?.cursor != null) query.set("cursor", String(params.cursor));
    if (params?.limit != null) query.set("limit", String(params.limit));
    const qs = query.toString();
    const route = `${path}${qs ? `?${qs}` : ""}`;
    const json = await this.apiWireJson(`${this.readBaseUrl}${route}`);
    return this.decodeReadReady(
      kind,
      fromBase64(requireEncodedData(json, route)),
    );
  }

  /** The bridge's state: `Active`, `Paused`, or `WithdrawalBacklog` (active,
   *  with the pending withdrawal count at or above the alert level). */
  async queryBridgeStatus(): Promise<BridgeStatus> {
    return bridgeStatusFromWasm(
      await this.readBridge("/v2/bridge/status", "BridgeStatus"),
    );
  }

  /** The governed Squads payout vault and its rent wallet, or `null` while
   *  the admin quorum has not set them. Every payout record must name this
   *  vault. */
  async queryBridgePayoutConfig(): Promise<BridgePayoutConfig | null> {
    return bridgePayoutConfigFromWasm(
      await this.readBridge("/v2/bridge/payout-config", "BridgePayoutConfig"),
    );
  }

  /** The validator set consensus runs, as the engine recorded it, or `null`
   *  on a chain with no recorded set. */
  async queryValidators(): Promise<Validator[] | null> {
    const route = "/v2/validators";
    const json = await this.apiWireJson(`${this.readBaseUrl}${route}`);
    return validatorsFromWasm(
      await this.decodeReadReady(
        "Validators",
        fromBase64(requireEncodedData(json, route)),
      ),
    );
  }

  /** The operator receipt registry: the roster every vote and payout record
   *  verifies against. Omit `epoch` for the current one. */
  async queryBridgeRegistry(epoch?: bigint): Promise<OperatorRegistry> {
    const path =
      epoch === undefined
        ? "/v2/bridge/registry"
        : `/v2/bridge/registry/${epoch}`;
    return bridgeRegistryFromWasm(
      await this.readBridge(path, "BridgeRegistry"),
    );
  }

  /** One page of pending withdrawals with their recorded payouts and votes
   *  so far. `cursor` is the previous page's `nextCursor` (the last scanned
   *  withdrawal id); `limit` is forwarded, and the node refuses one above
   *  its page cap. */
  async queryPendingWithdrawals(opts?: {
    cursor?: bigint;
    limit?: number;
  }): Promise<PendingWithdrawalPage> {
    return pendingWithdrawalsFromWasm(
      await this.readBridge(
        "/v2/bridge/pending-withdrawals",
        "PendingWithdrawals",
        opts,
      ),
    );
  }

  /** One page of pending deposits with their votes. `cursor` is the
   *  previous page's `nextCursor`, already in the route's form (the hex of
   *  the last scanned transfer identity); pass it back verbatim. */
  async queryPendingDeposits(opts?: {
    cursor?: string;
    limit?: number;
  }): Promise<PendingDepositPage> {
    return pendingDepositsFromWasm(
      await this.readBridge(
        "/v2/bridge/pending-deposits",
        "PendingDeposits",
        opts,
      ),
    );
  }

  /** One page of the agreed-deposit credit queue, oldest first: deposits
   *  the operator threshold agreed on whose credit waits for a deposit cap's
   *  window or an unpause. `cursor` is the previous page's `nextCursor`. */
  async queryAgreedDeposits(opts?: {
    cursor?: bigint;
    limit?: number;
  }): Promise<QueuedDepositPage> {
    return agreedDepositsFromWasm(
      await this.readBridge(
        "/v2/bridge/agreed-deposits",
        "AgreedDeposits",
        opts,
      ),
    );
  }

  /** One page of parked deposits: agreed deposits over the per-deposit
   *  maximum or the window cap, which no window can admit. `cursor` is the
   *  previous page's `nextCursor`; pass it back verbatim. */
  async queryParkedDeposits(opts?: {
    cursor?: string;
    limit?: number;
  }): Promise<ParkedDepositPage> {
    return parkedDepositsFromWasm(
      await this.readBridge(
        "/v2/bridge/parked-deposits",
        "ParkedDeposits",
        opts,
      ),
    );
  }

  /** Raw finalized ledger facts, independent of oracle valuation. Not authorization. */
  async queryFinancialState(
    selection: FinancialStateSelection,
  ): Promise<FinancialState> {
    return fetchFinancialState(this.gatewayUrl, selection, this.httpTransport);
  }

  /** The version 2 financial read, `GET /v2/financial/state`: the same
   *  selection as `queryFinancialState`, keyed by field name, with each
   *  account's stored `feeOverrideSeq`. A `SetAccountFeeOverride` proposal
   *  must name a higher seq. Raw finalized ledger facts, not authorization,
   *  and no finalized-state witness. */
  async queryFinancialStateV2(
    selection: FinancialStateSelection,
  ): Promise<FinancialStateView> {
    const expected = canonicalFinancialSelection(selection);
    const path = `/v2/financial/state?markets=${expected.markets.join(",")}&owners=${expected.owners.join(",")}`;
    const json = await this.apiWireJson(
      `${this.readBaseUrl}${path}`,
      "account",
    );
    return bindFinancialStateView(
      financialStateViewFromWasm(
        this.decodeReadReady(
          "FinancialStateV2",
          fromBase64(requireEncodedData(json, "financial state v2")),
        ),
      ),
      expected,
    );
  }

  /** Raw finalized ledger facts, independent of oracle valuation. Not authorization. */
  async queryAccountState(addressHex?: string): Promise<AccountState> {
    const hex = addressHex ?? this.addressHex;
    if (!hex || !/^[0-9a-fA-F]{40}$/.test(hex)) {
      throw new Error("account state owner must be a 40-character hex address");
    }
    const owner = hex.toLowerCase();
    const path = `/v1/account/${owner}/state`;
    const json = await this.apiWireJson(
      `${this.readBaseUrl}${path}`,
      "account",
    );
    return decodeAccountState(
      strictDecodeMessagePack(fromBase64(requireEncodedData(json, path))),
      owner,
    );
  }

  async queryAccount(addressHex?: string): Promise<AccountInfo | null> {
    const hex = addressHex ?? this.addressHex;
    if (!hex) return null;
    const json = await this.queryOwnerScoped(
      { type: "clearinghouseState", user: hex },
      `/v1/account/${hex}`,
    );
    return accountInfoFromWasm(
      this.decodeReadReady("Account", fromBase64(json.data as string)),
    );
  }

  /** Account valuation and its block height, from `GET /v2/account/{owner}`. */
  async queryAccountV2(addressHex?: string): Promise<AccountSnapshot | null> {
    const hex = addressHex ?? this.addressHex;
    if (!hex) return null;
    const owner = hex.replace(/^0x/i, "").toLowerCase();
    if (!/^[0-9a-f]{40}$/.test(owner)) {
      throw new Error("account owner must be a 40-character hex address");
    }
    const json = await this.apiWireJson(
      `${this.readBaseUrl}/v2/account/${owner}`,
      "account",
    );
    const height = json.height;
    if (
      typeof height !== "number" ||
      !Number.isSafeInteger(height) ||
      height < 0
    ) {
      throw new Error("account v2 height must be a non-negative safe integer");
    }
    const account = accountViewFromWasm(
      this.decodeReadReady(
        "AccountV2",
        fromBase64(requireEncodedData(json, "account v2")),
      ),
    );
    return { height, account };
  }

  /** Convenience: fetch just the USDC balance (microUSDC) for an address. */
  async queryBalance(addressHex?: string): Promise<bigint | null> {
    const acct = await this.queryAccount(addressHex);
    return acct ? acct.balance : null;
  }

  /** Convenience: fetch just the equity (microUSDC) for an address. */
  async queryEquity(addressHex?: string): Promise<bigint | null> {
    const acct = await this.queryAccount(addressHex);
    return acct ? acct.equity : null;
  }

  async queryHealth(): Promise<{ status: string; height: number }> {
    const url = `${this.readBaseUrl}/v1/health`;
    const res = await this.httpTransport(
      url,
      undefined,
      readContext(url, "query"),
    );
    return res.json();
  }

  /** Fetch the auto-deleveraging queue for a market — profitable positions
   *  ranked by `adlScore` desc (highest first). Empty array if the market has
   *  no profitable positions. Routes through the gateway's `/v1/adl/queue`. */
  async queryAdlQueue(market: number): Promise<AdlQueueEntry[]> {
    const url = `${this.readBaseUrl}/v1/adl/queue/${market}`;
    const res = await this.httpTransport(
      url,
      undefined,
      readContext(url, "query"),
    );
    const json = await res.json();
    if (json.error) return [];
    const bytes = fromBase64(json.data);
    const raw = await this.strictDecode(bytes);
    if (!Array.isArray(raw)) return [];
    return (raw as unknown[][]).map((row) => ({
      owner: toBytes(row[0]),
      market: Number(row[1]),
      side: row[2] as "Buy" | "Sell",
      size: BigInt(row[3] as number | bigint),
      upnlNow: BigInt(row[4] as number | bigint),
      adlScore: BigInt(row[5] as number | bigint),
    }));
  }

  /** One-round-trip market summary (last / 24h volume / 24h change + funding
   *  and top-of-book blobs). Returns `null` if the market is unknown. Routes
   *  through the gateway's `/v1/ticker`. */
  async queryTicker(market: number): Promise<Ticker | null> {
    const url = `${this.readBaseUrl}/v1/ticker/${market}`;
    const res = await this.httpTransport(
      url,
      undefined,
      readContext(url, "query"),
    );
    if (!res.ok) return null;
    const row = (await res.json()) as Record<string, unknown>;
    return {
      market: String(row.market ?? market),
      lastPrice: String(row.last_price ?? "0"),
      volume24hContracts: String(row.volume_24h_contracts ?? "0"),
      change24hBps: String(row.change_24h_bps ?? "0"),
      fundingMsgpackB64: String(row.funding_msgpack_b64 ?? ""),
      orderbookMsgpackB64: String(row.orderbook_msgpack_b64 ?? ""),
      openInterest:
        row.open_interest === null || row.open_interest === undefined
          ? null
          : String(row.open_interest),
    };
  }

  /** Bridge-confirmed deposits and the retired direct deposits still in
   * history, newest first. Returns a bounded merged head, not a cursor over
   * the complete history. */
  async queryHistoryDeposits(
    addressHex?: string,
    opts?: { fromMs?: number; toMs?: number; limit?: number },
  ): Promise<HistoryCashFlow[]> {
    return this.queryHistoryCashFlow("deposits", addressHex, opts);
  }

  /** Bridge withdrawal events and the retired direct withdrawals still in
   * history, newest first,
   * capped after merging each kind's first page. This is not withdrawal status:
   * ownerless confirmation events
   * are not indexed for the account. Use queryWithdrawal(id) for status.
   * Request/refund amounts exclude fees; unknown signedDelta stays empty.
   * For saved account events with withdrawal accounting, see
   * {@link projectWithdrawalHistoryEffects}. */
  async queryHistoryWithdrawals(
    addressHex?: string,
    opts?: { fromMs?: number; toMs?: number; limit?: number },
  ): Promise<HistoryCashFlow[]> {
    return this.queryHistoryCashFlow("withdrawals", addressHex, opts);
  }

  /** Owner-filtered indexer events; never the removed node history routes. */
  private async queryHistoryCashFlow(
    path: "deposits" | "withdrawals",
    addressHex?: string,
    opts: { fromMs?: number; toMs?: number; limit?: number } = {},
  ): Promise<HistoryCashFlow[]> {
    const hex = addressHex ?? this.addressHex;
    if (!hex) return [];
    const owner = historyOwner(hex);
    const limit = opts.limit ?? 200;
    const params = historySearchParams({ ...opts, limit });
    params.set("owner", owner);
    params.set("order", "desc");
    const kinds: HistoryCashFlow["kind"][] =
      path === "deposits"
        ? ["deposited", "deposit_confirmed"]
        : [
            "withdrawn",
            "withdraw_requested",
            "withdrawal_confirmed",
            "withdrawal_failed",
          ];
    const pages = await Promise.all(
      kinds.map(async (kind) => {
        const query = new URLSearchParams(params);
        query.set("event_type", kind);
        const json = await this.apiJson(
          `${this.gatewayUrl}/v1/history/account-events?${query}`,
          "account",
        );
        return decodeCashFlowEvents(json, owner, kind);
      }),
    );
    return pages
      .flat()
      .sort((a, b) => {
        if (a.nanos !== b.nanos) return a.nanos > b.nanos ? -1 : 1;
        return a.eventId > b.eventId ? -1 : a.eventId < b.eventId ? 1 : 0;
      })
      .slice(0, limit)
      .map((event) => event.cashFlow);
  }

  /** Per-user position-at-resolution log — each row is one settlement or
   * voided-conditional snapshot. Feeds the Portfolio "Resolved" tab
   * (P2 #7). Optional `eventId` filter scopes to one event.
   *
   * `fromMs` / `toMs` are unix-ms timestamps; omit for unbounded.
   * `limit` caps at 1000 server-side. Results are newest-first. */
  async queryHistoryResolutions(
    addressHex?: string,
    opts?: {
      eventId?: number;
      fromMs?: number;
      toMs?: number;
      limit?: number;
    },
  ): Promise<HistoryResolution[]> {
    const hex = addressHex ?? this.addressHex;
    if (!hex) return [];
    const params = new URLSearchParams();
    if (opts?.eventId !== undefined)
      params.set("event_id", String(opts.eventId));
    if (opts?.fromMs !== undefined) params.set("from", String(opts.fromMs));
    if (opts?.toMs !== undefined) params.set("to", String(opts.toMs));
    if (opts?.limit !== undefined) params.set("limit", String(opts.limit));
    const qs = params.toString();
    const url = `${this.readBaseUrl}/v1/history/resolutions/${hex}${qs ? `?${qs}` : ""}`;
    const json = await boundedGatewayJson(
      url,
      this.httpTransport,
      this.readOptions,
      { purpose: "account", allowArray: true, maxBytes: LEGACY_READ_MAX_BYTES },
    );
    if (!Array.isArray(json)) {
      throw new GatewayReadError(
        "malformed",
        "envelope",
        "API error: expected an array",
      );
    }
    return (json as Array<Record<string, unknown>>).map((row) => ({
      kind: row.kind as HistoryResolution["kind"],
      eventId: String(row.event_id ?? ""),
      market: String(row.market ?? ""),
      owner: String(row.owner ?? ""),
      side: String(row.side ?? ""),
      size: String(row.size ?? ""),
      entryPrice: String(row.entry_price ?? ""),
      settlementPrice: String(row.settlement_price ?? ""),
      realizedPnl: String(row.realized_pnl ?? "0"),
      convertedSize: String(row.converted_size || "0"),
      fallbackReason: String(
        row.fallback_reason ?? "",
      ) as HistoryResolution["fallbackReason"],
      blockHeight: Number(row.block_height ?? 0),
      timestamp: Number(row.timestamp ?? 0),
    }));
  }

  /** Named gateway responses for HTTP consumers that own body parsing, deadlines
   * and scheduling. Prefer typed query methods when raw response metadata is unnecessary.
   * Uses this client's gateway; never targets a node, even in internal node mode.
   */
  reads(opts: { fetch?: GatewayFetch } = {}): TypedGatewayReads {
    return new TypedGatewayReads(
      this.gatewayUrl,
      opts.fetch ? (url, init) => opts.fetch!(url, init) : this.httpTransport,
      this.inventoryChainId ?? undefined,
    );
  }

  /** Gateway/indexer portfolio page, including in internal node mode.
   * Keep bounds fixed across opaque cursors. */
  async queryPortfolioHistory(
    owner: string,
    opts: PortfolioHistoryOptions,
  ): Promise<PortfolioHistoryPage> {
    const canonicalOwner = owner.replace(/^0x/i, "").toLowerCase();
    if (!/^[0-9a-f]{40}$/.test(canonicalOwner))
      throw new Error("Invalid portfolio owner");
    const params = portfolioHistorySearchParams(opts);
    opts.signal?.throwIfAborted();
    const url = `${this.gatewayUrl}/v1/history/portfolio/${canonicalOwner}?${params}`;
    const res = await this.httpTransport(
      url,
      { signal: opts.signal },
      readContext(url, "account"),
    );
    if (!res.ok) throw new GatewayHttpError(res.status, res);
    const page: unknown = await res.json();
    opts.signal?.throwIfAborted();
    return decodePortfolioHistoryPage(page, canonicalOwner, opts);
  }

  /**
   * The account's USDC deposit address on Solana
   * (`GET /v1/deposit-address/{account}`), from the gateway even in internal
   * node mode: only the gateway serves it. `account` is 40 hex digits, with
   * or without `0x`, in either case; it is sent as `0x` and lowercase.
   * Anything else throws `GatewayReadError` (kind `"configuration"`, field
   * `account`) before any request.
   *
   * The gateway answers once the address exists, creating it first when
   * needed. Resolves `ready` with `address`, the deposit authority a wallet
   * sends USDC to (not the token account). Times out after `opts.timeoutMs`
   * (default `DEPOSIT_ADDRESS_TIMEOUT_MS`) with `GatewayReadError` kind
   * `"deadline"`. The gateway passes the service's answer through
   * unchecked, so only an HTTP 200 `ready` answer is a success; any other
   * 2xx throws `GatewayReadError` kind `"malformed"` naming the field; an
   * abort rejects with the signal's reason. A refusal throws
   * `GatewayHttpError` with `errorCode` set when the body's code is a
   * `DepositAddressErrorCode` (`Paused` while deposits are paused). The
   * body's `retryAfterMs` stays in `error.response`, as on the submission
   * path.
   */
  async queryDepositAddress(
    account: string,
    opts: BoundedReadOptions = {},
  ): Promise<DepositAddressReady> {
    const captured = { ...opts };
    captured.signal?.throwIfAborted();
    const canonical = depositAccount(account);
    return queryDepositAddressAnswer(
      `${this.gatewayUrl}/v1/deposit-address/${canonical}`,
      this.httpTransport,
      captured,
    );
  }

  /** One newest-first gateway page of a market's indexed `price_updated`
   * history. Keep market and bounds fixed across opaque cursors. */
  async queryOraclePriceHistory(
    market: number,
    options: OraclePriceHistoryOptions,
  ): Promise<OraclePriceHistoryPage> {
    return queryOraclePriceHistoryPage(this.gatewayUrl, market, {
      ...options,
      fetch:
        options.fetch ??
        ((input, init) => {
          const url = String(input instanceof Request ? input.url : input);
          return this.httpTransport(url, init, readContext(url, "query"));
        }),
    });
  }

  /** Compatibility array of position snapshots. Absent close fields are empty
   * strings and timestamps are milliseconds. Use queryHistoryPositionsPage for
   * nullable fields, exact block times and opaque cursor continuation. */
  async queryHistoryPositions(
    addressHex?: string,
    opts?: {
      market?: number;
      fromMs?: number;
      toMs?: number;
      limit?: number;
      interval?: string;
    },
  ): Promise<HistoryPositionSnapshot[]> {
    const page = await this.queryHistoryPositionsPage(addressHex, opts);
    return page.positions.map((row) => ({
      owner: row.owner,
      market: String(row.market),
      side: row.side ?? "",
      entryPrice: row.entryPrice ?? "",
      size: row.size,
      blockHeight: row.blockHeight,
      timestamp: Date.parse(row.blockTime),
    }));
  }

  /** Gateway/indexer snapshots, newest first. Preserve filters when passing an
   * opaque nextCursor back in opts.cursor. Null close fields stay null.
   *
   * `interval` (`15m`, `1h`, `1d`, ...: the values `/v1/portfolio` takes)
   * serves, per market, the last snapshot in each epoch-aligned bucket of
   * `[fromMs, toMs)`; a bucket in which a market has no snapshot has no row for
   * it. Widths are at most 365 days. With an interval, `toMs` defaults to now
   * and `fromMs` to 24 hours before it; without one there is no default window.
   * The server rejects more than 5,000 whole bucket widths with `invalid_interval`.
   * Keep the interval and filters with each cursor; explicit bounds prevent
   * the default window moving between pages. The cursor pins the first page's
   * snapshot height. Row shape and newest-first ordering are unchanged. */
  async queryHistoryPositionsPage(
    addressHex?: string,
    opts: {
      market?: number;
      fromMs?: number;
      toMs?: number;
      limit?: number;
      cursor?: string;
      interval?: string;
    } = {},
  ): Promise<HistoryPositionsPage> {
    const hex = addressHex ?? this.addressHex;
    if (!hex) return { positions: [], nextCursor: "" };
    const owner = historyOwner(hex);
    const params = historySearchParams(opts);
    if (opts.market !== undefined) {
      if (
        !Number.isInteger(opts.market) ||
        opts.market < 0 ||
        opts.market > 0x7fffffff
      )
        throw new Error("Invalid history market");
      params.set("market", String(opts.market));
    }
    if (opts.interval !== undefined)
      params.set("interval", historyInterval(opts.interval));
    const query = params.toString();
    const json = await this.apiJson(
      `${this.gatewayUrl}/v1/history/positions/${owner}${query ? `?${query}` : ""}`,
      "account",
    );
    return decodeHistoryPositionsPage(json, owner, opts.market);
  }

  /**
   * Executed fills for an owner, newest first, keyset-paged. The endpoint
   * returns an envelope rather than a bare array: pass `opts.cursor` from a
   * previous page's `nextCursor` to continue; an empty `nextCursor` is the
   * last page. `fromMs` is inclusive, `toMs` exclusive (the API's uniform
   * half-open window), both epoch milliseconds. Omitting `addressHex` with
   * no bound key yields an empty page, matching the other history queries.
   */
  async queryHistoryFills(
    addressHex?: string,
    opts?: {
      market?: number;
      fromMs?: number;
      toMs?: number;
      limit?: number;
      cursor?: string;
    },
  ): Promise<HistoryFillsPage> {
    const hex = addressHex ?? this.addressHex;
    if (!hex) return { fills: [], nextCursor: "" };
    const params = new URLSearchParams();
    if (opts?.market !== undefined) params.set("market", String(opts.market));
    if (opts?.fromMs !== undefined) params.set("from", String(opts.fromMs));
    if (opts?.toMs !== undefined) params.set("to", String(opts.toMs));
    if (opts?.limit !== undefined) params.set("limit", String(opts.limit));
    if (opts?.cursor !== undefined && opts.cursor !== "") {
      params.set("cursor", opts.cursor);
    }
    const qs = params.toString();
    const url = `${this.readBaseUrl}/v1/history/fills/${hex}${qs ? `?${qs}` : ""}`;
    const res = await this.httpTransport(
      url,
      undefined,
      readContext(url, "account"),
    );
    const json = (await res.json()) as unknown;
    const body = (json ?? {}) as Record<string, unknown>;
    if (!res.ok || "error" in body) {
      const msg = (body.error as string) ?? `HTTP ${res.status}`;
      throw new Error(`API error: ${msg}`);
    }
    const rows = Array.isArray(body.fills)
      ? (body.fills as Array<Record<string, unknown>>)
      : [];
    return {
      fills: rows.map((row) => ({
        fillId: String(row.fill_id ?? "0"),
        market: Number(row.market ?? 0),
        blockHeight: Number(row.block_height ?? 0),
        blockTime: String(row.block_time ?? ""),
        price: String(row.price ?? "0"),
        quantity: String(row.quantity ?? "0"),
        makerOwner: String(row.maker_owner ?? ""),
        takerOwner: String(row.taker_owner ?? ""),
        makerSide: String(row.maker_side ?? ""),
        takerFee: Number(row.taker_fee ?? 0),
        makerFee: Number(row.maker_fee ?? 0),
      })),
      nextCursor: String(body.next_cursor ?? ""),
    };
  }

  /** One market's recent trade tape, newest first (`GET /v1/trades/{market}`),
   * from the serving node's in-memory buffer of its last 500 fills. The tape
   * starts empty after a node restart and is not complete history; use
   * `reads().tradeHistoryPage` for the indexed record. Times out after
   * `opts.timeoutMs` (default 5 seconds); a bad market or limit throws
   * `GatewayReadError` with kind `"configuration"`. */
  async queryRecentTrades(
    market: number,
    opts: RecentTradesOptions = {},
  ): Promise<RecentTrade[]> {
    const captured = { ...opts };
    const limit = recentTradesLimit(market, captured);
    const body = await boundedGatewayJson(
      `${this.readBaseUrl}/v1/trades/${market}?limit=${limit}`,
      this.httpTransport,
      captured,
    );
    return decodeRecentTrades(body, market, captured);
  }

  /** One newest-first page of an owner's funding payments
   * (`GET /v1/history/funding-payments/{owner}`, the indexed
   * `funding_settled` events). Keep filters fixed when passing `nextCursor`
   * back as `opts.cursor`; an empty `nextCursor` is the last page, as for
   * `queryHistoryFills`. Times out after `opts.timeoutMs` (default 5 seconds).
   * A caller mistake in `opts` throws `GatewayReadError` with kind
   * `"configuration"`. Omitting `addressHex` with no bound key yields an
   * empty page, like the other history queries. */
  async queryHistoryFundingPayments(
    addressHex?: string,
    opts: FundingPaymentsOptions = {},
  ): Promise<FundingPaymentsPage> {
    const hex = addressHex ?? this.addressHex;
    if (!hex) return { payments: [], nextCursor: "" };
    const owner = historyOwner(hex);
    const captured = { ...opts };
    const params = fundingPaymentsSearchParams(owner, captured);
    const body = await boundedGatewayJson(
      `${this.gatewayUrl}/v1/history/funding-payments/${owner}?${params}`,
      this.httpTransport,
      captured,
      { purpose: "account" },
    );
    return decodeFundingPaymentsPage(body, owner, captured);
  }

  /** One page of an owner's indexed account events
   * (`GET /v1/history/account-events`) in the stated order, optionally one
   * event type. Keep filters fixed when passing `nextCursor` back as
   * `opts.cursor`; an empty `nextCursor` is the last page, as for
   * `queryHistoryFills`. Times out after `opts.timeoutMs` (default 5 seconds)
   * and reads at most 16 MiB, enough for a full 5000-row page. A caller
   * mistake in `opts` throws `GatewayReadError` with kind `"configuration"`.
   * Omitting `addressHex` with no bound key yields an empty page. */
  async queryHistoryAccountEventsPage(
    addressHex: string | undefined,
    opts: AccountEventsOptions,
  ): Promise<AccountEventsPage> {
    const hex = addressHex ?? this.addressHex;
    if (!hex) return { events: [], nextCursor: "" };
    const owner = historyOwner(hex);
    const captured = { ...opts };
    const query = new URLSearchParams();
    for (const [name, value] of Object.entries(
      accountEventsParams(owner, captured),
    ))
      if (value !== undefined) query.set(name, String(value));
    const body = await boundedGatewayJson(
      `${this.gatewayUrl}/v1/history/account-events?${query}`,
      this.httpTransport,
      captured,
      { purpose: "account", maxBytes: ACCOUNT_EVENTS_MAX_BYTES },
    );
    return decodeAccountEventsPage(body, owner, captured);
  }

  // -----------------------------------------------------------------------
  // Chain status & block queries (via the gateway's /v1/* by default)
  // -----------------------------------------------------------------------

  async status(): Promise<{ latestHeight: number; latestAppHash: string }> {
    const url = `${this.chainBase}/status`;
    const res = await this.httpTransport(
      url,
      undefined,
      readContext(url, "query"),
    );
    const json = await res.json();
    const info = json.result.sync_info;
    return {
      latestHeight: Number(info.latest_block_height),
      latestAppHash: info.latest_app_hash,
    };
  }

  async getBlock(height?: number): Promise<Record<string, unknown>> {
    const params = height != null ? `?height=${height}` : "";
    const url = `${this.chainBase}/block${params}`;
    const res = await this.httpTransport(
      url,
      undefined,
      readContext(url, "query"),
    );
    const json = await res.json();
    if (json.error)
      throw new Error(json.error.message ?? JSON.stringify(json.error));
    return json.result;
  }

  async getBlockResults(height: number): Promise<Record<string, unknown>> {
    const url = `${this.chainBase}/block_results?height=${height}`;
    const res = await this.httpTransport(
      url,
      undefined,
      readContext(url, "query"),
    );
    const json = await res.json();
    if (json.error)
      throw new Error(json.error.message ?? JSON.stringify(json.error));
    return json.result;
  }

  // -----------------------------------------------------------------------
  // WebSocket streams (the gateway's multiplexed /ws feed)
  // -----------------------------------------------------------------------

  /**
   * One-shot orderbook snapshot from the gateway's `/ws` feed, read over a
   * connection of its own: it never answers from a book an existing
   * `subscribeOrderbook` built, so a stalled shared socket cannot serve stale
   * prices. Resolves the first `snapshot` frame and closes the connection.
   * Rejects with {@link FeedSubscriptionError} when the gateway refuses the
   * subscription, or when no snapshot arrives within `timeoutMs`.
   */
  orderbookSnapshot(
    market: number,
    timeoutMs = 10_000,
  ): Promise<OrderbookSnapshotFrame> {
    const feed = this.createFeed({ pingIntervalMs: 0 });
    this.snapshotFeeds.add(feed);
    return new Promise((resolve, reject) => {
      let settled = false;
      const finish = () => {
        settled = true;
        clearTimeout(timer);
        this.snapshotFeeds.delete(feed);
        feed.close();
      };
      const timer = setTimeout(() => {
        finish();
        reject(
          new FeedSubscriptionError(
            "orderbook",
            `orderbook snapshot for market ${market} timed out after ${timeoutMs}ms`,
          ),
        );
      }, timeoutMs);
      feed.subscribeOrderbook(market, (frame) => {
        if (settled) return;
        const raw = frame as OrderbookFrame | FeedErrorFrame;
        if (raw.type === "error") {
          finish();
          reject(new FeedSubscriptionError("orderbook", raw.error, raw.code));
        } else if (raw.type === "snapshot") {
          finish();
          resolve(raw);
        }
      });
    });
  }

  /** A new `/ws` connection with this client's URL, auth and headers. */
  private createFeed(opts: Partial<GatewayFeedOptions> = {}): GatewayFeed {
    let base = this.wsUrl;
    if (!base && typeof globalThis.location !== "undefined")
      base = globalThis.location.origin.replace(/^http/, "ws");
    return new GatewayFeed({
      url: `${base}/ws`,
      accountAuth: async (owner) =>
        this.hasSigner() ? this.accountAuth(owner) : {},
      headers: this.apiKey ? { "X-Api-Key": this.apiKey } : undefined,
      ...opts,
    });
  }

  /** Shared multiplexed /ws feed. Options apply on first creation only.
   * Reconnect restores snapshots, not missed events. Default auth reads the current signer.
   */
  feed(opts: Partial<GatewayFeedOptions> = {}): GatewayFeed {
    if (!this.gatewayFeed) this.gatewayFeed = this.createFeed(opts);
    return this.gatewayFeed;
  }

  /**
   * Account snapshot plus live stream, with auth renewed per reconnect.
   *
   * By default a reconnect recovers the events missed while disconnected:
   * the SDK reads `/v1/history/account-events` back to the last delivered
   * event (or the previous snapshot's `height`), retrying while
   * `/v1/history/status` shows history behind the new snapshot's `height`,
   * delivers the newer rows in order (marked `backfilled`), buffers live
   * frames meanwhile and drops those a backfilled row already delivered,
   * then resumes live delivery. `onRecovery` reports each reconnect's
   * outcome once: `unverified` when the snapshot has no `height`,
   * `unsupported` when the gateway predates 7.9.0 and sends no history key.
   * `recover: false` turns recovery off.
   */
  subscribeAccount(
    onFrame: (frame: AccountFrame) => void,
    opts: {
      owner?: string;
      auth?: false;
      recover?: boolean;
      onRecovery?: (status: AccountRecoveryStatus) => void;
    } = {},
  ): () => void {
    const owner = (opts.owner ?? this.addressHex)
      ?.replace(/^0x/i, "")
      .toLowerCase();
    if (!owner) throw new Error("No account owner available");
    const auth = async (address: string) =>
      opts.auth !== false && this.hasSigner() ? this.accountAuth(address) : {};
    if (opts.recover === false)
      return this.feed().subscribeAccount(owner, onFrame, auth);
    const recovery = recoveringAccountHandler({
      owner,
      onFrame,
      onRecovery: opts.onRecovery,
      fetchPage: (cursor, signal) =>
        this.accountHistoryPage(owner, cursor, signal),
      fetchIndexedHeight: (signal) => this.historyIndexedHeight(signal),
    });
    const unsubscribe = this.feed().subscribeAccount(
      owner,
      recovery.handle,
      auth,
    );
    this.accountRecoveries.add(recovery.close);
    return () => {
      this.accountRecoveries.delete(recovery.close);
      recovery.close();
      unsubscribe();
    };
  }

  /** One newest-first `/v1/history/account-events` page for recovery. */
  private async accountHistoryPage(
    owner: string,
    cursor: string | null,
    signal?: AbortSignal,
  ): Promise<AccountHistoryPage> {
    const res = await this.reads().accountEvents(
      {
        owner,
        order: "desc",
        limit: 500,
        ...(cursor ? { cursor } : {}),
      },
      { signal },
    );
    // Status before parse: a gateway error body need not be JSON, and a
    // SyntaxError from `res.json()` would bury the intended message.
    if (!res.ok) {
      let error: unknown;
      try {
        error = ((await res.json()) as { error?: string }).error;
      } catch {
        error = undefined;
      }
      throw new Error(
        `account history read failed: ${error ?? `HTTP ${res.status}`}`,
      );
    }
    const body = (await res.json()) as {
      account_events?: AccountHistoryRow[];
      next_cursor?: string | null;
      error?: string;
    };
    if (!Array.isArray(body.account_events))
      throw new Error(
        `account history read failed: ${body.error ?? `HTTP ${res.status}`}`,
      );
    return { rows: body.account_events, nextCursor: body.next_cursor ?? null };
  }

  /** The newest height history has indexed in full
   *  (`/v1/history/status` → `ingest.newest_height`). */
  private async historyIndexedHeight(signal?: AbortSignal): Promise<number> {
    const res = await this.reads().historyStatus({ signal });
    if (!res.ok)
      throw new Error(`history status read failed: HTTP ${res.status}`);
    const body = (await res.json()) as {
      ingest?: { newest_height?: unknown };
    };
    const height = body.ingest?.newest_height;
    if (typeof height !== "number")
      throw new Error(`history status read failed: HTTP ${res.status}`);
    return height;
  }

  subscribeOrderbook(
    market: number,
    onFrame: (frame: OrderbookFrame) => void,
  ): () => void {
    return this.feed().subscribeOrderbook(market, onFrame);
  }

  subscribeTrades(
    market: number,
    onFrame: (frame: TradeFrame) => void,
  ): () => void {
    return this.feed().subscribeTrades(market, onFrame);
  }

  /** Close the shared `/ws` feed, any pending `orderbookSnapshot` feed, any
   *  account backfill in progress, and stop their reconnect loops. */
  disconnect() {
    for (const close of this.accountRecoveries) close();
    this.accountRecoveries.clear();
    for (const feed of this.snapshotFeeds) feed.close();
    this.snapshotFeeds.clear();
    this.gatewayFeed?.close();
  }
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/**
 * Build the byte string the gateway expects for signed account-events stream
 * auth (`api-gateway` `account_ws_auth_message`):
 *
 *   "ProofExchange-account-events-v1" || chain_id(32B) ||
 *   owner(ascii hex) || after_id(i64 BE) || timestamp_ms(u64 BE)
 *
 * Signed with the account's Ed25519 key; the gateway re-derives the owner
 * from the public key and verifies the signature.
 */
function accountWsAuthMessage(
  chainId: Uint8Array,
  ownerHex: string,
  afterId: bigint,
  timestampMs: bigint,
): Uint8Array {
  const prefix = new TextEncoder().encode("ProofExchange-account-events-v1");
  const ownerBytes = new TextEncoder().encode(ownerHex);
  const msg = new Uint8Array(prefix.length + 32 + ownerBytes.length + 16);
  let o = 0;
  msg.set(prefix, o);
  o += prefix.length;
  msg.set(chainId, o);
  o += 32;
  msg.set(ownerBytes, o);
  o += ownerBytes.length;
  const dv = new DataView(msg.buffer);
  dv.setBigInt64(o, afterId, false);
  o += 8;
  dv.setBigUint64(o, timestampMs, false);
  return msg;
}

// Legacy lists carry base64 inside JSON, including payloads with their own
// decoded size caps. Bound the envelope without shrinking those payload caps.
const LEGACY_READ_MAX_BYTES = 8 * 1024 * 1024;

function strictDecodeMessagePack(bytes: Uint8Array): unknown {
  return asReadError("data", () => {
    // Decode first so a payload the decoder already refuses keeps its message.
    const value = msgpackDecoder.decode(bytes);
    rejectFloats(bytes);
    return value;
  });
}

/**
 * Governance reads carry a MessagePack envelope in `data`. A successful HTTP
 * response without that envelope is malformed, not an inactive registry or
 * an empty proposal page.
 */
function requireEncodedData(
  json: Record<string, unknown>,
  endpoint: string,
): string {
  if (typeof json.data !== "string" || json.data.length === 0) {
    throw new GatewayReadError(
      "malformed",
      "data",
      `API error: ${endpoint} response is missing encoded data`,
    );
  }
  return json.data;
}

/** A decoded MessagePack integer equals `id` without rounding. */
function wireU64Equals(value: unknown, id: bigint): boolean {
  return (
    value === id ||
    (typeof value === "number" &&
      Number.isSafeInteger(value) &&
      BigInt(value) === id)
  );
}

function toBase64(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes));
}

/** Coerce a decoded owner/destination field to bytes. serde encodes `[u8; N]`
 *  as a msgpack ARRAY (not BIN), so the decoder may hand back `number[]`; some
 *  encoders use BIN (`Uint8Array`). Accept both; null/undefined → empty. */
function toBytes(v: unknown): Uint8Array {
  if (v instanceof Uint8Array) return v;
  if (Array.isArray(v)) return Uint8Array.from(v as number[]);
  return new Uint8Array();
}

function fromBase64(b64: string): Uint8Array {
  const raw = asReadError("data", () => atob(b64));
  const arr = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) arr[i] = raw.charCodeAt(i);
  return arr;
}

function stripTrailingSlash(url: string): string {
  return url.replace(/\/+$/, "");
}

/**
 * Derive a direct-node URL from the gateway URL by remapping the
 * conventional local gateway port (9080) to a node port. Used only as a
 * fallback for the internal `useGateway: false` path when an explicit
 * `rpcUrl` / `apiUrl` is not supplied.
 *
 * When the gateway has no port (a hosted gateway on 80/443) the node is
 * assumed to sit behind the same host, so the URL is returned unchanged
 * minus any path/query/hash. Callers whose node ports differ from the
 * 26657/8080 convention must pass the URL explicitly.
 */
function deriveNodeUrl(gatewayUrl: string, fallbackPort: string): string {
  try {
    const url = new URL(gatewayUrl);
    if (url.port === "9080") {
      url.port = fallbackPort;
    }
    url.pathname = "";
    url.search = "";
    url.hash = "";
    return stripTrailingSlash(url.toString());
  } catch {
    return `http://localhost:${fallbackPort}`;
  }
}

function computeCometTxHash(txBytes: Uint8Array): string {
  return bytesToHex(sha256(txBytes)).toUpperCase();
}

/** Shape of a gateway `/exchange` JSON response body. */
interface GatewayResponseBody {
  status?: string;
  error?: string;
  txHash?: string;
  code?: number;
  log?: string;
  info?: string;
  height?: number;
  events?: TxEvent[];
  errorCode?: string;
  mode?: string;
  retryAfterMs?: number;
}

async function readGatewayBody(res: Response): Promise<{
  json?: unknown;
  error?: string;
  raw?: string;
}> {
  const raw = await res.text();
  if (!raw) return {};
  try {
    const json = JSON.parse(raw) as unknown;
    const error =
      typeof json === "object" &&
      json !== null &&
      "error" in json &&
      typeof (json as { error?: unknown }).error === "string"
        ? (json as { error: string }).error
        : undefined;
    return { json, error, raw };
  } catch {
    return { raw };
  }
}

/**
 * Parse the leading numeric code from a gateway error string.
 *
 * The gateway formats engine errors as `"<code>: <message>"` per the
 * `ExecErrorCode` table in `api-gateway/openapi.yaml`. This helper lets
 * the SDK branch on `code === 21` (fresh timestamp required) and similar
 * patterns the same way it does for CometBFT-path responses.
 *
 * Returns `null` when the string doesn't match the expected shape so
 * callers can fall back to a conservative default.
 *
 * Examples:
 *   "21: invalid nonce: expected 5, got 4" → 21
 *   "12: insufficient margin"               → 12
 *   "signature verification failed"         → null
 */
function parseLeadingErrorCode(s: string): number | null {
  const m = s.match(/^(\d+):\s/);
  if (!m) return null;
  const n = Number(m[1]);
  return Number.isFinite(n) ? n : null;
}

/** Copy protocol inputs without structuredClone or cross-realm instanceof checks. */
function cloneSigningInput<T>(value: T, orderInput = false): T {
  if (
    ArrayBuffer.isView(value) &&
    Object.prototype.toString.call(value) === "[object Uint8Array]"
  ) {
    const bytes = value as unknown as Uint8Array;
    return new Uint8Array(bytes) as T;
  }
  if (Array.isArray(value)) {
    if (orderInput) {
      return mapOrderEntries(value, (entry) =>
        cloneSigningInput(entry, true),
      ) as T;
    }
    return value.map((entry) => cloneSigningInput(entry, orderInput)) as T;
  }
  if (value && typeof value === "object") {
    if (orderInput) {
      // Only own enumerable string fields survive the snapshot and builder
      // spreads. Refuse anything they would silently leave behind.
      const prototype = Object.getPrototypeOf(value);
      if (
        prototype !== null &&
        (Object.getPrototypeOf(prototype) !== null ||
          !Object.prototype.hasOwnProperty.call(prototype, "constructor"))
      ) {
        throw new TypeError("Order inputs must be plain records");
      }
      return Object.fromEntries(
        Reflect.ownKeys(value).map((key) => {
          const descriptor = Object.getOwnPropertyDescriptor(value, key);
          if (
            typeof key !== "string" ||
            !descriptor?.enumerable ||
            !("value" in descriptor)
          ) {
            throw new TypeError(`Cannot copy order field: ${String(key)}`);
          }
          return [key, cloneSigningInput(descriptor.value, true)];
        }),
      ) as T;
    }
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [
        k,
        cloneSigningInput(v, orderInput),
      ]),
    ) as T;
  }
  return value;
}

/** Abort interrupts the sleep; callers inspect the signal for their own result policy. */
function abortableDelay(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal?.addEventListener("abort", done, { once: true });
  });
}

/** Per-read deadline with explicit cleanup, without AbortSignal.any/timeout. */
function readDeadline(
  ms: number,
  parent?: AbortSignal,
): { signal: AbortSignal; dispose(): void } {
  const controller = new AbortController();
  const abort = () => controller.abort(parent?.reason);
  if (parent?.aborted) abort();
  else parent?.addEventListener("abort", abort, { once: true });
  const timer = setTimeout(() => controller.abort(), ms);
  return {
    signal: controller.signal,
    dispose() {
      clearTimeout(timer);
      parent?.removeEventListener("abort", abort);
    },
  };
}
