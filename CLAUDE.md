# Proof-labs working agreement (Claude Code)

This file is project-level guidance for Claude Code, synced from `Proof-labs/.github` (`templates/agent-config/CLAUDE.md`). The org policy lives in `AGENTS.md`, which every agent reads, and this file imports it so there is one copy. Repo-specific instructions live below the `<!-- repo-specific -->` marker. Don't edit anything above it.

<!-- ===== org-policy (synced, do not edit by hand) ===== -->

@AGENTS.md
@.claude/skills/unslop/SKILL.md

<!-- ===== /org-policy ===== -->

<!-- repo-specific -->

# Proof Trading SDK — Claude Code guide

## Trading with the SDK

If a user asks you to connect to Proof Exchange and trade, here is the pattern:

1. **Generate keys** — `generateKeypair()` handles Ed25519 key creation.
   Derive the address with `pubkeyToOwner(publicKey)` (keccak256[12..32]).
2. **Create a client** — `new ExchangeClient({ chainId: "exchange-devnet-1" })`
   for the public devnet.
3. **Fund** — The user must have tokens. Call the faucet via
   `POST https://faucet.dev.proof.trade/drip` with an auth token.
4. **Trade** — `submitTx({ type: "PlaceOrder", data: { ... } })`.
   Prices are integer **micro-USDC** (6 dp). Quantities are integer counts of
   `10^-szDecimals` base units.
5. **Check results** — `ok` with a `height` means the tx executed in that
   block. Non-zero codes are engine refusals (12 = insufficient margin,
   21 = nonce collision, etc.).

Run the example:

```bash
npx tsx examples/connect-and-trade.ts
```

See [AGENTS.md](AGENTS.md) for the complete agent reference.

## Branching & pull requests

`dev` is the **integration** branch; `main` is the **release** branch. **All
feature work targets `dev` — never open a PR against `main` directly.** `main`
only ever advances by merging `dev` into it (see the release rule below).

**Before making any code edits:**

1. Branch off **`dev`** and open the PR **with `dev` as the base**. Never edit
   on `dev` or `main` directly, and never point a feature PR at `main`.
2. Link the work to a GitHub issue and name the branch `GH<issue>/<type>/<slug>`
   (e.g. `GH98/fix/oracle-source-vectors`), with `Closes #<issue>` or
   `Part of #<issue>` in the PR body. `W##-NN/<slug>` is still accepted for now.
3. Keep each PR to a single logical change, and add a test with every
   behaviour change.
4. Title each PR with one Conventional Commits prefix.

**Releasing (`dev` → `main`): always use "Create a merge commit" — never
"Rebase and merge" or "Squash and merge".** A rebase/squash of a sync PR
replays `dev`'s commits onto `main` under _new hashes_, so the same change ends
up as two different commits and the branches permanently diverge (and `dev` is
protected, so you cannot force-push the duplicates away). A merge commit
references the real commits, keeps a shared merge-base, and reconciles the
branches with no force-push. This applies to any `dev`↔`main` sync PR in either
direction.

See [CONTRIBUTING.md](CONTRIBUTING.md) for the full workflow and
[SECURITY.md](SECURITY.md) for reporting vulnerabilities (privately, never in a
public issue or PR).

# Proof Trading SDK

TypeScript SDK for the Proof Exchange — Ed25519 signing, MessagePack codec,
timestamp-nonce allocation, and gateway/CometBFT submission helpers.

## Commands

```bash
npm install
npm run build:wasm # build the Rust core → src/wasm (needs Rust + wasm-bindgen CLI)
#   the CLI version must match the exact-pinned wasm-bindgen crate version in
#   crates/proof-trading-sdk-wasm/Cargo.toml:
#   cargo install wasm-bindgen-cli --version 0.2.126
npm run build      # tsc -> dist/
npm test           # vitest run — REQUIRES build:wasm first (codec routes through WASM)
npx prettier --check .
```

The codec and signing run through a WASM build of the Rust core, so
`npm run build:wasm` must run before `npm test` / any codec call, and callers
`await ready()` once before encoding/signing (`ExchangeClient` does this
internally). See `docs/adr/0001-wasm-core-vs-parallel-types.md`.

## Layout

| Path                            | Role                                                |
| ------------------------------- | --------------------------------------------------- |
| `src/codec.ts`                  | MessagePack encode/decode; signed-envelope assembly |
| `src/crypto.ts`                 | Ed25519 sign/verify; keypair + owner derivation     |
| `src/client.ts`                 | `ExchangeClient`: submit, queries, nonce allocation |
| `src/errors.ts`                 | Typed engine/gateway error surface                  |
| `src/types.ts`                  | Action types + payload shapes — the wire contract   |
| `src/scenarios/`                | End-to-end matching/liquidation scenario tests      |
| `examples/connect-and-trade.ts` | End-to-end example for the devnet                   |

## Wire format rules

- All messages are MessagePack **positional arrays**, never maps. Field order
  is the wire layout — never reorder.
- Version 2 envelope: `[version=2, action_type, seq, payload, pubkey(32B), signature(64B)]`.
  Signature covers
  `DOMAIN_PREFIX(16B) || chain_id(32B) || action_type(1B) || seq(8B BE) || payload`.
- Version 3 envelope, signed by a key registered with `RegisterKey`:
  `[version=3, action_type, seq, address(20B), payload, signature]`. Signature covers
  `"ProofExchange-v4"(16B) || chain_id(32B) || 3(1B) || action_type(1B) || seq(8B BE) || address(20B) || payload`.
  The address's first byte is the key's scheme, which sets the signature length:
  64 bytes for Ed25519 (0x01), 3,309 for ML-DSA-65 (0x02).
- **Two distinct version numbers — do not conflate them:**
  - The **envelope `version` byte** is the first array element: `2`, or `3` for a
    registered key (from protocol 22.0).
  - The **signing domain prefix** of a version 2 envelope is `"ProofExchange-v3"`,
    and of a version 3 envelope `"ProofExchange-v4"` (16B each). The first is the V3 signing
    layout above, which binds `chain_id`. It was bumped to v3 when chain_id
    binding landed, and the exchange engine signs/verifies under v3.
  - Verified byte-identical against the golden vectors in
    `crates/spec/golden-vectors/*.hex`. Re-diff those after any wire change.
- The 32-byte `chain_id` binding closes cross-chain replay. Resolved from
  CometBFT `/status` and cached; offline callers of `signAndEncode` must pass it.
- `seq` is a wall-clock-ms timestamp nonce; the engine validates it against a
  sliding window (no strict sequential ordering).
- All monetary values (prices, balances, amounts, fees) are `u64` **micro-USDC**
  (6 dp; `1_000_000` = $1). Quantities are integer counts of
  `10^-sz_decimals` base units. **No floats.**
- New fields go at the **end** as optional so absent fields encode as `nil`
  (backward compatible). The action codec now lives in the **Rust core**, so
  adding an action means: add the struct + `impl_action_encoding!` entry in
  `crates/proof-trading-sdk` and `npm run build:wasm`; on the TS side add the
  `types.ts` interface/union + its `ActionType` byte, and (only if it introduces
  a new enum or a field name whose camel↔snake conversion is irregular) a
  mapping in `codec-adapter.ts`. `codec.ts` is no longer hand-edited per action.

## Reads decode through the wasm core

A read whose response type is in proof-wire (`proof_wire::query`, `proof_wire::types`) decodes in Rust: a `ReadKind` arm in `crates/proof-trading-sdk-wasm` (`decode_read`), then a `*FromWasm` adapter in `src/codec-adapter.ts` that only renames fields. Never hand-decode such a type in TypeScript or Python. If the type is not in proof-wire yet, add it there first (exchange `exchange-wire/src/query.rs`), then add the arm. The remaining hand decoders are reads whose types still live in exchange-core; move the type, then delete the decoder.

## Versioning & wire-format compatibility

Every package here (the npm `@proof-labs/trading-sdk`, Python distribution, and
`crates/*` Rust crates) ships **independent semver on the full
`MAJOR.MINOR.PATCH` line and is kept at `>= 1.0.0`**. We are off `0.x` on
purpose: under `0.x`, Cargo and npm caret ranges treat the _second_ number as
the breaking one, which is the wrong signal for a wire contract. At `>= 1.0.0`
only a **MAJOR** difference is incompatible; MINOR and PATCH are drop-in for
consumers. Do not reset to `0.x`, and do not bump an unchanged package merely
because another workspace package changed.

The SDK surfaces **reimplement** the exchange wire format (they do not pin
`exchange-core` directly), so engine compatibility does not arrive
automatically. Classify each package against the new engine wire and update its
upstream-core pin by hand. For any package that encodes or decodes messages,
the wire format is part of its public contract and drives the bump:

- **PATCH** — no wire change. Internal fix, perf, refactor, docs. Identical bytes, identical decode for every existing message.
- **MINOR** — a wire change that older versions can **still decode**. Purely additive: messages produced before the change still round-trip on the new code and the previous code still accepts what the new code emits. Examples: a new trailing optional field that encodes as `nil` when absent; a new `action_type`; **adding a new signable wire variant — MINOR if and only if transactions produced before the change still decode successfully.**
- **MAJOR** — a wire change that makes an older version **fail to decode**, or makes the new code reject what an old version produced. Examples: **removing/deprecating an existing wire format**; reordering a positional array; changing a field type or scale; bumping the envelope `version` byte or the signing domain prefix (`DOMAIN_PREFIX`).

Rule of thumb: **every wire-format change is at least a MINOR bump; if it breaks backward decode in either direction it is a MAJOR bump.** Prove decodability before calling something MINOR — re-diff the golden vectors in `crates/spec/golden-vectors/*.hex` and add a decode test for the previous version's bytes.

Evaluate compatibility per package. A package whose decoder rejects the new
wire, or whose public source API is incompatible, takes a **MAJOR** bump. A
binding whose existing public API and decoder remain compatible may take a
**MINOR** bump even when it adds support for the engine's next wire major; its
manifest must still pin the compatible upstream-core major. Unchanged helper
crates keep their current version. Record the compatible engine version and
the package-specific bump rationale in `CHANGELOG.md` on every release.

### Changelog discipline — update it per-PR, never at release time

`CHANGELOG.md` is updated **in the same PR as the change**, not reconstructed at release. Every PR that changes observable behaviour — wire format, public API surface (TS/Rust/Python), routing, query methods, defaults, error semantics, or a security fix — adds at least one line under `## [Unreleased]` in the right [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) group (`Added` / `Changed` / `Deprecated` / `Removed` / `Fixed` / `Security`). A behaviour-changing PR with no CHANGELOG line is incomplete — call it out in review.

This rule exists because we already lost history the other way: `0.1.0` sat as a single "Initial public release" line while gateway-only read/stream routing, the full Python/PyO3 SDK, dedicated builders for all core action types, conformance coverage of every action, engine-parity (CreateMarket fields, AtomicBasketOrder), the public-API pruning of internal abstractions, and multiple security/leak fixes all landed **unrecorded**. A release entry assembled from memory drops most of what shipped. When `[Unreleased]` is kept current per-PR, cutting a release is mechanical: rename `[Unreleased]` to the new `MAJOR.MINOR.PATCH`, add the dated compare link, open a fresh empty `[Unreleased]` — the substance is already written.

## Unit conventions

| Field      | Scale                                | Example                    |
| ---------- | ------------------------------------ | -------------------------- |
| Prices     | micro-USDC (6 dp)                    | `66_750_000_000` = $66,750 |
| Balances   | MicroUSDC (6 dp)                     | `100_000_000_000` = $100k  |
| Fees/Rates | Basis points                         | `500` = 5%                 |
| Addresses  | 20 bytes — keccak256(pubkey)[12..32] | `pubkeyToOwner()`          |

## Spec / contract sync

The SDK's accepted wire shapes must not drift from the gateway. The gateway
owns its `openapi.yaml` spec and pins the exchange engine by version. When a
wire-format change affects the SDK:

1. Update `types.ts` / `codec.ts` and the partner gateway spec in the same
   review window. The spec is the contract — do not let it drift behind a wire
   change.
2. Add or update at least one test that exercises the new shape (a happy-path
   encode/decode round-trip plus one malformed/negative case).
3. Call out the change in the PR under a "Spec/SDK changes" heading; if nothing
   changed, say so explicitly.

`src/types.ts` and `src/codec.ts` are the source of truth for the action set —
do not hardcode action counts elsewhere; they change as the engine grows.

> **Note — the action codec + signing run through a WASM build of the Rust
> core.** `src/codec.ts` is now a thin adapter (`codec-adapter.ts`) over a
> `wasm-bindgen` binding of `encode_payload_dyn` / `decode_payload_dyn` +
> signing; the Rust registry is the single source of truth and the bytes are
> engine-identical by construction. Consequences: `npm run build:wasm` must run
> before tests/codec use, and callers `await ready()` once before
> encoding/signing (`ExchangeClient` does this internally). See
> [docs/adr/0001-wasm-core-vs-parallel-types.md](docs/adr/0001-wasm-core-vs-parallel-types.md)
> for why WASM (not codegen or a hybrid) was chosen.

## Network policy — gateway only

**All SDK traffic goes through the API gateway. No exceptions for external
callers.** This holds for every SDK (TypeScript, Python) — the gateway is the
single public surface; treat direct node access as internal-only.

"All traffic" means submission **and** every read: order submission, account /
orderbook / market / history queries, transaction-status polling, chain
status/blocks (`/v1/status`, `/v1/block`, `/v1/block_results`), the chain-id
bootstrap, and the live WebSocket feed. External clients must **not** assume the
CometBFT RPC or the Go API server are reachable — those sit behind the gateway
and may be firewalled off in a public deployment.

- **One endpoint.** Public callers configure only the gateway URL. Prod default
  is `https://api.dev.proof.trade` (port 443). Local stack: the gateway is
  **port 9080** — that is the port external clients use. `8080` (Go API) and
  `26657` (CometBFT RPC) are upstreams the gateway fronts, not client targets.
- **Single source of truth.** `ExchangeClient` takes one `gatewayUrl`; the
  internal `rpcUrl` / `apiUrl` are derived from it (local gateway `9080` →
  `26657` / `8080`) and consulted only on the `useGateway: false` path.
- **`useGateway` is the master switch.** Under the default `useGateway: true`,
  `ExchangeClient` routes **all** traffic through `gatewayUrl`: reads
  (`readBaseUrl`), tx-status polling (`txStatusUrl` → `/v1/tx/{hash}`), chain
  status/blocks and the chain-id bootstrap (`chainBase` → `/v1/status`,
  `/v1/block`, `/v1/block_results`), the WebSocket feed, and submission.
  `useGateway: false` is the internal-only direct-node path for in-cluster
  tools (market makers, the PLP, oracle feeder) and the scenario harness. Never document or
  default it for the public SDK, and never add a fresh hard-coded `rpcUrl` /
  `apiUrl` call that bypasses the base getters.

## SDK scope — every gateway interaction, admin calls included

**Every gateway interaction an application makes goes through the SDK**:
trading actions, reads, streams, the oracle health check and admin calls alike
([ADR 0003](docs/adr/0003-every-gateway-interaction-through-the-sdk.md),
accepted 2026-09-16, which supersedes
[ADR 0002](docs/adr/0002-oracle-health-out-of-scope.md)). No gateway call is
out of scope for being "operational" or "admin-only". When Web-UI, Web Admin, a
bot or a script needs a gateway route the SDK does not cover, add the SDK
method; do not leave the caller to hand-roll it.

- **Oracle health.** `ExchangeClient.reads().oracleHealth()` forwards
  `GET /v1/oracle/health` with the response body, HTTP errors and cancellation
  intact. Freshness thresholds and display policy stay in the application, and
  the read is not trading authorization. Extend it rather than adding a parallel
  `queryOracleHealth()`. Grafana Markets Health remains the operational
  dashboard; the SDK does not become a monitoring service.
- **Admin and operator calls.** They ship in the SDK for their consumers, but
  the engine still gates them behind allowlists and multisig: being in the SDK
  grants no authority. Trading integrations can keep typing their calls as
  `TraderAction`.

## Security notes

This SDK signs and encodes value-bearing transactions. Treat signing and codec
paths as security-critical:

- Never log private keys, seeds, or signatures. Keep key material out of error
  messages and debug output.
- Codec round-trips must be exact (`encode → decode` structural equality) for
  every action — the scenario and codec tests are the regression guard.
- Prefer typed errors (`src/errors.ts`) over string matching for engine/gateway
  rejection handling.
