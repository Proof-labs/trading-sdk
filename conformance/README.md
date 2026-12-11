# Cross-language conformance vectors

Golden test vectors that pin the **wire contract** of the Proof trading SDK
across every language binding. The Rust core is the source of truth; it
generates the vectors, and each binding (Rust, Python, TypeScript) must
reproduce every `expect` byte-for-byte. A divergence is a release blocker — it
means two SDKs would sign or encode the same logical action differently.

The shared [codec](codec.ndjson), [signing](signing.ndjson), [vote preimage](vote-preimages.ndjson), and
[nonce](nonce.ndjson) vectors define the cases checked by the Rust, Python,
and TypeScript runners. The bridge-message preimages are derived from the wire
contract's `vote_message` / `record_message` methods and pin the bytes a bridge
operator signs, independently of the envelope payload. Each row names its
message `kind` (`withdrawal_paid`, `withdrawal_payout_dead`, `payout_record`,
`deposit`, `pause_bridge`); ids, epochs, amounts and times are decimal strings,
so a runner without 64-bit integers keeps them exact. The TypeScript runner skips the nonce family because
it exposes no standalone nonce step function. See [Running the runners](#running-the-runners)
for commands and the [CI workflow](../.github/workflows/ci.yml) for automation.

---

`account-v2.hex` pins the engine map-encoded account response. The Rust,
TypeScript and Python account-v2 tests share these exact bytes.
`account-v2-legacy.hex` pins the previous response without `orders` for
mixed-version gateway rollouts. Retire its adapter and fixture once every
supported gateway serves the account response with `orders`.

`financial-state-v2.hex` pins proof-wire's named encoding of a
`query_v2::FinancialState` (`GET /v2/financial/state`): one account with a
stored `fee_override_seq`, one with nil. The Rust test checks the bytes equal
`query_v2::encode` of the expected view; the TypeScript and Python tests share
them and drop the key to stand in for an older node.

## Layout

```
conformance/
  README.md         ← this file
  codec.ndjson      ← action fields → exact MessagePack payload bytes
  signing.ndjson    ← (payload, key) → wire envelope; pubkey → owner address
  nonce.ndjson      ← (last, now_ms…) → allocated nonce sequence
  vote-preimages.ndjson ← bridge-operator message → exact Ed25519 preimage
  events.ndjson     ← engine event → its ABCI type and attributes
  errors.ndjson     ← (code, log) → engine error name
  binary.ndjson     ← Yes/No book orders and reads in No terms

crates/spec/        ← the vector machinery (Rust)
  src/lib.rs            schemas + reference impls (the single source of truth)
  src/bin/gen_vectors.rs  generator: writes the NDJSON files
  tests/runner.rs       Rust runner (regression guard)

python/tests/test_conformance_vectors.py   Python runner
src/conformance.test.ts                     TS runner (codec + signing)
```

### Authority model

```
        gen-vectors (Rust core)
                │  writes
                ▼
        conformance/*.ndjson  ◄── checked into git
          │         │        │
          ▼         ▼        ▼
       Rust      Python     TS        each asserts it reproduces every `expect`
      runner     runner    runner
   (regression) (x-lang)  (x-lang)
```

The Rust runner re-derives the `expect` from the same core that generated it,
so it is a **regression guard** (catches accidental core changes). The
cross-language guarantee comes from the **Python and TS runners** asserting
against the identical checked-in bytes.

---

## Format

**NDJSON** — one self-describing JSON case per line. Chosen deliberately:

- It is the indexer's archive format (`indexer/pkg/envelope`, `<height>.ndjson`),
  so the same streaming reader can replay **real historical signed txs**
  through the SDK (see [Replay corpus](#replay-corpus-planned)).
- Line-addressable: a failure points at `codec.ndjson:12`.
- Diffs cleanly in review; append-only growth doesn't reflow the file.

### Byte representation

| Where | Encoding | Why |
|-------|----------|-----|
| Byte **inputs** (`owner`, `signer`, `pubkey`, `secret_key`, `chain_id`) | JSON **array of u8** — `[1,1,…]` | The one form every consumer decodes with no special-casing: `serde_json`/`pythonize` route it into the `wire` newtypes' `visit_seq`; TS does `Uint8Array.from(arr)`. |
| Opaque **outputs** (`payload_hex`, `expect_envelope_hex`, `expect_owner_hex`) | lowercase hex string | Compact, obviously opaque, trivial to eyeball-diff. |
| Integers (`price`, `quantity`, `seq`, nonce fields) | plain JSON number | Fits u64; bindings coerce to their native int (Python int, TS `bigint`). |

### Line schemas

**`codec.ndjson`** — `CodecCase`:
```json
{"case":"place_order/min","action_type":1,"input":{ …snake_case fields… },"expect":{"payload_hex":"…"}}
```
`input` is the action's snake_case field dict; byte fields are u8 arrays.

**`signing.ndjson`** — `SigningCase`, tagged by `kind`:
```json
{"kind":"sign","case":"…","chain_id":[…32],"action_type":1,"seq":1,"payload_hex":"…","secret_key":[…32],"expect_envelope_hex":"…"}
{"kind":"owner","case":"…","pubkey":[…32],"expect_owner_hex":"…"}
```

**`oracle-permissions-committed.ndjson`** — engine-captured committed
`/v1/oracle/permissions` reads, not generated by `gen-vectors`:
```json
{"case":"v3/fresh_primary","exchange":"<commit>","format":3,"hex":"…","expect":{…}}
```
Each `hex` is `rmp_serde::to_vec` of exchange-core's seven-slot
`OraclePermissionsInfo` at the named exchange commit, with the fourteen-field
primary-with-fallback verdict (exchange#831). The TS and Rust decoders must
reproduce every `expect`. `oracle-permissions-unavailable.hex` is the matching
engine vector for an `Unavailable` read with no policy.

**`events.ndjson`** — `EventCase`:
```json
{"case":"liquidation_failed/engine_error","event":{"LiquidationFailed":{"code":22,"owner":[…20],"refusal":null}},"expect":{"event_type":"liquidation_failed","attributes":[["owner","cdcd…"],["code","22"],["refusal",""]]}}
```
`event` is proof-wire's `Event` in its serde JSON form; `expect` is the ABCI
event type and attributes, in write order, that the engine's encoder renders
for it (chain coordinates excluded). The Rust runner re-encodes `event`; the
TypeScript runner decodes `expect` with `decodeLiquidationEvent` and checks it
yields `event`'s fields. Python ships no event decoders, so its runner does not
read this family.

**`nonce.ndjson`** — `NonceCase`:
```json
{"case":"clock_ticks","last":0,"now_ms":[1000,1001,1002],"expect":[1000,1001,1002]}
```
Pins the pure step `nonce(last, now_ms) = max(now_ms, last+1)`, run as a
sequence (each output feeds the next `last`). Each binding must expose this
step *separately from the wall clock* so it is vectorable — see
`NonceAllocator.step` (Python) and `nonce_step` (Rust).

---

## Regenerating

```bash
cargo run -p proof-trading-sdk-conformance --bin gen-vectors
```

Writes the generated vector files from the Rust core. **CI must run this and fail if the
tree is dirty:**

```bash
cargo run -p proof-trading-sdk-conformance --bin gen-vectors
git diff --exit-code conformance/      # nonzero ⇒ vectors drifted from core
```

This makes the vectors a tracked artifact of the core — they cannot silently
fall out of sync.

### Captured CometBFT vectors

`comet-transaction-roots.json` is not generated from the Rust core. It holds
real exchange-devnet-1 blocks (CometBFT 0.39), copied verbatim from
`GET https://api.dev.proof.trade/v1/block?height=<height>`: `block.data.txs`
and `block.header.data_hash`, for blocks with 0, 1, 3 and 5 transactions
(3 and 5 exercise the uneven power-of-two split). To regenerate, fetch such
blocks and replace the file. `src/transactions-root.test.ts`,
`src/block-results-window.test.ts` and `python/tests/test_chain_evidence.py`
all load this one file.

## Running the runners

```bash
# Rust (regression guard) — green
cargo test -p proof-trading-sdk-conformance

# Python (cross-language) — green
#   requires the native ext built: maturin develop in python/ first
(cd python && VIRTUAL_ENV=../.venv PATH=../.venv/bin:$PATH python -m pytest tests/test_conformance_vectors.py)

# TypeScript (cross-language) — codec + signing green
npx vitest run src/conformance.test.ts
```

---

## Handoff checklist

Ordered by value. Items 1–2 complete the cross-language guarantee; 3+ widen it.

### 1. Full codec coverage (generator)

Use `crates/spec/src/bin/gen_vectors.rs` and [codec.ndjson](codec.ndjson) to
review coverage of the current action set and its edge cases. Concretely:

- [ ] One case per current `ActionType`.
- [ ] Integer edges: `0`, `u64::MAX` for every price/quantity/id field.
- [ ] Optional/`None` vs `Some`: `client_order_id`, market-scoped cancels,
      serde-default tails (`CreateMarket.pool_id`).
- [ ] Every flag combo that changes layout: `post_only`/`reduce_only`, each
      `TimeInForce` (Gtc/Ioc/Fok), each `Side`.
- [ ] Every enum: `Outcome`, `PriceComparison`,
      `MarkSourceMode`.
- [ ] Nested shapes: `EventOracleSource` (3 variants), `FeeTier` lists.

### 2. TypeScript runner (`src/conformance.test.ts`)

All three blockers resolved:

- [x] **Export a payload-only encoder.** `encodePayloadBytes(action): Uint8Array`
      exported from `src/codec.ts` (and barrel `src/index.ts`). Codec block passes.
- [x] **Finish the `toAction` adapter.** All action types wired. Codec block passes.
- [x] **Add a sign-from-payload entry point.** `signEnvelopeFromPayload(chainId, actionType,
      seq, payloadBytes, privateKey)` in `src/codec.ts`. Signing block passes (1 sign + 2 owner
      vectors). Nonce is timestamp-derived — the TS SDK does not expose a standalone
      step function, matching the sibling SDKs' design.

**Known gaps:** No nonce vectors (not applicable).

### 3. CI wiring

- [ ] Add the regen drift check (above) and all three runners to CI.
- [ ] Gate releases on a green TS runner.

### 4. Replay corpus (see below)

---

## Replay corpus (planned)

The richest vectors are **real signed transactions** from the indexer archive.
`crates/spec/src/lib.rs` has the schema (`ArchiveEnvelope`, mirroring
`indexer/pkg/envelope`) and a `replay_check` **stub**.

Plan: stream `<height>.ndjson`, base64-decode each `kind=="tx"` `raw.tx`,
`decode_tx` it through the core, re-encode, assert **byte-identical round-trip**
and that the signature **verifies**. This catches any encode/decode asymmetry
against production traffic, for free.

- [ ] Confirm the archived `tx` framing. **Caveat:** it may be wrapped by
      CometBFT (the tx bytes could be the CometBFT tx envelope, not the bare
      Proof envelope). Confirm before implementing `replay_check`, or the
      round-trip will fail on framing, not on a real codec bug.
- [ ] Implement `replay_check`; add a `replay/` runner pointed at a small
      checked-in archive slice (scrub anything sensitive first).

---

## Caveats / gotchas

- **Signing prefix.** The signing-domain string is pinned for
  signature compatibility; do not "fix" it. Any change invalidates every
  already-issued signature and breaks the signing vectors by design.
- **rmp-serde minimal-int encoding.** The core emits integers in minimal width.
  The TS SDK reproduces this via `minimizeBigInts` in `codec.ts`; if a TS codec
  vector mismatches by a leading byte, suspect int-width, not field order.
- **Unit enums serialize as name-strings** (`"Buy"`, `"Gtc"`), not indices —
  the vectors encode them as strings in `input` accordingly.
- **Wire newtypes accept bytes or seq.** The Rust `wire` newtypes deserialize
  from either a byte string or a u8 seq; vectors use seq so JSON has one form.
- **Vectors reflect the core at generation time.** They are only as correct as
  the core. They guard *cross-language agreement*, not spec-correctness — a
  shared bug across all three bindings would pass. Pair with the spec review.

`market-stats.json` pins the exact JSON strings and nullable fields consumed by
both the TypeScript and Python market-statistics decoders.

`deposit-address.json` pins the `GET /v1/deposit-address/{account}` answers
(ready, sub-account, rate-limited, paused and unavailable; status, headers and
body, byte for byte) that Proof-labs/deposit-address-service `tests/routes.rs` asserts and
api-gateway passes through. It is identical to api-gateway's
`tests/fixtures/deposit-address.json`; the TypeScript runner is
`src/deposit-address.test.ts`.

`positions-history.json` is a synthetic two-page bucketed answer of
`GET /v1/history/positions` (`interval=1h`): two markets tied on one block, a
closed position with null side and entry price, an entry price above 2^53 and
an opaque cursor. Its rows use the column set and `block_time DESC,
block_height DESC, market DESC` order of Proof-labs/indexer
`crates/server/src/positions.rs`. The TypeScript, Rust and Python runners are
`src/client.history.test.ts`, `crates/proof-sdk-rs/tests/reads.rs` and
`python/tests/test_history_rows.py`.

`deposit-cursor.json` pins the `cursor` parameter of
`GET /v2/bridge/pending-deposits`: the 64-byte Solana transaction signature,
then `top_index` and `inner_index` as big-endian `u16`, with `0xffff` for an
absent inner index. An inner index of `0xffff` is that sentinel, so a locator
that carries it encodes as an absent index. Rust, TypeScript, and Python check
every case against `cursor_hex`. Python also uses the absent-index case to
check that the cursor from the first page is sent unchanged in the second
request.
