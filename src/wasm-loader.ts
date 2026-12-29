/**
 * Lazy loader for the WASM core (`crates/proof-trading-sdk-wasm`, built into
 * `src/wasm/` by `npm run build:wasm`).
 *
 * WASM instantiation is asynchronous — browsers disallow synchronous compile of
 * a module this size on the main thread (see ADR 0001). Call `await ready()`
 * once before any codec/signing call that routes through WASM; after it
 * resolves, `getWasm()` returns the initialized exports synchronously.
 *
 * The generated module and binary use literal relative references on purpose:
 * package consumers such as Vite must be able to discover, copy, and rewrite
 * both assets into their own build. `npm run build:wasm` runs before TypeScript,
 * so those generated files exist whenever this source is compiled.
 */

/** The subset of the generated WASM bindings the SDK uses. */
export interface WasmCore {
  /** wasm-bindgen init — accepts the `.wasm` bytes (Node) or fetches by URL
   *  (browser), passed as `{ module_or_path }` (the single-object form current
   *  wasm-bindgen requires; the bare positional argument is deprecated). */
  default: (options?: {
    module_or_path?: BufferSource | URL;
  }) => Promise<unknown>;
  encode_payload(actionType: number, fields: unknown): Uint8Array;
  decode_payload(actionType: number, payload: Uint8Array): unknown;
  /** Strict, type-preserving MessagePack preflight for gateway read payloads.
   *  Throws when the bytes carry a float family or another shape no read DTO
   *  may contain. */
  reject_floats(bytes: Uint8Array): void;
  /** Wire-typed node read responses `decode_read` accepts. */
  ReadKind: {
    readonly Markets: number;
    readonly Events: number;
    readonly Event: number;
    readonly Account: number;
    readonly AdminAction: number;
    readonly BridgeStatus: number;
    readonly BridgeRegistry: number;
    readonly PendingWithdrawals: number;
    readonly PendingDeposits: number;
    readonly BridgePayoutConfig: number;
    readonly AgreedDeposits: number;
    readonly ParkedDeposits: number;
    readonly AuthorizedAgents: number;
    readonly InsuranceFundDirectory: number;
    readonly InsuranceFundState: number;
    readonly AccountV2: number;
    readonly FinancialStateV2: number;
    readonly Validators: number;
  };
  /** Strictly decode a node read response as its wire type (serde-shaped JS). */
  decode_read(kind: number, bytes: Uint8Array): unknown;
  /** The pending-deposits cursor: `signature` (exactly 64 bytes), then the
   *  two locator indexes as big-endian `u16`, `0xffff` for an absent inner
   *  index. Throws unless the signature has exactly 64 bytes. */
  deposit_cursor_bytes(
    signature: Uint8Array,
    topIndex: number,
    innerIndex: number | undefined,
  ): Uint8Array;
  /** Canonical resting orders, validated against the requested owner. */
  decode_open_orders(bytes: Uint8Array, owner: Uint8Array): unknown;
  /** One order by id (`orderStatus`), bound to `orderId`, or null; its owner is not bound. */
  decode_order_status(bytes: Uint8Array, orderId: bigint): unknown;
  /** The market listing decoded row by row: decoded rows, their field counts, refused rows. */
  decode_market_listing(bytes: Uint8Array): unknown;
  /** The events listing decoded row by row: decoded events and refused rows. */
  decode_event_listing(bytes: Uint8Array): unknown;
  /** The pinned wire `MarketConfig`'s field count. */
  market_config_fields(): number;
  /** Decode a complete `/v1/markets-snapshot` HTTP body bound to `chainId`. */
  decode_markets_snapshot(body: Uint8Array, chainId: Uint8Array): unknown;
  /** Decode a complete `/v2/markets-snapshot` HTTP body bound to `chainId`. */
  decode_markets_snapshot_view(body: Uint8Array, chainId: Uint8Array): unknown;
  signing_message(
    chainId: Uint8Array,
    actionType: number,
    seq: bigint,
    payload: Uint8Array,
  ): Uint8Array;
  /** Strictly verify a detached signature on the exact bridge message bytes. */
  verify_raw_signature(
    publicKey: Uint8Array,
    signature: Uint8Array,
    message: Uint8Array,
  ): boolean;
  /** The canonical bytes a bridge operator signs for one message,
   *  `fields` tagged by `kind` (see `BridgeMessageFields`). */
  bridge_message_preimage(fields: unknown): Uint8Array;
  encode_signed_tx(
    actionType: number,
    payload: Uint8Array,
    seq: bigint,
    pubkey: Uint8Array,
    signature: Uint8Array,
  ): Uint8Array;
  sign_and_encode(
    chainId: Uint8Array,
    actionType: number,
    payload: Uint8Array,
    seq: bigint,
    secretKey: Uint8Array,
  ): Uint8Array;
  sign_and_encode_registered(
    chainId: Uint8Array,
    actionType: number,
    payload: Uint8Array,
    seq: bigint,
    scheme: number,
    seed: Uint8Array,
  ): Uint8Array;
  sign_registered_message(
    scheme: number,
    seed: Uint8Array,
    message: Uint8Array,
  ): Uint8Array;
  registered_signing_message(
    chainId: Uint8Array,
    actionType: number,
    seq: bigint,
    address: Uint8Array,
    payload: Uint8Array,
  ): Uint8Array;
  encode_registered_tx(
    actionType: number,
    payload: Uint8Array,
    seq: bigint,
    address: Uint8Array,
    signature: Uint8Array,
  ): Uint8Array;
  check_registered_envelope(bytes: Uint8Array): void;
  registered_public_key(scheme: number, seed: Uint8Array): Uint8Array;
  registered_address(scheme: number, publicKey: Uint8Array): Uint8Array;
  pubkey_to_owner(pubkey: Uint8Array): Uint8Array;
  chain_id_from_string(chainId: string): Uint8Array;
  admin_proposal_content_hash(
    chainId: Uint8Array,
    proposalId: bigint,
    registryVersion: bigint,
    threshold: number,
    proposer: Uint8Array,
    createdHeight: bigint,
    createdMs: bigint,
    expiryMs: bigint,
    action: unknown,
  ): Uint8Array;
  /** Bridge v1 canonical 221-byte `WithdrawalAuthorizationV1` (camelCase fields in, bytes out). */
  encode_withdrawal_authorization(fields: unknown): Uint8Array;
  /** Bridge v1 `SHA256(canonical authorization)` — the identity the engine binds. */
  withdrawal_authorization_digest(fields: unknown): Uint8Array;
}

let cached: WasmCore | null = null;
let initPromise: Promise<WasmCore> | null = null;

function isNode(): boolean {
  // Read `process` off globalThis so this compiles without `@types/node`
  // (the SDK is browser-first and does not depend on Node typings).
  const g = globalThis as { process?: { versions?: { node?: string } } };
  return typeof g.process?.versions?.node === "string";
}

interface NodeProcess {
  versions?: { node?: string };
  getBuiltinModule?: (name: string) => unknown;
}

interface NodeFs {
  readFileSync(path: string): BufferSource;
}

interface NodeUrl {
  fileURLToPath(url: URL): string;
}

/**
 * Resolve Node built-ins without placing a statically discoverable `node:*`
 * import in the browser dependency graph. Next/Webpack follows ordinary
 * dynamic-import specifiers even when their branch is runtime-only. Node 22+
 * uses `process.getBuiltinModule`; Node 20 uses a deliberately hidden native
 * dynamic import so existing integration runners remain supported.
 */
async function nodeBuiltin<T>(name: string): Promise<T> {
  const process = (globalThis as { process?: NodeProcess }).process;
  if (process?.getBuiltinModule) {
    return process.getBuiltinModule(name) as T;
  }
  // `Function` keeps the `node:` specifier out of Webpack's module graph. It
  // runs only in the Node branch; browsers never evaluate it. Do not replace
  // this with `import("node:fs")` without rerunning the Next/Webpack consumer
  // smoke test.
  const nativeImport = Function("specifier", "return import(specifier)") as (
    specifier: string,
  ) => Promise<unknown>;
  return (await nativeImport(`node:${name}`)) as T;
}

/**
 * Initialize the WASM core (idempotent). Resolves once the module is ready;
 * concurrent callers share a single instantiation.
 */
export async function ready(): Promise<void> {
  if (cached) return;
  if (!initPromise) {
    initPromise = instantiate();
  }
  const attempt = initPromise;
  try {
    await attempt;
  } catch (e) {
    // A failed init (e.g. a transient fetch error for the .wasm binary in a
    // browser) must not stay cached, or every later call replays the same
    // rejection until page reload. Clear it so the next `ready()` retries —
    // unless a newer attempt is already in flight.
    if (initPromise === attempt) initPromise = null;
    throw e;
  }
}

async function instantiate(): Promise<WasmCore> {
  // Keep this import literal: Vite/Rollup must see the generated module in
  // a consuming application's dependency graph.
  const mod =
    (await import("./wasm/proof_trading_sdk_wasm.js")) as unknown as WasmCore;
  // Likewise, a literal URL lets the consumer's bundler emit the binary as
  // a hashed asset rather than leaving a broken node_modules-relative URL.
  const wasmUrl = new URL(
    "./wasm/proof_trading_sdk_wasm_bg.wasm",
    import.meta.url,
  );
  if (isNode()) {
    const fs = await nodeBuiltin<NodeFs>("fs");
    const url = await nodeBuiltin<NodeUrl>("url");
    const path = url.fileURLToPath(wasmUrl);
    await mod.default({ module_or_path: fs.readFileSync(path) });
  } else {
    await mod.default({ module_or_path: wasmUrl });
  }
  cached = mod;
  return mod;
}

/**
 * The initialized WASM exports. Throws if `ready()` has not completed — this
 * keeps the codec entry points synchronous while making the async init explicit.
 */
export function getWasm(): WasmCore {
  if (!cached) {
    throw new Error(
      "WASM core not initialized — call `await ready()` before encoding/signing",
    );
  }
  return cached;
}
