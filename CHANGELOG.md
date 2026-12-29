# Changelog

All notable changes to `@proof-labs/trading-sdk` (and the `proof-trading-sdk` Python
package) are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project
adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- **TypeScript and Python:** `setRegisteredKey(key)` and
  `set_registered_key(scheme, seed)` make a registered key the client's
  signer. Every action it submits is a version 3
  envelope, and `accountAuth` / `account_auth` return `signer` (the key's
  address) in place of `public_key`. `RegisterKey` can be submitted with it.
- **All three SDKs:** FN-DSA-512 registered keys, scheme 0x03
  (`KeyScheme.FnDsa512`): 897-byte key, 666-byte signature. FIPS 206 is not
  final, so a later standard may need new keys. Signing takes fresh
  randomness; in WASM, from `crypto.getRandomValues`.
- **All three SDKs:** `BatchNotAllowed` (162): an ML-DSA-65 key signs one order,
  cancel or amend at a time.
- `ApproveAgent` and `RevokeAgent` name an agent by its 32-byte Ed25519 key or
  the 20-byte address of its registered key; revoke it as it was approved.
  **TypeScript:** `agentAddress(agentPubkey)` gives the account either names.
- **Breaking (TypeScript):** `AccountFeedAuth` is a union that carries
  `public_key` or `signer`. `pubkeyToOwner` throws unless given 32 bytes: use
  `agentAddress` for an `agentPubkey`.
- **Breaking (Rust):** `approve_agent` and `revoke_agent` take
  `impl Into<AgentKey>`, so an untyped array literal needs `u8`. `Scheme`,
  `RegisteredKey` and `RegisteredSignError` gain FN-DSA-512 variants.
- **TypeScript:** `queryEventsCreated(gatewayUrl, { signal?, fetch?, maxPages? })`
  reads every indexed `event_created` record: the question, `description` and
  `rules` an event was created with, and its block time. The event reads do not
  carry `description` or `rules`.
- **TypeScript:** `projectWithdrawalHistoryEffects` reports exact debits and
  refunds from saved withdrawal accounting events. Legacy requests and failures
  without a matching accounting event have no exact balance delta.
- **Rust core:** `market_snapshot::decode_snapshot_view` decodes a complete
  `GET /v2/markets-snapshot` body, bound to a chain, into proof-wire's
  `query_v2` view (`market_snapshot::MarketsSnapshotView`). A record that is
  not a map keyed by field name, or a name that is not a string (a status
  sent as the integer 0, for example), refuses the whole read.
- **Rust (`proof-sdk-rs`):** `Subscription::Market` streams a market's oracle
  price and funding: a `MarketSnapshot`, then `OraclePrice` (with open
  `OracleUnavailableReason`) and `MarketFunding` frames. Frames at or below
  the snapshot height are dropped.
- **Rust (`proof-sdk-rs`):** `WsClient` tracks each book's `seq`. It drops
  repeated deltas, emits `WsMessage::OrderbookGap` on a sequence gap, keeps
  the book invalid across refused resubscribes until a replacement snapshot
  arrives, and bounds recovery with a snapshot deadline.
- **Rust (`proof-sdk-rs`):** `InfoClient::markets_snapshot`,
  `InfoClient::oracle_permissions`, `InfoClient::committed_receipt`, and
  `InfoClient::deposit_address`. `oracle_permissions` and `committed_receipt`
  honor `ClientConfig::with_max_read_bytes`, and `committed_receipt` returns
  `Error::OrderResultUnreadable` for an executed transaction whose order
  event does not parse, matching `wait_for_receipt`.
- **Rust (`proof-trading-sdk`, `proof-sdk-rs`) & Python:** `account-v2`
  supports resting `orders` from `proof-wire` `3c65da98` (`exchange#1723`)
  while keeping pre-change account maps readable without conflating unreported
  orders with an empty book (`AccountSnapshot::orders()` / `orders_available`
  in Rust, `orders_available` in Python).

### Changed

- **All three SDKs:** pin proof-wire 18.1.0 (exchange 2.35.0, protocol 23.0).
  Its funded withdrawal actions are switched off on the exchange, so the SDK
  does not support them yet: Python leaves them out of `ActionType` and refuses
  to encode or decode them. TypeScript and Python refuse the admin action
  `SetFundedWithdrawalPolicy`; a TypeScript proposal page still returns such a
  proposal, with `action: null` and the reason in `actionError`.
- **Breaking (Python):** Bridge reads use the shared Rust decoder. Payout
  config returns `None` only for explicit MessagePack nil, not for a missing,
  empty, or non-string `data` value. Invalid Base64 and malformed MessagePack
  (including trailing bytes) raise `CodecError`. Duplicate map keys still
  raise `CodecError`. Error messages now include the bridge route and decoder
  detail. The decoder accepts byte arrays for fixed-width byte fields and
  parked cursors. It checks integer widths and recognized fields that Python
  previously ignored, including deposit token accounts.
- **Breaking (Rust, `proof-trading-sdk`):** `SignerError` is
  `#[non_exhaustive]` and gains `SignatureMismatch`, returned when a backend's
  bridge signature does not verify against its public key (previously a
  `Backend` string). An exhaustive `match` on `SignerError` needs a wildcard
  arm. Python's signing handle raises `ValueError` with "signer returned a
  signature that does not verify against its public key".
- **Breaking (Rust, `proof-trading-sdk`):** Import `Deposit` and `Withdraw`
  from `proof_trading_sdk::types` instead of `proof_trading_sdk::errors::prelude`.
  The incumbent wire still supports both types.
- **Breaking (Rust, `proof-sdk-rs`):** `WsMessage::OrderbookSnapshot` gains
  `height` and `seq`, `WsMessage::OrderbookUpdate` gains `height`, `seq`, and
  `last`, and `AccountSnapshot` gains `orders_available`. Patterns or struct
  literals naming every field need updating.
- **Breaking (Rust, `proof-sdk-rs`):** `PredictionSettled` and `ConditionMet`
  gain `fund_charged`, the part of the settlement loss the pool's insurance
  fund paid for the owner; 0 when the engine did not report it, as on blocks
  before proof-wire 14. A struct literal of either type needs the field.
- **Breaking (Python):** a transaction the engine refused is returned with its
  non-zero `code` instead of raising `EngineError`, as in TypeScript and Rust.
- **Breaking (Rust):** `UnfilledReason` is the SDK's own open enum,
  `Known(<wire reason>)` or `Other(String)`, so a reason newer than the SDK
  still reads. `PlacementOutcome` and `OrderPlacement` are no longer `Copy`.
- **Breaking (Rust):** `Error::OrderResultUnreadable` carries only the
  receipt; the event that did not parse is in `receipt.events`.

### Fixed

- **TypeScript:** `queryHistoryAccountEventsPage` preserves event IDs above
  `Number.MAX_SAFE_INTEGER` as exact `bigint` values.
- **Rust core:** signed submissions may be up to 12,276 bytes, the most the
  gateway's 16 KiB `/exchange` body takes after base64. The old 4,096-byte
  client limit refused full 100-entry order lists locally (`InvalidInput`)
  before they reached the gateway.
- Python order results reject malformed or out-of-range integer attributes,
  a non-string `unfilled` reason and non-string order lists as
  `OrderResultUnreadable`, preserving the executed transaction's hash for
  reconciliation.

## [18.0.0] — 2026-12-17

npm only: a MAJOR on proof-wire 18.0.0 (exchange 2.34.0, protocol 22.0). The
Rust and Python entries above stay under [Unreleased].

### Added

- **All three SDKs:** keys registered on chain and the version 3 envelope they
  sign, `[3, action_type, seq, address(20), payload, signature]`, for Ed25519
  (scheme 0x01) and ML-DSA-65 (scheme 0x02, FIPS 204). A key derives from a
  32-byte seed and owns `scheme || keccak256(scheme || key)[..19]`.
  `RegisterKey` (0x39) registers it, signed by that key; it signs other
  actions from the next block. ML-DSA-65 signs deterministically in the Rust
  core (`ml-dsa`), so WASM needs no random source. TypeScript:
  `signAndEncodeRegistered`, `registeredSigningMessage` and
  `encodeRegisteredTx` for an external signer, `generateRegisteredKey`,
  `registeredPublicKey`, `registeredAddress` and
  `ExchangeClient.submitRegisteredTx`. Python: `RegisterKey`,
  `registered_public_key`, `registered_address` and
  `sign_and_encode_registered`. Rust:
  `registered::RegisteredKey` and `registered::sign_and_encode`.
- **TypeScript:** the admin action `SetValidators` (inner tag 0x26), which
  replaces the validator set with the keys registered under its addresses,
  each at its own power (`ValidatorPower`: address, power).
- **TypeScript:** `ExchangeClient.queryValidators()` reads `GET /v2/validators`,
  the validator set the engine recorded (`Validator`: address, scheme, key,
  power), or `null` on a chain with no recorded set.
- **All three SDKs:** error codes 160 `KeyNotRegistered` and 161
  `ValidatorSetRefused`.
- **All three SDKs:** the version 2 financial read, `GET /v2/financial/state`
  (proof-wire `query_v2::FinancialState`, decoded in the Rust core), with each
  account's stored `fee_override_seq`: the highest seq a quorum
  `SetAccountFeeOverride` has accepted, so a proposal can name a higher one.
  TypeScript `queryFinancialStateV2(selection)` returns `FinancialStateView`
  with `feeOverrideSeq`; Python `financial_state_v2(markets, owners)`; Rust
  `query::decode_financial_state`. A nil seq means none was accepted; a node
  that predates the field omits it, and the SDKs say so (`feeOverrideSeq` is
  the `FeeOverrideSeqRead` union `{ reported: true, seq }` or
  `{ reported: false }` in TypeScript, no `fee_override_seq` key in Python,
  `false` as the second value in Rust). The version 1 read is unchanged.

### Changed

- **Breaking wire, all three SDKs:** follows proof-wire 18.0.0 (exchange
  2.34.0, protocol 22.0). Rust callers of the re-exported wire types:
  `codec::decode_tx_raw` returns `signer: TxSigner` instead of `pubkey` and
  `signature`, and `AccountFeeOverrideChange` takes an `OwnerAddress` and a
  `FeeOverrideSeq`.
- **All three SDKs:** the version 2 signers (`signAndEncode`,
  `ExchangeClient.signTx` / `submitTx`, Python `sign_and_encode`, Rust
  `sign_action`) refuse `RegisterKey`, which the engine refuses in a version 2
  envelope, and name the registered signer instead.
- **TypeScript (breaking type):** `decodeTx` returns `DecodedTx`, a union on
  `version`: version 2 carries `pubkey`, version 3 the signer's `address`.
  Narrow on `version` before reading `pubkey`. Python `decode_tx` returns
  `address` instead of `pubkey` for a version 3 envelope.
- **Breaking wire, all three SDKs:** follows the major wire release that
  retires the direct `Deposit` and `Withdraw` and every authority list but
  the oracle's: proof-wire 17.0.0 (exchange 2.32.0, protocol 20.0,
  [exchange#1681](https://github.com/Proof-labs/exchange/pull/1681)).
  - `UpdateAuthoritySet` names only the oracle list: `AuthorityDomain` is
    `"Oracle"` (TypeScript) and `{"domain": "Oracle"}` (Python). A proposal
    naming lists 2 to 6 (composite feeder, relayer, custody, market
    parameters, scheduled operations) no longer encodes, decodes or hashes.
    In TypeScript, a stored proposal that names one reads with
    `action: null` and `actionError` set, as any action the wire cannot
    read.
  - The authorities read (`queryAuthorities`, Python `authorities()`, Rust
    `governance_reads::decode_authorities`) returns only the oracle list.
    The engine's response keeps its six slots, the five retired ones empty
    from protocol 20; all six are still validated, and the retired ones are
    dropped. TypeScript and Python `AuthoritiesSnapshot` lose `relayer` and
    `custody`; Rust `decode_authorities` returns proof-wire's
    `query_v2::Authorities` instead of `query::AuthoritiesSnapshot`, which is
    no longer re-exported.
  - The event oracle source `RelayerAttested` no longer decodes as
    `QuorumAttested`; only `QuorumAttested` reads.
  - The `UpdateAuthoritySet` conformance vectors and proposal content-hash
    goldens name `Oracle` (hash re-pinned to exchange-wire's
    `admin_proposal_content_hash`).

### Removed

- **Breaking wire, all three SDKs:** the action bytes 0x05 `Deposit` and 0x06
  `Withdraw` no longer encode or decode: bridge operator votes credit
  deposits, and users withdraw with `WithdrawRequest`. TypeScript drops the
  `ActionType` entries, the `OperatorAction` arms and the `Deposit` and
  `Withdraw` types; Python drops the `Deposit` and `Withdraw` builders; Rust
  loses the proof-wire types. History reads still return the retired
  `deposited` and `withdrawn` events the indexer serves.
- **Breaking wire, all three SDKs:** the admin action `SetDepositLimit`
  (admin tag 0x1C) is retired with the direct `Deposit` it bounded: the
  TypeScript `SetDepositLimit` type and `AdminAction` arm are removed, and a
  proposal carrying it no longer encodes or decodes.
  `SetDepositReceiptLimit` bounds vote-credited deposits.
- **Breaking (TypeScript):** `RetiredAuthorityDomain` and
  `RetiredAuthoritySetUpdate` are removed, and `DecodedAdminAction` is
  `AdminAction | RetiredAdminAction`. **Breaking (Python):**
  `RETIRED_AUTHORITY_DOMAINS` is removed.
- Error codes 113 (`InsuranceAccountWithdrawal`), 123
  (`DepositLimitExceeded`), 157 (`AuthorityDomainRetired`) and 158
  (`DirectCustodyClosed`) are retired and decode as unknown; none is
  reassigned.

### Fixed

- **TypeScript:** `checkEventQuestion` and `deriveEventLabel` read a bare
  number after `or` / `and` as a date only inside a date phrase (`on Dec. 30
or 31`, `by 2026 or 2027`). A second number elsewhere, such as
  `above $100,000 or 25 on Dec. 31?`, is refused as `Or` instead of passing
  with the first condition's label (#583).

## [17.1.0] — 2026-12-10

npm only: a MINOR on proof-wire 16.0.0 (exchange 2.31.0, protocol 19.0).
`AmendOrders` (`0x38`) is a new action and the event label parser is new; no
existing message changes its bytes. `GatewayReadError.kind` gains
`"transport"`. The Rust and Python entries above stay under [Unreleased].

### Added

- **npm `next` channel:** once enabled, CI publishes browser-tested previews
  from `dev` to `@proof-labs/trading-sdk-next`. Consumers can alias an exact
  prerelease under the stable SDK import. Superseded runs can be skipped.
- **All SDKs:** `AmendOrders` (`0x38`) amends 1 to 100 resting orders under
  one signature. Rust adds `actions::amend_orders`,
  `ExchangeClient::amend_orders` / `ExchangeClient::wait_for_signed_receipt`
  (verifying the committed report against the submitted owner and order ids in
  request order), `Event::OrdersAmended`, and `Receipt::amendments` /
  `Submitted::amendments`; TypeScript and Python add `AmendEntry` and
  `AmendOrders`.
- **TypeScript:** `deriveEventLabel(event, { tickerOf, today })` derives an
  event's short label, `SUB|PRED|DATE` (`BTC|>81.45K|OCT21`), from its
  question, settlement time and oracle rule. It returns `{ ok: true, label }`,
  or `{ ok: false, label, refusal }` where `label` is the question's own words
  compressed and `refusal` says why there is no structured label (`Subject`,
  `Predicate`, `Negation`, `Or`, `RangeOrder`). `checkEventQuestion(event,
{ tickerOf })` checks a new event's question before it is proposed, also
  refusing a question that differs from the event's oracle rule
  (`RuleMismatch`, `RuleUnresolved`); the rule's ticker counts as a subject
  without a table entry, and a rule with no market yet checks only the
  comparison and number. `disambiguateEventLabels` appends
  ` #{id}` to labels shared within a list; `eventLabelRefusalMessage` words a
  refusal. TypeScript only, pure (no WASM); no wire change.

### Fixed

- **Bridge signing:** TypeScript bridge helpers accept an `ExternalSigner`
  and strictly verify the returned signature against its public key. Bare
  callbacks still get a length check only. Rust's `BridgeMessage::sign` and
  Python bridge signing handles also verify against the signer's key. The shared
  core function is `signer::verify_raw_signature`, exposed to TypeScript by
  the WASM export `verify_raw_signature`.
- **TypeScript:** shared legacy GET and `/info` reads use a five-second
  default fetch-and-body deadline and an 8 MiB JSON envelope limit. Configure
  `readOptions` on `ExchangeClient`, or pass options to `queryOrderbook` and
  `queryMarkets`. Check `GatewayHttpError.status` for HTTP failures and
  `GatewayReadError.kind` for transport, deadline, or malformed JSON failures;
  caller cancellation preserves the `AbortSignal` reason.
- `queryWithdrawal` sends the exact u64 withdrawal id, throws `RangeError`
  for an id outside the u64 range, and rejects a record whose id differs
  from the requested one as `GatewayReadError` kind `"binding"`.

## [17.0.0] — 2026-11-30

npm only: a MAJOR on proof-wire 15.0.0 (exchange 2.30.0, protocol 18.0).
The relayer key's single-key and single-signer actions leave the wire, the
admin `CreateMarket`, `CreateEvent` and `AttachConditional` payloads carry no
`signer`, and the event oracle source `RelayerAttested` is `QuorumAttested`.
Web Admin and the indexer need it before DevNet activates protocol 18.0: it
decodes event records the 18.0 migration rewrites under the new name, and
reads a proposal action it cannot decode as `action: null`. The Rust and
Python entries above stay under [Unreleased].

### Added

- **TypeScript:** `ExchangeClient.queryHoldingSteps(owners, filters)` reads
  an account's holdings at fixed steps from the bucketed position read
  (`GET /v1/history/positions/{owner}?interval=…&transitions=true`) in one
  request: several owners, optional `markets`, `fromMs`/`toMs`, `stepMs`,
  `limit` and `cursor`. Each `HoldingStep` carries owner, market, side (or
  `null`), size, entry price, block height and time, and `kind` — `"step"`
  for a market's last snapshot in a step, `"close"` at the exact snapshot of
  a held→flat change, `"open"` at the first sampled snapshot after a
  flat→held change. `HoldingStep` is a union on `kind`
  (`HoldingStepStep`, `HoldingStepOpen`, `HoldingStepClose`): a `close` has
  `side: null` and `size: "0"`, an `open` always has a side. With `markets`,
  a read over the server's 20,000 owner × market × step probe budget is
  refused before fetching. `holdingStepOwners`, `holdingStepSearchParams` and
  `decodeHoldingStepPage` are exported. Needs Proof-labs/indexer#475 (after
  #474) deployed.
- **Version 2 account, all three SDKs:** reads `GET /v2/account/{owner}`
  through the gateway (needs api-gateway 16.1.0) and decodes proof-wire's
  map-encoded `query_v2::Account`. Each position carries `valuation_price`, the
  exact micro-USDC valuation reference, and `book_restricted`, a boolean for
  conditionals only; both read as null when an older node omits them. A
  position's `stale` names why it is valued at its last accepted price (null
  when live); `unpriced` lists positions with no price, left out of the
  totals, and `totals_complete` is false while any exist. A
  positional v1 account is refused. Returns `{ height, account }` with the same
  response's height; missing or malformed heights fail. Existing account methods
  are unchanged.
  - **TypeScript:** `queryAccountV2(ownerHex?)` returning `AccountSnapshot | null`;
    height must be a safe nonnegative integer.
  - **Python:** `ExchangeClient.account_v2(owner=None)`.
  - **Rust (`proof-sdk-rs`):** `InfoClient::account_v2` returning `AccountSnapshot`;
    the core exports
    `query::decode_account_view`, `AccountView` and `PositionSummary`.
- **Engine error codes, all three SDKs:** 158 `DirectCustodyClosed` (a direct
  `Deposit` or `Withdraw` on a chain with an operator receipt registry) and 159
  `EventSettlesByQuorum` (a `ResolveEvent` for an event no `MarketOracle` rule
  decides).

### Changed

- **Breaking wire, all three SDKs:** follows the major wire release that
  retires the relayer key: proof-wire 15.0.0 (exchange 2.30.0, protocol
  18.0, [exchange#1632](https://github.com/Proof-labs/exchange/pull/1632)).
  - The admin actions `CreateMarket`, `CreateEvent` and `AttachConditional`
    name no `signer`: the quorum is the authorization. The content hash of
    every proposal carrying one changes (re-pinned to the engine's goldens),
    and a 17.0 action that still carries the signer no longer decodes.
  - TypeScript: a proposal whose action the core cannot read (stored under
    the 17.0 layout, or a variant this wire does not have) reads with
    `action: null`, as the engine reports one, instead of throwing the whole
    proposals page; its tag, canonical bytes and content hash are kept, and the new
    `actionError` names the decode failure. This
    lets the SDK deploy before the 18.0 activation. `decodeAdminAction` still
    throws, and a readable action that fails validation still throws.
  - The event oracle source `RelayerAttested` is `QuorumAttested`, in the
    TypeScript `EventOracleSource` (`kind: "QuorumAttested"`) and the version 2
    markets snapshot (`resolutionSource.type: "QuorumAttested"`, wire
    `quorum_attested`). Records stored under the earlier name decode as the
    new one.
  - Error code 13 is `UnauthorizedSigner` ("the signer is not on the key list
    this action requires"), renamed from `UnauthorizedRelayer`.
  - The market-parameters authority list (`MarketParams`, list 5) is retired:
    an `UpdateAuthoritySet` naming it decodes but is not submittable, like
    `CexComposite` and `ScheduledOps`. The authorities read drops its always
    empty slot: `marketParams` (TypeScript) and `market_params` (Python) leave
    `AuthoritiesSnapshot`.
  - TypeScript `MarketSettingsChange` is its own interface (it was
    `UpdateMarketFees` without `signer`); the fields are unchanged.

- Docs: orders, cancels and position triggers need a nonce within 2 minutes
  before and 1 minute after block time, from the engine release with
  Proof-labs/exchange#1649. Other actions keep 2 days before and 1 day after.

### Removed

- **Breaking wire, all three SDKs:** the retired single-key and single-signer
  action bytes 0x07 `CreateMarket`, 0x09 `ConfirmDeposit`, 0x0A
  `ConfirmWithdrawal`, 0x0B `FailWithdrawal`, 0x10 `UpdateMarketFees`, 0x13
  `SetAccountFeeOverride` and 0x15 `FailDeposit` no longer encode or decode.
  Market creation, market settings and account fee overrides go through
  `ProposeAdminAction` with the admin actions of the same names; bridge
  operator votes replace the custody actions. TypeScript drops the
  `ActionType` entries, the `OperatorAction` arms and the `ConfirmDeposit`,
  `ConfirmWithdrawal`, `FailWithdrawal` and `UpdateMarketFees` types; Python
  drops the `ConfirmDeposit`, `ConfirmWithdrawal`, `FailWithdrawal`,
  `CreateMarket` and `UpdateMarketFees` builders.
- Error codes 70 (`AdminActionRequiresProposal`) and 76
  (`WithdrawalTerminalGated`) are retired and decode as unknown; neither is
  reassigned.

### Fixed

- **TypeScript and Python:** proposing or approving a
  `SetOperatorReceiptRegistry` refuses, before signing, a roster of fewer
  than two operator keys or a threshold outside `2..=operatorKeys.length`
  (`operator_keys` in Python). The engine refuses both at propose with code
  61 `InvalidAdminAction` (DEC-254, exchange 2.23.0), so the SDK no longer
  signs a proposal it can only lose. Python now also refuses a key that is
  not 32 bytes or is named twice, as TypeScript did. Proposal reads, decoded
  signing messages and the proposal content hash still accept a threshold of
  1, so a proposal stored before the floor still reads (#539).

## [16.0.0] — 2026-11-26

npm only: a MAJOR on proof-wire 14.0.0 (exchange 2.29.0, protocol 17.0).
Bridge operators sign votes under the vote model, the receipt and payout-lease
surfaces are gone, and a liquidation configuration carries the insurance
fund's limits, which the SDK must decode once an engine on protocol 17.0
stores them. The Rust and Python entries above stay under [Unreleased].

### Added

- **All SDKs, bridge operators (needs proof-wire 14):** sign the five
  bridge-operator messages with the operator's registry key. The core builds
  every preimage from the wire contract, so Rust, TypeScript and Python sign
  the engine's bytes; the shared `conformance/vote-preimages.ndjson` pins them,
  including an absent locator, a top-level-only locator and the largest ids.
  - `VoteWithdrawalPaid` (0x30), `RecordWithdrawalPayout` (0x31),
    `VoteDeposit` (0x32), `VotePauseBridge` (0x33) and
    `VoteWithdrawalPayoutDead` (0x34).
  - TypeScript: `signVoteWithdrawalPaid`, `signRecordWithdrawalPayout`,
    `signVoteWithdrawalPayoutDead`, `signVoteDeposit`, `signVotePauseBridge`
    and `bridgeMessagePreimage`. The signer may be asynchronous, so an
    `ExternalSigner.signRaw` works unchanged, and must return 64 bytes.
  - Rust: `bridge_votes::sign_*` and `BridgeMessage::preimage`, typed with
    proof-wire's bridge newtypes.
  - Python: `VoteWithdrawalPaid.sign`, `RecordWithdrawalPayout.sign`,
    `VoteWithdrawalPayoutDead.sign`, `VoteDeposit.sign`,
    `VotePauseBridge.sign` and `bridge_message_preimage`. A key handle signs
    in Rust with `SigningHandle.sign_bridge_message`; an `ExternalSigner`
    signs the core-built preimage; its signature must be 64 bytes and verify
    against its `public_key`. Byte fields must be `bytes`.
  - Every binding refuses, before signing: a field of the wrong width, a
    byte field given as text or a number, a field the message does not
    have, and an inner index of 65535 (the wire's absent-index sentinel).
- **All SDKs:** the pending-withdrawals read lists each row's
  `clearedPayouts` (`cleared_payouts` in Python): the payouts, by vault and
  Squads transaction index, that a Dead threshold cleared and a Paid vote may
  still name; a view without the field reads as none cleared. The pending
  withdrawal and deposit votes carry the `signedAtMs` their signature
  covers, and a parked deposit's cause can be `BalanceOverflow` (the owner's
  balance cannot hold it). The engine refuses a payout record past the most
  cleared payouts one withdrawal may hold as 148
  (`ClearedPayoutLimitReached`), and reports a Dead vote refused because
  another operator voted the payout Paid as a `bridge_vote_conflict` with
  reason `payout_voted_paid`.
- **All SDKs:** the bridge reads `/v2/bridge/status`, `/v2/bridge/payout-config`,
  `/v2/bridge/registry[/{epoch}]`, `/v2/bridge/pending-withdrawals`,
  `/v2/bridge/pending-deposits`, `/v2/bridge/agreed-deposits` and
  `/v2/bridge/parked-deposits` (TypeScript `queryBridge*` / `queryPending*` /
  `queryAgreedDeposits` / `queryParkedDeposits`, Python `bridge_*` /
  `pending_*` / `agreed_deposits` / `parked_deposits`). A `nextCursor` is
  already in the route's cursor form; pass it back verbatim. A status,
  verdict or park cause this SDK does not name reads as `Unknown` in both
  languages. These routes are served by the node; until api-gateway routes
  them, read them direct-node (`useGateway: false`).
- **All SDKs:** the admin quorum's bridge controls `PauseBridge` (inner tag
  0x20), `SetBridgePayoutConfig` (0x21: the Squads vault every payout record
  must name, and its rent wallet) and `SetDepositReceiptLimit` (0x22: the caps
  on vote-credited deposits), and `SetWithdrawalPolicy` (37: the flat
  withdrawal fee and the minimum net withdrawal). TypeScript and Python
  refuse what the engine refuses: a payout config with a zero address or
  whose rent wallet is the vault, a receipt-limit window under one second or
  a per-deposit maximum above the window cap, and a minimum withdrawal below
  the fee, and a proposal of an admin action this SDK does not
  know now fails to decode instead of reaching the caller.
- **Errors:** 143 to 151, 153 and 154 are named (`UserImAboveNotional`,
  `BridgePaused`, `WithdrawalPayoutCleared`, `BridgeVoteInvalid`,
  `BridgeUnauthorizedOperator`, `BridgePayoutReportInvalid`,
  `WithdrawalQuarantined`, `WithdrawalPayoutSlotOccupied`,
  `DepositReceiptLimitExceeded`, `OwnerPendingWithdrawalsFull`,
  `PayoutRecordedForAnotherWithdrawal`).
- **All SDKs:** the admin quorum's `SetAccountFeeOverride` (inner tag 36),
  which sets one account's taker and maker fee, the fee tier a market maker
  trades at. A `ProposeAdminAction` carries `AccountFeeOverrideChange`
  (`account`, `takerFeeBps`, `makerFeeBps`, `seq`): the engine's outer
  `SetAccountFeeOverride` without its `signer`, because the quorum is the
  authorization. The engine refuses a fee above 10,000 basis points that is
  not the revert sentinel `0xFFFF_FFFF` (code 42), and a `seq` at or below
  the account's stored one (code 43), at proposal and again at execution.
  Needs the proof-wire release that carries tag 36.
  - TypeScript (MINOR): `AdminAction` gains the `SetAccountFeeOverride`
    variant, with the `AccountFeeOverrideChange` type, and a tag-36 proposal
    reads back under that kind in `decodeAdminAction`,
    `decodeProposalDisplayInfo` and `decodeProposalPage`. The fee-range check
    (code 42) runs before encoding and again when a stored action is decoded;
    only the engine checks `seq`, which needs the stored sequence. An
    exhaustive `switch` on `action.kind` (one that assigns the remainder to
    `never`) or a `Record<AdminAction["kind"], …>` table needs a new entry.
  - Rust: `governance` re-exports `AccountFeeOverrideChange`. proof-wire's
    `AdminAction` is not `#[non_exhaustive]`, so an exhaustive `match` on it
    needs a new arm.
  - Python: `ProposeAdminAction(action={"SetAccountFeeOverride": {...}})`.
  - Tested against the engine's frozen `propose_set_account_fee_override.hex`
    in all three languages.
- **Per-proposal thresholds:** from the engine release that carries
  exchange #1593, each proposal takes its threshold from its action's
  severity when it is made (stop 1, low impact 2, high impact 3, with low
  and high never below the registry's count, and never more than the
  registry has members), so proposals in one registry
  can need different counts. Use `ProposalDisplayInfo.threshold`, the
  proposal's own count. The counts are engine constants: there is no
  action or read for a table. Error 157 (`AuthorityDomainRetired`) is named
  too, and Rust now names 156 (`PostOnlyNotResting`), which TypeScript
  already did.
- **`SettleEvent` docs:** from the engine release that carries exchange
  #1573, the quorum also settles an event without an oracle rule
  (`RelayerAttested`, or no source) from its settlement time; a price event
  still waits for its resolution window to close. No code change: the SDK
  never restricted `SettleEvent` to price events.

### Changed

- **Breaking, all SDKs (needs proof-wire 14):** `RecordWithdrawalPayout` is
  signed by the recording operator's registry key instead of an envelope
  signer named as the lease holder: `holder` is gone, and the record carries
  `deploymentId`, `chainId` and `signature`. Build it with
  `signRecordWithdrawalPayout` / `RecordWithdrawalPayout.sign`.
- **Breaking, all SDKs:** `SetOperatorReceiptRegistry` carries only
  `operatorKeys`, one per operator; TypeScript refuses a key named twice.
- **Rust and the conformance runners:** proof-wire is pinned by full commit
  hash to `0f6231a`, the v14.0.0 tag commit on Proof-labs/wire (exchange
  release 2.29.0, protocol 17.0).
- **Breaking, all SDKs (needs proof-wire 14):** a liquidation configuration
  carries `fundLimits` (`fund_limits` in Rust and Python): the most gross
  notional a pool's insurance fund holds after a takeover, `grossBps` over all
  its markets and `marketBps` on one, in basis points of the fund's equity.
  `marketBps` must be above zero and at most `grossBps`.
  - `SetLiquidationConfig` always encodes seven fields: a configuration
    without `fundLimits` encodes the initial 10,000 and 5,000, so its bytes
    and its proposal content hash change. The engine before proof-wire 14
    refuses the longer array.
  - The `GET /v1/liquidation-config` read and a proposal's decoded
    `SetLiquidationConfig` accept the seven-field record a proof-wire 14
    engine stores (all three SDKs refused it before), and a record written
    before the field reads with the initial limits.
  - TypeScript: `LiquidationConfig.fundLimits` is optional on input and always
    set on a decoded read; `validateLiquidationConfig` refuses limits outside
    the bound. `LiquidationConfigSet` events carry `fundLimits` when the
    engine reports `fund_gross_limit_bps` and `fund_market_limit_bps`.
  - Python: `LiquidationConfig.fund_limits` is a `FundLimits`, a new
    required dataclass field.
- **TypeScript:** `ConditionalVoidSettledEvent` gains `fundCharged`, decoded
  the same way (`0n` when absent).
- **Breaking, all SDKs, bridge operators:** every bridge-operator message
  signs its time. The five messages end in one signed tail, `deploymentId`,
  `chainId`, `registryEpoch` and `signedAtMs` (`signed_at_ms`, 8 bytes
  big-endian), and every payload carries `signedAtMs` between
  `registryEpoch` and `signature`. The pause vote's body is now empty: its
  time moved into the tail, so `VotePauseBridge` lists `signedAtMs` after
  `registryEpoch`.
  - TypeScript: `BridgeBinding.signedAtMs` is required: pass the latest
    committed block's time, since the wall clock runs ahead of block time and
    the engine refuses a message signed after its block;
    `signVotePauseBridge(signer, binding)` drops its separate time argument.
    `bridgeMessagePreimage` takes a `SignedBridgeBinding`.
  - Rust: `BridgeBinding` carries `signed_at_ms`;
    `sign_vote_pause_bridge(signer, binding)` drops its separate argument and
    `BridgeMessage::PauseBridge` holds only the binding.
  - Python: each `.sign` and each `*_message` builder takes `signed_at_ms`
    as a required last argument (the latest committed block's time), and `vote_pause_bridge_message` and
    `VotePauseBridge.sign` take the binding first.
  - The engine refuses a message signed after the executing block, 24 hours
    or more before it, or at or before the bridge's last unpause (codes 146
    and 148, carrying proof-wire's `SignedTimeRefusal`), and a stored vote
    stops counting 24 hours after its signing time or once an unpause
    postdates it.
- **Breaking, TypeScript and Python:** the authorities read no longer exposes the retired
  composite-feeder and scheduled-operations lists. `AuthoritiesSnapshot` carries
  `relayer`, `oracle`, `custody` and `marketParams` (`market_params` in Python);
  the engine's six-slot response is still checked in full and the two retired
  slots are dropped. `AuthorityDomain` no longer offers `CexComposite` or
  `ScheduledOps`; an `UpdateAuthoritySet` naming either decodes as
  `RetiredAuthoritySetUpdate` and `isSubmittableAdminAction` rejects it; Python's
  `is_submittable_admin_action` and the proposal builders refuse it too. The
  wire format is unchanged, and the Rust crates keep proof-wire's six-field
  `AuthoritiesSnapshot` until proof-wire changes.

### Removed

- **Breaking (TypeScript):** `decodeResolutionBalanceSnapshotEvent` and
  `ResolutionBalanceSnapshotEvent`. proof-wire 14 removed the
  `resolution_balance_snapshot` event, which only engine releases 2.25.0 to
  2.28.0 emitted (DevNet only), and its conformance vector is gone.
- **Breaking, all SDKs:** the receipt and payout-lease surfaces, retired by the
  vote model. Operators sign votes and payout records instead (see Added).
  - Actions: `AuthorizeWithdrawal` (0x24), `ConfirmWithdrawalReceipt` (0x22),
    `FailWithdrawalReceipt` (0x23) and `ClaimWithdrawalPayout` (0x2E), with
    `OperatorReceiptProof` and `BridgeWithdrawalReceipt`.
  - TypeScript: `authorizeWithdrawal`, `confirmWithdrawalReceipt`,
    `failWithdrawalReceipt`, `encodeBridgeReceipt`, `signOperatorReceipt`,
    `BRIDGE_RECEIPT_LEN`, `TERMINAL_PAID`, `TERMINAL_CANCELLED` and
    `QUORUM_OPERATOR_M_OF_N`. Python: the same actions and their builders.
  - Errors 91 (`WithdrawalPayoutLeaseActive`), 128
    (`WithdrawalPayoutLeaseNotHeld`) and 129
    (`WithdrawalPayoutRecordLimitReached`): the wire no longer assigns them.
    73 and 74 stay named while the wire maps them.

## [15.0.0] — 2026-11-24

npm only: a MAJOR on proof-wire 13.0.0 (exchange 2.28.0). Every order and
cancel is a batch of 1 to 100, and a refused order is its outcome rather than
a failed transaction. The Rust and Python entries above stay under
[Unreleased].

### Added

- Orders and cancels in batches (exchange#1513, #1514): place or cancel 1 to
  100 orders for one account under one signature (`placeOrders` /
  `cancelOrders` / `cancelClientOrders`, Python and Rust `place_orders` /
  `cancel_orders` / `cancel_client_orders`). An order is a limit or a market
  order; a market order takes an optional worst price.
- Every order call returns each order's outcome in the order sent: resting,
  executed (with requested and filled quantity and why the rest did not
  fill) or rejected with its error code; a cancel is cancelled or refused.
  Without an executed verdict (pending, or refused as a whole) the outcomes
  are `null` (TypeScript) or `None` (Python, Rust).
- An executed transaction whose order event does not decode is reported as
  executed and unreadable (TypeScript `outcome: "unreadable"`, Python and
  Rust `OrderResultUnreadable`): reconcile by hash, never resubmit.
- **TypeScript:** `ExchangeClient.queryOrderSummaries(address?, filters)` reads
  `GET /v1/history/order-summaries/{owner}`: the owner's fills grouped into one
  row per order (`OrderSummary`: order id, market, side, filled quantity,
  average price, notional, fees, first/last fill time, fill count), filtered by
  a market list (`markets`, at most 200), `fromMs`/`toMs` and an opaque cursor.
  `orderSummarySearchParams` and `decodeOrderSummaryPage` are exported.
- Error code 156 `PostOnlyNotResting`: a post-only order that would not rest.

### Changed

- **Breaking:** every order call is a batch; a single order is a batch of
  one. A rejected order or refused cancel no longer fails the transaction: it
  is its outcome. Single-order calls return the batch result (`{ tx, orders }`
  / `PlaceOrdersResult`; Rust `Submitted::placements`): read `orders[0]`.
  Code that detects a refused order with `tx.code !== 0` / `code != 0` now
  misses it: check each order's outcome. A non-zero transaction code remains
  for a batch refused as a whole (for example an agent without authority for
  the owner), which applies nothing.
- **Breaking:** close position reads the position and sends a reduce-only
  market order against it, returning the close's outcome (code 12 when
  unaffordable, 35 when the position went flat first) or nothing-to-close on
  a flat account. The raw `ClosePosition` action is gone.
- Basket legs and account-stream order updates read from `orders_placed` /
  `orders_cancelled`; the retired single-order events still decode from
  history. Needs the wire of exchange#1514.
- **Breaking (TypeScript):** `orderPlacements`, `orderCancellations`,
  `placementsOf` and `cancellationsOf` take only the transaction. They read a
  transaction you submitted; for another, match the event's `owner`.
- Pins proof-wire 13.0.0 (exchange 2.28.0).

## [14.1.0] — 2026-11-20

npm only: a MINOR on proof-wire 12.2.0, as 14.0.0: the admin quorum's
`UpdateMarketFees`, `MarketView.settingsSequence`, code 155 and the positions
history `interval`. `MarketView` gains the required `settingsSequence`, which
breaks code that builds a `MarketView` by hand; it ships in 14.1.0 by decision
rather than in a MAJOR. The Rust core entry above stays under [Unreleased].

### Added

- **Positions history `interval`, all three SDKs:** a bucket width for
  `GET /v1/history/positions` (indexer `/v1/positions?interval=`, the values
  `/v1/portfolio` takes: a positive count and `s`, `m`, `h` or `d`, up to
  365 days, e.g. `15m`). With it the indexer serves, per market, the last snapshot in each
  epoch-aligned bucket of `[from, to)`; row shape and ordering are unchanged.
  The interval read defaults to the last 24 hours and permits at most
  5,000 whole bucket widths. Keep the interval and filters with each cursor;
  use explicit bounds for a stable window across pages.
  Omitted, the query string is unchanged. Needs an indexer with
  Proof-labs/indexer#449; an older one refuses the parameter.
  - **TypeScript:** `interval?: string` on `queryHistoryPositionsPage` and
    `queryHistoryPositions`; a malformed value throws before fetching.
  - **Rust (`proof-sdk-rs`):** `InfoClient::position_history_by_interval` with
    `HistoryInterval` (`count` of `IntervalUnit`; `FIFTEEN_MINUTES`,
    `ONE_HOUR`, `ONE_DAY`). Zero or widths above 365 days are
    `Error::InvalidInput`.
  - **Python:** keywords `interval`, `from_ms`, `to_ms` and `market` on
    `ExchangeClient.history_positions`; invalid inputs raise `ValueError`
    before fetching.
- **All SDKs:** the admin quorum's `UpdateMarketFees` (inner tag 35), which
  changes a live market's settings. A `ProposeAdminAction` carries
  `QuorumUpdateMarketFees`: `predecessor`, the market's settings sequence
  (`MarketSettingsSequence`) when proposed, and `change`, a
  `MarketSettingsChange` (the `UpdateMarketFees` fields without `signer`).
  The engine refuses the proposal with code 155 unless `predecessor` is the
  market's current sequence, and fails it with 155 at execution if another
  settings change landed in between.
  - TypeScript (MINOR): `AdminAction` gains the `UpdateMarketFees` variant,
    with the `QuorumUpdateMarketFees` and `MarketSettingsChange` types, and a
    tag-35 proposal reads back under that kind in `decodeAdminAction`,
    `decodeProposalDisplayInfo` and `decodeProposalPage`. An exhaustive
    `switch` on `action.kind` (one that assigns the remainder to `never`) or
    a `Record<AdminAction["kind"], …>` table needs a new entry.
  - Rust: the crate re-exports proof-wire's `market_settings`, and
    `governance` re-exports `QuorumUpdateMarketFees`, `MarketSettingsChange`
    and `MarketSettingsSequence`.
  - Python: `ProposeAdminAction` takes it in the wire form,
    `{"UpdateMarketFees": {"predecessor": 0, "change": {"market": 1, …}}}`.
  - Every SDK builds the engine's frozen proposal
    (`crates/spec/golden-vectors/propose_update_market_fees.hex`, DevNet BTC's
    open-interest cap to 35,000 at sequence 0) byte for byte and decodes it
    back.
- **TypeScript:** `MarketView.settingsSequence`, the version 2 `Market`
  view's `settings_sequence`: the settings changes recorded for the market,
  and the `predecessor` a quorum `UpdateMarketFees` names. It reads 0 for a
  market with none, and from a node that does not serve the field. In Rust it
  is `settings_sequence` on proof-wire's `query_v2::Market`. `MarketView`
  gains it as a required field, which breaks code that builds a `MarketView`
  by hand (a mock or fixture): it must add the field.
- Error code 155 `MarketSettingsChanged` (proof-wire 12.2.0): a quorum
  `UpdateMarketFees` names a settings sequence its market is not at. Named in
  Rust, TypeScript and Python.

## [14.0.0] — 2026-11-20

npm only: a MAJOR for exchange 2.27.0 (proof-wire 12.2.0). Code 35 is renamed
`ReduceOnlyRefused` and codes 136-142 are named. The Rust core entry above
stays under [Unreleased].

### Added

- Error codes 136-142 (proof-wire 12.2.0), named in
  Rust, TypeScript and Python: 136 `PositionEpochMismatch`, 137 `TriggerBracketNotFound`, 138
  `TriggerAlreadyCrossed`, 139 `PositionNotFound`, 140
  `AccountPositionCapReached`, 141 `SubAccountCapReached` and 142
  `WorkCapReached`, each with the engine's meaning text.

### Changed

- **Breaking (TypeScript npm MAJOR, Python MAJOR, Rust core MAJOR,
  `proof-sdk-rs` MAJOR):** error code 35 is renamed from
  `ReduceOnlyWouldIncrease` to `ReduceOnlyRefused` (`ErrorKind::ReduceOnlyRefused`,
  also re-exported by `proof-sdk-rs`, `ExecErrorCode.ReduceOnlyRefused`, and
  the name `get_error_name(35)` returns).
  The engine now refuses a reduce-only order with code 35 both when it would
  increase exposure (`ExecError::ReduceOnlyWouldIncrease`) and when the account
  holds no position on the market (`ExecError::ReduceOnlyNoPosition`); the log
  names which. The trigger outcome reason `ReduceOnlyWouldIncrease` keeps its
  name.
- The Rust core pins proof-wire 12.2.0 (tag `v12.2.0`), the wire of exchange
  2.27.0, which adds codes 136-142 and `ReduceOnlyNoPosition`. No bytes
  change.
  `PositionUpdated.realizedPnl` now also carries the gross PnL of a partial
  close and of an insurance-fund takeover netting; its closed funding debt
  stays in `FundingSettled`. Do not add it to PnL derived from
  `TradeExecuted`.

## [13.2.0] — 2026-11-20

npm only: a MINOR with one TypeScript addition on the same wire as 13.1.0
(proof-wire 12.0.0) and no change to existing behaviour. The Rust core entry
above stays under [Unreleased].

### Added

- **TypeScript:** `client.queryDepositAddress(account, opts?)` reads an
  account's USDC deposit address on Solana
  (`GET /v1/deposit-address/{account}`, served by the gateway from the deposit
  address service), always from the gateway. `account` is 40 hex digits, with
  or without `0x`, in either case; anything else throws `GatewayReadError`
  (kind `"configuration"`) before any request. The read takes
  `{ signal, timeoutMs }` and a 1 MiB body cap. The gateway answers once the
  address exists, creating it first when needed; the default deadline is
  `DEPOSIT_ADDRESS_TIMEOUT_MS` rather than the usual 5 seconds. It resolves a
  `DepositAddressReady` (`status: "ready"`) with `address`, `tokenAccount`
  and `createdAt` (Unix seconds or `null`). `address` is the deposit
  authority, the address a wallet sends USDC to, not the token account. The
  gateway passes the service's status and body through without checking
  them, so the SDK decides success itself: only an HTTP 200 with
  `status: "ready"` and both addresses present resolves; any other 2xx throws
  `GatewayReadError` (kind `"malformed"`) naming the field. A refusal throws
  `GatewayHttpError` with an unread copy of the response, and `errorCode`
  when the body's code is a `DepositAddressErrorCode` (`InvalidAccount`,
  `SubAccount`, `RateLimited`, `Paused` while deposits are paused,
  `Unavailable`; `isDepositAddressErrorCode`). As on the submission path, the
  retry time is the body's own `retryAfterMs`; the SDK does not read the
  `Retry-After` header. `conformance/deposit-address.json` pins the
  service's ready, sub-account, rate-limited, paused and unavailable answers.

## [13.1.0] — 2026-11-19

npm only: a MINOR with three TypeScript additions on the same wire as 13.0.0
(proof-wire 12.0.0) and no change to existing behaviour. The Rust core entry
above stays under [Unreleased].

### Added

- **TypeScript:** `queryEventVoided(gatewayUrl, eventId, { signal?, fetch?, maxPages? })`
  reads the indexed `event_voided` record (the Yes price a Void settled at)
  from `GET /v1/history/admin-events`, following `next_cursor`; `null` when the
  event is not voided or not yet indexed. A malformed page, a repeated cursor
  or more than `maxPages` pages (default 100) fails with `GatewayReadError`.
- **TypeScript:** `decodeFinalizedReadWitness` is exported from the package
  root, so a caller can decode the `witness` object of a raw gateway answer
  (for example, in its own `ExchangeHttpTransport`) with the SDK's decoder
  instead of parsing it itself. It was already used by every witnessed read;
  its behaviour is unchanged.
- **TypeScript:** `client.reads().marketsSnapshotView()` reads the node's
  version 2 markets snapshot (`GET /v2/markets-snapshot`), bound to the pinned
  chain like `queryMarketsSnapshot()`: every market with its status, every
  event and each market's open interest, from one read at one height
  (`MarketsSnapshotView`, `MarketView`, `EventView`). A market's `status` is
  the engine's `MarketStatus`, or `"Unknown"` (`MarketStatusReading`) for a
  status this SDK does not name; never read `"Unknown"` as trading. The read
  carries no witness and needs a gateway that serves `/v2/markets-snapshot`.
  `queryMarkets()`, `queryMarketListing()` and `queryMarketsSnapshot()` are
  unchanged.

## [13.0.0] (Python 5.0.0; Rust core 5.0.0) — 2026-11-17

Compatible with exchange 2.25.0 / proof-wire 12.0.0. npm 13.0.0 is a
MAJOR over published 12.1.0: governance action bytes and proposal hashes change,
and old fee-update payloads are rejected. Rebuild affected proposals and obtain
new signatures. Python 5.0.0 includes the breaking refusal and read contracts.
Rust core 5.0.0 is git-only, not a crates.io publication; its source API and
re-exported wire enums break compatibility with core 4.x. The Python binding
crate is also 5.0.0; unchanged helper and WASM package versions are retained.

- Fund directory and position checks are shared in Rust before WASM adaptation;
  invalid caller pool IDs report configuration errors, future display variants
  remain explicitly unknown, and fund reads use the query transport budget.

### Changed

- **Rust (`proof-sdk-rs`), changed results for existing calls:** an account
  read while a held market has no mark is `Error::MissingMark` instead of a
  bare `Error::Http { status: 503 }`, and a core `GatewayError` of kind
  `MissingMark` converts to `Error::MissingMark` instead of `Error::Gateway`.
  Callers that matched the old variants stop matching; both still compile
  (`Error` is `#[non_exhaustive]`).
- **TypeScript:** `CandleHistoryParams` drops `cursor`. The candles and BBO
  routes page by time window and never read it; the indexer now refuses it.
- **Python:** `_native.pyi` adds `reject_floats` and `classify_error_name`,
  and nine decode stubs name their first parameter `bytes`, as the native
  module does.
- **Rust `proof-sdk-rs`, changed before its 1.0.0 release:**
  `TxStatus::Rejected` is now `Rejected { error, log: Option<String> }`
  (`None` when the engine gave no log). `TxStatus` is not
  `#[non_exhaustive]`; `proof-sdk-rs` is first released as 1.0.0 in this
  release, so this is part of 1.0.0. `EventResolved`, `PredictionSettled`,
  `ConditionMet`, `ConditionNotMet` and `PositionTriggersInvalidated` are
  typed, so code matching them as `Event::Other` stops matching
  (compile-compatible: `Event` is `#[non_exhaustive]`). A WebSocket handshake
  answered with any HTTP error is `Error::Http`, not `Error::WsConnect`, on
  the first `connect` too; a 401 on reconnect ends the feed, other statuses
  keep retrying.
- **Breaking (Rust core `proof-trading-sdk`, MAJOR):** `GatewayError` gains a
  public `log` field, so struct literals stop compiling. The crate is already
  MAJOR for proof-wire 12.
- **Rust minimum version 1.88** for `proof-trading-sdk` and `proof-sdk-rs`,
  now declared as `rust-version` (`<[T]>::as_chunks`).
- **Breaking (Python MAJOR):** `load_key_from_fd` no longer closes the
  caller's fd; close it yourself, or it leaks. A negative fd raises
  `ValueError`.
- **Breaking (TypeScript, npm MAJOR):** `signAndEncode`, `encodeSignedTx` and
  `signEnvelopeFromPayload` throw `RangeError` for a `seq` outside u64 or an
  action type outside a byte, instead of signing a wrapped value.
- **Code 50 is `SlippageExceeded`** in TypeScript, Python and Rust. Only a log
  naming an open-interest refusal (receipts from before the renumbering) still
  reads as `OpenInterestLimitExceeded`. An `order_rejected` event carries no
  log, so a code 50 there is always slippage.
- **Wire compatibility boundary:** pin canonical wire `2a707bc` (engine
  `23ee1f0`). Conditional attachment proposal bytes/hashes now include impact
  notional; fee updates require the funding dead-band and interest-rate tail.
  Older fee-update payloads are rejected, matching the engine. Rebuild and
  reapprove affected governance proposals against the matching engine; do not
  reuse old signatures.
- **proof-wire 12.0.0 (exchange 2.25.0, protocol 13.0).** The pin moves from
  canonical wire `2a707bc` to the `v12.0.0` release commit `27ac6ac`, still
  pinned by commit, never by tag. Over `2a707bc` the release adds the
  `Resolution` liquidation mode, the `ResolutionBalanceSnapshot` engine event
  and error code 135; no action bytes change, and `conformance/codec.ndjson`
  regenerates unchanged. The Rust crate re-exports proof-wire 12 types, whose
  `Event`, `LiquidationMode` and `ExecError` gain variants an older decoder
  rejects: the next `proof-trading-sdk` crate release is MAJOR. The npm
  package and the Python distribution only add names, so this change alone
  is MINOR for them.
- **Breaking (Python MAJOR):** typed `ProposeAdminAction` and
  `ApproveAdminAction` reject retired admin actions at construction and before
  encoding. `is_submittable_admin_action()` checks the kind without enforcing
  engine admission policy. Raw encoding/signing and historical decoding remain.
- Historical `SetTriggerMarketConfig` decoding and legacy policy fields in
  position-trigger reads validate wire fields without enforcing the retired
  enabled-policy nonzero bounds.

- Engine note, no SDK change: engine admission caps TP/SL per-limb slippage at
  1000 basis points (`ENGINE_TRIGGER_SLIPPAGE_CEILING_BPS`); SDK wire validation
  still accepts 1 to 9999. Empty or disabled legacy policy rows do not gate
  placement. Existing TP/SL placement, cancellation and history APIs remain.

- **Python `open_orders`** preserves all 14 resting-order fields through the
  shared Rust decoder (released for TypeScript in 12.0.0).

- Python stream reconnect attempts and backoff reset after a matching subscription
  acknowledgment or data delivery. Handshakes and refusals alone do not reset them.

- **Breaking (Python MAJOR):** account, orderbook and public trade streams share
  connection and cleanup handling. At startup, HTTP 401/403 raise
  `AuthenticationError` and any other non-transient response raises
  `TransportError`; network errors, timeouts, a connection dropped during the
  handshake, and HTTP 408/429/5xx from the gateway or a proxy retry. Exhausting
  `AccountEventStream`'s `reconnect_attempts` budget raises `TransportError`;
  orderbook and trade streams retry until closed. After a failure or iterator
  closure, reuse raises `RuntimeError`, even after a later `close()`; `close()`
  on an open stream leaves iteration empty. Streams accept
  base URLs or `/ws` endpoints, reject concurrent iterators, close sockets before
  reconnect waits and cancel waits on `close()`. Backoff caps must be finite and
  positive. Account auth retries and history recovery remain channel-specific.
  Reconnect logs omit exception text. These contracts are breaking in Python 5.0.0.

- **Breaking (Rust core `proof-trading-sdk`, MAJOR):** `gateway::CommittedReceipt` gains `log` and
  `events` (`TxEvent`), read from the `POST /exchange` and `GET /v1/tx/{hash}` responses that already
  carried them; `SubmissionOutcome::CheckTxRejected` gains `log`. `errors::ErrorKind` is
  `#[non_exhaustive]` and gains `ErrorKind::from_code` (`None` for the version-dependent code 50).
  New `sign_action` signs any `Action` through a custody `Signer`.

- Python account-stream reconnect backoff now defaults to a 10-second cap
  (previously 30 seconds), matching TypeScript. Orderbook streams remain at 30 seconds.
- Python signed account authentication rejects an unconfigured chain ID before
  signing. Configure the gateway's chain ID explicitly.
- Python account streams match TypeScript's bounded first-subscription auth
  retries: signing failures and 401/429/503 frames yield errors and retry up to
  five times. Exhaustion and 403 frames leave the socket open without further
  retries; confirmed subscriptions keep delivering live frames. HTTP upgrade
  401/403 refusals raise `AuthenticationError` before the first successful
  connection; on reconnect they use the configured retry budget and backoff
  without discarding history recovery state.
- A Python client with a signer now signs every account subscription, even with
  an API key configured. Subscribing to another owner's feed, or to any feed
  with an unconfigured chain ID, now fails with error frames instead of relying
  on the API key. Use a client with only the API key for those feeds.

### Added

- **TypeScript (MINOR):** expose `SetDepositLimit` in the public types and
  decode tag-28 governance proposals. Existing wire bytes are unchanged.
  `AdminAction` gains the `SetDepositLimit` variant: an exhaustive `switch`
  on `action.kind` (one that assigns the remainder to `never`) or a
  `Record<AdminAction["kind"], …>` table needs a new entry.
- **Rust (`proof-sdk-rs`):** typed reads for funding and mark, position
  triggers, sub-accounts, withdrawal status, authorized agents and the
  `/v1/history/*` routes (fills, orders, positions, funding payments, account
  events, resolutions, triggers, candles, BBO), each strictly decoded with
  cursor paging; and helpers for buying and selling No, position triggers,
  agents, sub-accounts, withdrawal requests and atomic baskets (#464).
  History rows are checked against the owner and every filter the query set
  (market, event, event type, and the block-time window where the indexer
  applies it); a row that does not decode is `Error::HistoryRow`, which keeps
  the page's cursor. `buy_no` / `sell_no` take the market's `MarketConfig`
  and refuse anything but a prediction-binary book before signing. Ids are
  typed: `TriggerGroupId`, `TriggerLimbId`, `IndexerEventId`, `SubAccountId`
  (non-zero) and proof-wire's `WithdrawalId`.
- **Rust `proof-sdk-rs`:** typed resolution events `EventResolved`,
  `PredictionSettled`, `ConditionMet` (with `ConversionFallbackReason`),
  `ConditionNotMet` and `PositionTriggersInvalidated` (with an optional
  `TriggerInvalidation`), on receipts and the account stream.
- Error code 135 `OffCurveWithdrawalDestination` (proof-wire 12.0.0): the
  withdrawal destination is not an on-curve Solana wallet owner, and no funds
  were debited. Named in Rust, TypeScript and Python.
- The `resolution` liquidation mode in `LIQUIDATION_MODES`: the funds take
  an account's prediction binaries when no positive equity is left after a
  resolution's fund paid (proof-wire 12.0.0).
- `decodeResolutionBalanceSnapshotEvent()` decodes the engine's
  `resolution_balance_snapshot` event: one account's exact cash at the ends
  of the blocks immediately before and after an event's resolution, with the
  settlement balances that isolate the resolution (proof-wire 12.0.0).
- Fund reads retain balances and positions when future wire variants are unknown, explicitly reporting unknown sides or valuations; known priced values still require exact validation.
- `reads().finalized.insuranceFunds()` lists every registered or stored-ledger pool, including marketless funds, with cash, debt and net cash at one witnessed state. `insuranceFund(poolId)` adds bounded positions and engine-settlement notionals, explicitly reporting incomplete lists, unpriced references and unsupported prediction binaries. These display values are not equity, historical profit or execution quotes.
- `reads().insuranceFundHistory({ poolId, stream, limit, cursor })` reads one bounded page of indexed insurance balances or activity through the gateway. Amounts and chain coordinates remain exact integers; coverage explicitly describes retained observations, never complete history, equity or a finalized-state witness.
- `reads().finalized.authorizedAgents(owner)` reads up to 100 current stored trading-agent grants with an atomic finalized-state witness and an explicit completeness flag. Grants have no stored expiry or per-action scope; this read does not authorize signing.
- Python `ENGINE_TRIGGER_SLIPPAGE_CEILING_BPS` (`1_000`) mirrors the engine's
  per-limb TP/SL slippage ceiling as an advisory clamp; encoding does not
  enforce it.
- Python typed `market_stats()` preserves exact indexed rolling metrics and
  unavailable values, accepts non-string sequences such as `range`, and uses the
  shared calendar parser to reject impossible dates and hour 24.
  `oracle_health()` exposes optional operational feeder facts
  across disabled, F16 relay and market-freshness responses without inferring
  trading authorization. Absent or null optional scalars decode to `None`;
  F16 readiness fields still require booleans.

- **Rust `proof-sdk-rs` 1.0.0**, a new async (tokio) trading client over the gateway (#425), with a WebSocket feed (`ws` feature, on by default). The WASM build is unchanged.

- Python chain-pinned transaction evidence and bounded block-result ranges/windows
  check exact transaction bytes, Merkle roots and H+1 app-hash continuity.
  Results remain trusted gateway observations, without validator verification.

- Python `finalized_orderbook()` and explicitly chain-pinned
  `finalized_markets_snapshot()` return typed facts plus height-bound witnesses,
  through bounded HTTP. Snapshot decoding uses canonical Rust; orderbooks use
  Rust validation over `OrderbookSnapshot` and shared TS/Python vectors.
  Existing snapshot APIs remain unchanged; witness consistency is not
  validator or payload verification.

- Python `finalized_account_state(owner, timeout=5)` returns typed raw balance,
  positions and a height-bound witness through the canonical Rust wire decoder.
  Exact integer ranges, owner bindings, minimum field counts and bounded responses
  match the TS finalized account-state contract. Existing `account()` is unchanged;
  valuation, authorization, payload proofs and validator verification are excluded.

- Python: add typed finalized valued-account, agent-authorization, recent-nonce and open-order reads with bounded witness transport and canonical Rust payload decoding. Existing account/order APIs are unchanged. Python and TypeScript finalized order reads accept market ID zero, matching positions and the wire u32 domain; invalid market values remain errors.
- Python chain-pinned `block_header`, typed header/witness decoders and
  `verify_witness` compare a finalized-read witness with an H+1 app hash.
  Byte, chunk and JSON-depth limits apply; synchronous HTTP cannot guarantee a
  total elapsed-time deadline for slow headers or custom transports. Exact
  heights/timestamps are preserved; validator signatures and payload proofs
  are not verified. Whole-block responses over 1 MiB remain unsupported.

- `validateSetMarginOffsetPolicy` checks policy bounds before encoding and
  through `decodeAdminAction`.
  `decodeMarginOffsetEvent` reads the engine's `margin_offset_policy_set`
  and `margin_offset_pair_configured` attributes against wire-generated vectors.
  Rust re-exports the margin-offset types. Conformance vectors and content-hash
  constants pin policy encoding across TypeScript, Rust and Python.
- Python typed `authorities()` and `liquidation_config()` reads, backed by
  canonical Rust wire types with strict record/address/range checks. Failed
  reads raise rather than synthesize empty authorities or default configuration.

- Python `history_candles` reads durable OHLCV history with typed pages, exact
  decimal strings, and backward time-window pagination.

- Python `ExternalSigner` and `ExchangeClient.set_external_signer` accept
  synchronous Ed25519 callbacks for transactions and account-stream auth.
  Rust prepares canonical messages and verifies returned signatures; replacing
  the signing connection invalidates an in-flight callback result. TP/SL helpers
  bind owner selection to that connection. Account streams use the current
  signer on each authentication attempt, including a signer connected later.

- Python account-event streams authenticate with the client's secret key or
  opaque `SigningHandle`, alongside an API key when configured, renewing the signed
  challenge on every retry and reconnect. `account_auth(owner, after_id=0)`
  supports direct owner keys and JSON-safe nonnegative cursors.

- Python `PublicTradeStream` and `ExchangeClient.trade_stream` expose the public
  `trades` WebSocket channel with exact gateway frames, subscription errors,
  cancellation and automatic resubscription. No snapshot or missed-fill recovery.
  Matching subscription refusals are yielded once, then raise `TransportError`
  and close the socket on the next iteration.
  Both base URLs and endpoints already ending in `/ws` are accepted.
  Requires `websockets>=15` (previously >=14); callers pinning version 14 must
  upgrade. Protocol Ping/Pong uses explicit 15-second/10-second timings. Version
  15 also changes the account and orderbook streams and the `client.py` socket:
  they now honour proxy environment variables such as `HTTPS_PROXY` and inherit
  the library's 20-second keepalive.

### Removed

- **Breaking (TypeScript npm MAJOR, Python MAJOR, Rust core MAJOR):** the
  `AmbiguousCode50` classification. `decodeExecError` / `get_error_name` and
  Rust `DecodedExecErrorKind` return `SlippageExceeded` for a code 50 without
  an open-interest log; callers that matched the name `AmbiguousCode50` stop
  matching.
- **Breaking (Python 5.0.0):** remove `trigger_market_configs()` and the
  `SetTriggerMarketConfig` builder. Low-level payload encoding, signing and
  historical decoding remain wire-compatible; the engine owns proposal and
  execution refusal for the retired action. Remove legacy-policy prechecks
  before placing TP/SL; no replacement lookup is needed.
- **Breaking (Python 5.0.0):** remove the legacy trigger-policy registry
  decoders: `proof_trading_sdk.trigger_config`
  (`decode_trigger_market_config_infos`, `TriggerMarketConfigInfo`,
  `TriggerMarketConfigState`, `PendingTriggerMarketConfig`,
  `TriggerMarketConfig`).

### Fixed

- **TypeScript:** a pending `SetDepositLimit` (tag 28) proposal now lists in
  `decodeProposalPage` and `decodeProposalDisplayInfo` instead of failing the
  whole page with "actionTag 28 does not match SetDepositLimit tag
  undefined". The WASM decoder already knew the action; only the tag table
  lacked it.
- **Rust (`proof-sdk-rs`) WebSocket:** a book update with `orderCount`
  missing or over u32 is `Malformed` instead of a level with 0 orders, and a
  subscribe with no ack, refusal or data within the subscribe timeout
  reconnects and re-sends it instead of leaving the feed silently empty. The
  timeout counts from the later of the send and the last answer to any
  request, so a long re-subscribe queue the gateway is still answering does
  not loop; set it with `WsConfig::with_subscribe_timeout` (default: the pong
  timeout).
- **Python:** `decode_tx` refuses bytes after the envelope. It now runs the
  strict MessagePack preflight first, so it also refuses floats, extension
  types and duplicate map keys, and a malformed transaction reports
  `malformed MessagePack` instead of the decoder's own message.
- The connect-and-trade example no longer prints its generated private key.
- **Preserve structured gateway refusals (Python).** Python raises
  `PreAdmissionRefusal` with `error_code`, `message` and `status_code` for
  admission refusals, instead of treating legacy HTTP 200 refusals as
  unresolved or flattening HTTP 400, 411 and 413 refusals into transport text.
  An internal `EncodingError` refusal is also preserved at HTTP 500. Valid
  envelopes at HTTP 401, 403, 429 and other 5xx responses keep their existing
  Python exceptions. Python callers must catch `PreAdmissionRefusal` for valid
  admission refusals (MAJOR for Python). The TypeScript half shipped in 12.0.0.

- Python `RateLimited.bucket` now uses `"default"`, matching the cached
  `rate_limit_state` key, when the gateway omits `X-RateLimit-Bucket` (#395).

- Python submits signed transactions to the gateway in its JSON/base64 envelope.
- Python raises `SubmissionPending` with the original transaction hash on ambiguous submission transport failures and HTTP 5xx responses, where it used to raise `TransportError` or `GatewayError`. Proven refusals are handled separately from ambiguous failures.
- Python raises `TransportError` for malformed or wrong-shaped read responses (a 200 with `null` or `[]` on an object-valued read such as `markets` or `ticker` no longer reads as empty), and raises `SubmissionPending` with the transaction hash when a submission response carries no verdict; only an explicit non-zero `"<code>: <message>"` stays a terminal `EngineError`.
- Python account-event history supports explicit ordering and cursor pagination. The client validates owner addresses and page limits (1–5000) before sending a request. Passing the unsupported `after_id` filter now raises `ValueError`.
- Python reads per-account funding payments and position history with cursor pagination. Passing the unsupported `after_height` filter now raises `ValueError`.
- Python reads deposit and withdrawal history from owner-scoped account events.

## [12.1.0] — 2026-11-12

TypeScript release on the same wire as 12.0.0 (proof-wire 11.0.0): the
market and events listings decoded per row and bounded at 1 MiB, the oracle
operator payload types exported, and the retired trigger-policy APIs
removed (#409). Removing
those APIs, and the change to `queryMarketListing()`, break code that relies
on them; they ship in 12.1.0 by decision rather than in a MAJOR. Rust and
Python versions are unchanged.

### Added

- **TypeScript `MarketListing.refusedRows`** and the Rust core's
  `reads::decode_market_listing` (WASM `decode_market_listing`): the market
  listing decoded row by row. Each row the decoder refuses (a market kind or
  mark-source mode the pinned wire does not know, a value out of range) is
  reported with its listing index, its market id, its field count and the
  decode error, when the row names a non-zero market id no other row names. A
  row that cannot be tied to a market of its own (not an array, no valid id,
  an id another row names) refuses the whole listing, so a market is never
  lost without being named. In Rust the refusal is a typed `ListingError`
  (`ListingFault`: the preflight's `MsgpackError`, not a list, a non-array
  row, no id, an id named twice) (#447).

- **TypeScript `queryEventListing()`** (`EventListing`, `RefusedEventRow`)
  and the Rust core's `reads::decode_event_listing` (WASM
  `decode_event_listing`): the events listing (`GET /v1/events`) decoded row by
  row. Each row the decoder refuses (an oracle source kind or event status the
  pinned wire does not know, a value out of range) is reported with its
  listing index, its event id, its field count and the decode error, instead
  of refusing every event, when the row names a non-zero event id no other row
  names. A row that cannot be tied to an event of its own refuses the whole
  listing.
  A missing envelope, a payload that is not a list, or one that fails the
  strict MessagePack preflight is still refused. `queryEvents()` is unchanged
  (#451).

- Export the `SubmitOracleObservation` and `ConfigureOraclePolicy` payload
  types from the TypeScript package root for typed operator integrations
  (MINOR for npm; types only). The
  [operator harness migration guide](docs/operator-harness-migration.md) maps
  the retired `OracleUpdate`, `OracleUpdateComposite`, `RunFundingTick` and
  `/testing` surfaces onto the current contract.

- TypeScript `isSubmittableAdminAction()` and the `RetiredAdminAction` type
  narrow a bare `DecodedAdminAction` (for example `AdminProposalContext.action`)
  to a submittable `AdminAction` without a cast. `ENGINE_TRIGGER_SLIPPAGE_CEILING_BPS`
  (`1_000`) mirrors the engine's per-limb TP/SL slippage ceiling as an advisory
  clamp; encoding does not enforce it (#388).

### Changed

- **TypeScript and Rust listing reads refuse a payload over 1 MiB**
  (`reads::MAX_LISTING_BYTES`, the open-orders bound): `queryMarkets()`,
  `queryMarketListing()`, `queryEvents()` and `queryEventListing()`, and the
  Rust `decode_market_listing` / `decode_event_listing`
  (`ListingFault::TooLarge`). Real listings are a few kilobytes (#455).

- **Breaking (TypeScript): `queryMarketListing()` no longer refuses the whole
  listing for one row it cannot decode** (#447). It returns the rows that
  decode in `markets` and the others, each named by its market, in
  `refusedRows`; `rowFieldCounts` has one entry per decoded market.
  `MarketListing` gains the required `refusedRows`, so a hand-built
  `MarketListing` (a mock or fixture) must add it. A caller that relied on the throw to stop on an unknown
  market must now check `refusedRows`. A missing envelope or a payload that is
  not a list still throws, as does a payload that fails the strict
  MessagePack preflight anywhere, appended fields included (floats,
  extensions, duplicate keys, nesting deeper than 32, trailing bytes).
  `queryMarkets()` is unchanged.

- **Breaking (TypeScript):** `decodeTx().action`, `decodeSigningMessage().action`,
  `AdminProposalContext.action` and `ProposalDisplayInfo.action` are now
  `DecodedAction` / `DecodedAdminAction`, because historical proposals may hold
  the retired `SetTriggerMarketConfig`. Code that assigns a decoded action to
  `Action` or `AdminAction`, even code that never touches triggers, stops
  compiling. Narrow with `isSubmittableAction()` or `isSubmittableAdminAction()`
  first.

- Engine note, no SDK change: engine admission caps TP/SL per-limb slippage at
  1000 basis points (`ENGINE_TRIGGER_SLIPPAGE_CEILING_BPS`); SDK wire validation
  still accepts 1 to 9999. Empty or disabled legacy policy rows do not gate
  placement. Existing TP/SL placement, cancellation and history APIs remain.

### Removed

- **Breaking (TypeScript):** remove `queryTriggerMarketConfigs()`, the
  `SetTriggerMarketConfig` builder/type and `validateSetTriggerMarketConfig`.
  Low-level payload encoding, signing and historical decoding remain
  wire-compatible; the engine owns proposal/execution refusal for the retired
  action. Proposal hashes remain available. Remove legacy-policy prechecks
  before placing TP/SL; no replacement lookup is needed (#388).

- **Breaking (TypeScript):** remove the legacy trigger-policy registry
  decoders and their row types, which lost their only caller with
  `queryTriggerMarketConfigs()`: `decodeTriggerMarketConfigInfos`,
  `TriggerMarketConfigInfo`, `TriggerMarketConfigState` and
  `PendingTriggerMarketConfig` (#388).

### Fixed

- TypeScript `queryEvents()` and `queryEvent()` word a missing or empty
  encoded-data envelope as every other read does (`API error: /v1/events
response is missing encoded data`), so `queryEvents()` and
  `queryEventListing()` refuse it with the same message (#455).

## [12.0.0] — 2026-11-12

TypeScript MAJOR release, on the same wire as 11.0.0 (proof-wire 11.0.0,
exchange 2.24.0): `queryOpenOrders` returns all 14 resting-order fields
(breaking for code that builds an `OpenOrder` by hand), the new
`queryOrderStatus` and `queryMarketListing` reads, the margin-offset policy,
reclassified transaction-evidence error kinds and structured gateway refusals.
Rust and Python versions are unchanged.

### Added

- **TypeScript `queryMarketListing()`**: the market listing (`GET /v1/markets`) with each row's field count and the pinned `MarketConfig` width (`MarketListing`), decoded as `queryMarkets` decodes it. The decode ignores fields appended after the pinned width and fills missing trailing fields with their defaults; the counts let a caller refuse a layout the pinned wire does not have (the market maker's listing guard). WASM `market_config_fields()` reports the pinned width. Additive (MINOR).
- **TypeScript `queryOrderStatus(orderId)`**: one order by id (`POST /info` `orderStatus`; the node route `GET /v1/order/{id}` with `useGateway: false`), decoded by the Rust core's new `decode_order_status` with the same fields as `queryOpenOrders`, or `null` when the engine no longer holds the order. An answer naming another order is refused. The request names no owner, so the owner is returned, not checked. Refuses an id above `Number.MAX_SAFE_INTEGER`, floats and payloads over 4 KiB. Additive (MINOR).
- `validateSetMarginOffsetPolicy` checks policy bounds before encoding and
  through `decodeAdminAction`.
  `decodeMarginOffsetEvent` reads the engine's `margin_offset_policy_set`
  and `margin_offset_pair_configured` attributes against wire-generated vectors.
  Rust re-exports the margin-offset types. Conformance vectors and content-hash
  constants pin policy encoding across TypeScript, Rust and Python.

### Changed

- **Breaking (TypeScript MAJOR):** `queryOpenOrders` preserves all 14
  resting-order fields through the shared Rust decoder, including client order
  IDs and exact integer metadata. The eight added `OpenOrder` fields are required
  in manually constructed objects; see the
  [migration guide](README.md#open-order-migration). Invalid responses now throw
  instead of appearing empty, and `queryOpenOrders("")` throws. Valid empty
  lists still return `[]`; legacy six-field records use wire defaults. Decoded
  payloads over 1 MiB are rejected.

- **TypeScript `readTransactionEvidence` and block-results reads reclassify
  `GatewayReadError.kind` (MINOR for npm).** Callers that branch on `kind`
  should review these fields:
  - `malformed` → `configuration` (caller input): `signed bytes` (empty or
    not bytes), `requested hash`, `from height`, `through height`,
    `fixed window`.
  - `binding` → `configuration`: `requested hash/bytes mismatch`.
  - `malformed` → `binding` (cross-response mismatch):
    `parent hash continuity`, `block time continuity`,
    `transaction result count`, `post-state/header binding`,
    `returned transaction binding`, `block transaction binding`.
  - `malformed` → `limit`: `signed bytes` above the bounded response's base64
    capacity (about 767 KiB, previously 1 MiB), now refused before any HTTP
    request; these reads could never succeed.

  Field names are unchanged; every other field keeps its kind.

- TypeScript `RawOpenOrder.market` widens from `MarketId` to `MarketId | 0`;
  code that assumes a branded `MarketId` must handle market zero.

- Document `SetUserMarketLeverage` admission limits, its governed insurance-fund
  path and initial-margin-only semantics. SDK APIs and wire support are unchanged.

### Fixed

- Transaction evidence rejects signed bytes exceeding the bounded response's
  base64 capacity before HTTP.

- **Preserve structured gateway refusals.** Valid `status: "refused"`
  responses retain their machine-readable reason: TypeScript adds
  `TxResult.errorCode` and the open `GatewayRefusalCode` type. Malformed or
  contradictory refusals remain unresolved against the hash of the submitted
  bytes. A refusal describes this attempt only; it cannot resolve an earlier
  ambiguous attempt. Retry decisions depend on the refusal reason, not HTTP
  status alone.

## [11.0.0] — 2026-11-09

TypeScript MAJOR release for exchange 2.24.0 (proof-wire 11.0.0, engine 12.0):
the `VoidEvent`, `SettleEvent` and `SetMarketStatus` admin actions,
`RecordWithdrawalPayout`, error codes 128-134, and the retired `HaltTrading` /
`SetReduceOnly` arms. Rust and Python versions are unchanged.

### Added

- **`VoidEvent` admin action** (inner tag 29, DEC-232): a multisig proposal
  that voids an event and settles every binary and conditional on it in cash
  at `yesPrice` (micro-USDC per share, `0..=1_000_000`). The TypeScript
  encoder refuses a price outside that range; the Rust and Python surfaces
  leave the check to the engine. `decodeVoidSettlementEvent` decodes the
  `event_voided` and `conditional_void_settled` events, and
  `HistoryResolution.kind` gains `conditional_void_settled`, which
  `queryHistoryResolutions` already returns for a Void. proof-wire moves to
  mirror commit `eecafea4`, which adds only `VoidEvent` to 10.0.0. Additive (MINOR).
- `AbciEventInput`, the input type of `decodeVoidSettlementEvent`.
  `LiquidationEventInput` stays as an alias of it.
- **`SettleEvent` admin action** (inner tag 30, DEC-244): a multisig proposal
  that settles a price event whose resolution window closed unresolved, on
  the `Yes` or `No` the quorum names. The TypeScript encoder refuses `Void`,
  as the engine does. A pending `SettleEvent` proposal now lists in
  `decodeProposalPage` instead of failing the whole page. proof-wire moves to
  mirror commit `bbc3ff2d`, which adds `SettleEvent`. Additive (MINOR).
- **proof-wire 11.0.0 (exchange 2.24.0).** The `SetMarketStatus` admin action
  (inner tag 31) with `MarketStatus` (`Trading`, `ReduceOnly`, `Halted`,
  `Delisted`); the `RecordWithdrawalPayout` operator action (`0x31`), which a
  payout-lease holder sends to record its Solana transfer signature before
  broadcasting it; error codes 128-134 (`WithdrawalPayoutLeaseNotHeld`,
  `WithdrawalPayoutRecordLimitReached`, `MarketReduceOnly`, `MarketDelisted`,
  `MarketStatusTransitionRefused`, `MarketBacksLiveEvent`, `MarketHalted`);
  and the `MarketHalted` trigger outcome reason.

### Removed

- **The `HaltTrading` and `SetReduceOnly` emergency arms**, which the engine
  never admitted and proof-wire 11.0.0 drops. `PauseMarket` is the one
  emergency action: it halts one market, and `SetMarketStatus` lifts it.
  Breaking for code that names the retired arms (MAJOR).

## [10.1.0] — 2026-11-05

TypeScript MINOR release: two optional client options for callers that sign,
store and later send exact transaction bytes, and decoded reads for the trade
tape, funding payments and account events. Rust and Python versions are
unchanged.

### Added

- **Exact-byte callers: a nonce floor on `signTx` and the action on byte-level
  sends** ([Proof-labs/proof-market-maker#666](https://github.com/Proof-labs/proof-market-maker/issues/666)).
  `signTx(action, { minimumNonceExclusive })` signs with a nonce strictly
  above a caller-held floor, such as bytes a process stored durably before a
  restart, and refuses a floor more than 60 seconds ahead of the clock.
  `submitSignedTx`, `submitSignedTxCommit` and `waitForDelivery` take an
  optional `action`, used only to label the transport requests, so a
  pre-signed cancellation and its confirmation polls keep their `urgent`
  priority. Both are optional; existing calls are unchanged.

- **Decoded reads for the trade tape, funding payments and account events**
  ([Proof-labs/proof-market-maker#685](https://github.com/Proof-labs/proof-market-maker/issues/685)).
  `queryRecentTrades(market, { limit })` reads the node's in-memory tape
  (`GET /v1/trades/{market}`, newest first, at most 500);
  `queryHistoryFundingPayments(owner?, { market, fromMs, toMs, limit, cursor })`
  reads one page of indexed `funding_settled` payments; and
  `queryHistoryAccountEventsPage(owner, { order, eventType, fromMs, toMs, limit, cursor })`
  reads one page of indexed account events. Each validates every row and
  keeps prices, quantities, fees and payments as `bigint`; owner reads use the
  `urgent` account lane. All three are bounded reads with a `timeoutMs`
  deadline (default 5 seconds); an account-events page may be up to 16 MiB,
  enough for the indexer's 5000-row maximum. Both paged reads return
  `nextCursor: ""` on the last page, like `queryHistoryFills`. An account
  event's `txHash` is the uppercase transaction hash, or the indexer's
  synthetic key kept verbatim (`height-{h}-kind-block-event-{i}` for a
  block-level event such as a funding settlement or liquidation). A caller
  mistake in the options (limit out of range, an empty or reversed window, a
  bad `order`) throws `GatewayReadError` with kind `"configuration"`; a bad
  response throws it with kind `"malformed"`, `"binding"`, `"limit"` or
  `"deadline"`.

## [10.0.0] — 2026-11-05

TypeScript MAJOR release for proof-wire 10.0.0 (exchange 2.23.0 / protocol 11.0):
F16 certified oracle prices, sub-accounts always on, and `CreateMarket` tick and
lot size. Rust and Python versions are unchanged.

### Breaking changes

- **`CreateMarket` carries `tickSize` and `lotSize` (exchange#1327).** Both
  are required `bigint`s in TypeScript (`tick_size`, `lot_size` in Python and
  Rust), appended after `maxOpenInterest`, and the engine refuses creation when
  either is 0. The action is now a 14-element array, in a direct
  `CreateMarket` and inside `ProposeAdminAction`, `ApproveAdminAction` and
  `Batch` items, so the admin-proposal content hashes change. A 12-element
  payload from stored history still decodes, with both fields 0, but an older
  SDK fails to decode a 14-element one (MAJOR). Pending `CreateMarket`
  proposals must be drained or re-proposed before the engine upgrade.
  In Python, `tick_size` and `lot_size` come before the defaulted
  `max_open_interest`, so a positional `CreateMarket(...)` call that passed
  `max_open_interest` by position must now name it.

- **Sub-accounts are always on: `EnableSubAccounts` is removed (MAJOR).**
  The engine dropped the sub-account switch
  ([Proof-labs/exchange#1358](https://github.com/Proof-labs/exchange/pull/1358)),
  so `CreateSubAccount` and `SubAccountTransfer` need no governance
  enablement. The `{ kind: "EnableSubAccounts" }` admin action leaves the
  `AdminAction` union and `ACTION_TAG_BY_KIND`, its inner tag 21 is retired
  and never reassigned, and the Rust, Python and conformance mirrors drop it.
  Error code 90 (`SubAccountsInactive`) no longer decodes in TypeScript,
  Rust or Python and is never reassigned. The Rust crate pins proof-wire
  10.0.0.

- **proof-wire for exchange F16 activation** ([Proof-labs/exchange#1328](https://github.com/Proof-labs/exchange/pull/1328),
  [Proof-labs/exchange#1345](https://github.com/Proof-labs/exchange/pull/1345)).
  The Rust crate pins proof-wire 10.0.0. Every perp is priced by its certified
  oracle verdict, so the single-signer price actions leave the wire:
  `OracleUpdate` (0x03), `RunFundingTick` (0x12) and `OracleUpdateComposite`
  (0x14) no longer encode or decode in TypeScript, Rust or Python. Their TS
  types and Python builders are removed, and so is the
  `@proof-labs/trading-sdk/testing` subpath, whose only action was
  `RunFundingTick`. The bytes are never reassigned (MAJOR).

- **The four unpriced error codes are renamed after the wire's one
  `ExecError::Unpriced { market, reason }`.** Each reason keeps its own code
  and meaning: 37 `StaleOracle` is `UnpricedStale`, 77
  `OracleVerdictUnavailable` is `UnpricedNoVerdict`, 82 `OracleGuardUnset` is
  `UnpricedGuardUnset` and 97 `MarkUnavailable` is `UnpricedNoMark`, in the
  TS `ExecErrorCode` and decoder, the Rust `ErrorKind` and the Python
  `get_error_name`. Code that matches on the old names must match on the new
  ones; code that matches on the numbers is unaffected (MAJOR).

- **Error codes 30, 36 and 41 are retired.** Only `OracleUpdate` and
  `RunFundingTick` raised `OracleTimestampNotMonotonic` (30),
  `TestActionRejected` (36) and `OracleStaleNotElapsed` (41), so they leave
  the TS `ExecErrorCode` and decoder, the Rust `ErrorKind` and the Python
  `get_error_name`, and decode as unknown. The numbers are never reassigned.
  Code 33 `OracleNotApplicable` no longer names `OracleUpdate` (MAJOR).

- **The oracle-permissions read is seven slots.** The engine drops
  `activation_height` and `oracle_active` and the `Legacy` state, and the
  permission is always present. `OraclePermissions` loses `activationHeight`
  / `oracleActive` (Rust `activation_height` / `oracle_active`),
  `oraclePermission` is no longer nullable, and `state` is `Unavailable` or
  `Committed`. Only the fourteen-field verdict can arrive in that layout, so
  the twelve-field format 2 is refused: `CommittedOracleVerdict.format` and
  the Rust `VerdictFormat` are removed and `diagnostics` is no longer
  nullable. Reads from engines before F16 activation no longer decode
  (MAJOR).

- **The `AnchorUnavailable` verdict reason is removed.** It was the
  pre-rename name of `ReferenceUnavailable`, sent only by engines before
  F16, whose reads no longer decode. It leaves the TS `OracleVerdictReason`
  and the Rust `VerdictReason` (MAJOR).

### Added

- **Error codes 123-125.** `DepositLimitExceeded` (123), `EventPoolMismatch`
  (124: `AttachConditional` names an underlying in another insurance pool than
  the event) and `ConditionalLotOffUnderlyingGrid` (125: a lot-size change
  would leave a conditional's lot off its underlying perpetual's lot grid).

- `reads().evidence.blockResultsRange({ fromHeight, throughHeight })` reads an exact inclusive height range with the existing window decoder, caller-reducible byte, transaction, event and attribute budgets, and H+1 header binding. The span is capped by `maxHeights` (default 32; raise it up to 128 for wider ranges). Equal or sub-millisecond timestamps do not omit or add blocks; backwards timestamps still refuse. Gateway-only, trusted-gateway evidence rather than cryptographic event proof or non-admission authorization. Existing `blockResultsWindow` selection is unchanged. Additive (MINOR).

## [9.2.0] — 2026-11-03

### Added

- `reads().finalized.orderbook(market, { depth })` returns a height-bearing,
  witnessed book snapshot of 1, 20 (default) or 100 levels per side from
  `GET /v1/orderbook-snapshot/{market}`. It is not a full-book assertion.
- `reads().tradeHistoryPage(market, { fromMs, toMs, limit, cursor })` returns
  one indexed, participant-attributed page from `GET /v1/history/trades/{market}` with an opaque cursor. A page does
  not prove complete ingestion. See [generic reads design](docs/generic-finalized-reads.md)
  for trust boundaries, pagination, resource limits, typed errors and timestamp units.
- `reads().evidence.transaction` and `blockResultsWindow` bind exact signed bytes and complete bounded windows to the pinned chain, and check each block's full transaction list against its header `data_hash` (a dropped, added or reordered transaction fails with `GatewayReadError` `kind: "binding"`). Caller-reducible resource budgets (aggregate across the window, so a busy block may exceed the single-transaction 4,096-event/attribute caps) refuse partial coverage with `GatewayReadError` `kind: "limit"`. Trusted-gateway evidence, not cryptographic event proofs or non-admission permission.
- `reads().finalized` returns account, authority, nonce, orders, financial, market and oracle facts with the gateway's finalized-state witness. The witness is the gateway's assertion: financial, account-state, market and oracle payloads are checked against its height, while account, authorization, nonce and open-order payloads carry no height (and sometimes no owner) and rely on the gateway's word. `reads().evidence.blockHeader` plus `verifyWitness` binds H to a chain-qualified H+1 header; a header fetched through the same gateway shows only that the gateway is self-consistent. Decode failures surface as `GatewayReadError`. Gateway-only, no direct-node fallback; route deployment is prerequisite. A witness is not a signature proof or execution authorization.
- `reads().finalized.account(owner)` decodes the engine-valued account through the canonical Rust codec, preserving pending funding and equity with a same-state witness. It does not recalculate funding or authorize execution.
- `GatewayReadError` (typed bounded-read failure with `kind` and `field`) and the `hexAddress`, `hash32` and `marketId` validators with their `HexAddress`, `Hash32Hex` and `MarketId` branded types are exported. Additive (MINOR).

### Changed

- Financial and market snapshot transports share a bounded reader: 1 MiB, 4,096 chunks, 5-second default/60-second maximum deadline, typed read errors and preserved abort reasons. Both markets-snapshot reads (`queryMarketsSnapshot` and `reads().finalized.marketsSnapshot`) default to the shared 10-second `MARKETS_SNAPSHOT_TIMEOUT_MS`. HTTP failure bodies remain readable within the same cap, and an oversized, fragmented or stalled failure body is truncated rather than hiding the status, waiting at most 250 ms for that body so an HTTP failure is reported promptly; duplicate JSON keys refuse.
- `queryFinancialState` errors are typed: an HTTP failure throws `GatewayHttpError` (was `Error("financial state HTTP <status>")`), and size, deadline, JSON and base64 failures throw `GatewayReadError` with `kind` / `field` (were plain `Error`s with message text). Callers matching on the old messages must switch to the types.
- The bounded reader newly refuses JSON nested deeper than 32 levels, zero-length body chunks, more than 4,096 chunks and a non-decimal `content-length`; the markets snapshot accepts any 2xx status, not only 200.

## [9.1.0] — 2026-11-03

### Added

- **`reads().oracleHealth({ market })`** requests one market's oracle health
  (`GET /v1/oracle/health?market={id}`, api-gateway 10.3.0+): the same object
  with only that market's row, instead of the whole feeder state. Without
  `market` the request is unchanged. The cut drops `failover` and `inventory`,
  and the row's `status` is the feeder's 60-second rule, not the engine's
  per-market age gate: it is for a UI freshness poll; monitoring and maker
  guards read the bare path. Additive (MINOR).

- **`historyFills` takes an optional `market`.** `GatewayReads.historyFills`
  accepts `OwnerHistoryParams & { market?: number }` and sends `market` in the
  `/info` body, so a caller gets one market's fills instead of the newest fills
  across all markets. Needs api-gateway 10.1.0+ (first tagged in v10.4.0,
  [Proof-labs/api-gateway#266](https://github.com/Proof-labs/api-gateway/pull/266));
  an older gateway ignores `market` and returns every market's fills without
  an error. No wire change; additive API, MINOR.

### Fixed

- **A market ticker is checked before a market creation is signed.** A
  ticker is 1 to 24 bytes of capital letters A-Z, digits 0-9 and hyphens,
  starting with a capital letter (`^[A-Z][A-Z0-9-]{0,23}$`); a market cannot
  be renamed, and DevNet already has a `TEST3.` market from a typo. The
  TypeScript SDK refuses a bad ticker with `InvalidTickerError` (new export,
  with `validateTicker`, `checkTicker`, `tickerRefusalMessage`,
  `TickerRefusal` and `MAX_TICKER_LEN`) on every encode path: a direct
  `CreateMarket`, and a `CreateMarket` proposed or approved through
  governance, alone or inside an admin `Batch`. The Python `encode_action`
  raises `ValueError` for the same payloads, and the Rust crate gains
  `proof_trading_sdk::ticker`. The refusal text matches the engine's. This is
  a copy of `proof_wire::ticker::validate_ticker`
  ([Proof-labs/exchange#1351](https://github.com/Proof-labs/exchange/pull/1351)),
  to be replaced by it at the next proof-wire upgrade. Decoding never checks
  the ticker, so markets created before the rule still read back, and
  `adminProposalContentHash` still hashes a proposal already on chain. No
  wire change; the new exports make this a MINOR change.

## [9.0.0] — 2026-10-31

### Breaking changes

- **Financial reads (MAJOR for npm):** `FinancialState` is a format-discriminated union; format 3 has no retired PLP record. Narrow `state.format === 1` before accessing `state.plp`. `queryFinancialState` now accepts format 3.

- **proof-wire 9.0.0, for exchange 2.21.0 (protocol 9.0).** The Rust crate
  pins proof-wire 9 (tag v9.0.0, commit `8857f3d3`). The engine retired its
  liquidity-provider backstop, so error code 112 (`InvalidPlpConfig`) no
  longer decodes in TypeScript, Rust or Python and is never reassigned, and
  the `PlpAbsorbedEvent` type leaves the `ExchangeEvent` union. The Rust
  crate also loses `SetPlpConfig` with the wire. `PositionUpdatedEvent` gains
  `realizedPnl`: PnL booked to cash without a fill, to pay a resolution
  deficit, and "0" otherwise. Older SDKs fail to decode a `PositionUpdated`
  from a 9.0 engine through the Rust crate (MAJOR).

- **Account frame types are lowerCamel**, matching api-gateway 9.0.0
  (canonical vocabulary rule N1, hard cutover). An `AccountEventFrame.type`
  delivered live or backfilled from history after a reconnect is now
  `orderUpdate`, `positionUpdate`, `triggerUpdate`, `marginUpdate` or
  `accountEvent` (was `order_update`, `position_update`, `trigger_update`,
  `margin_update`, `account_event`); `fill` and `funding` are unchanged.
  Same in the Python `account_event_stream`. Code that switches on the old
  strings must switch on the new ones, and needs gateway 9.0.0. The
  settlement events keep arriving as `condition_met` / `condition_not_met`;
  the legacy `conditional_settled` / `conditional_voided` from stored history
  are still translated (MAJOR).

- **Breaking in TypeScript types:** the trigger label types are open unions:
  the names the engine knows today plus any other string, so a label added
  later decodes and still type-checks. This covers `TriggerOutcomeReason` (now
  with all 27 engine reasons, such as `NoTwoSidedQuote` and
  `InsufficientMargin`), `TriggerLimbState`, `PendingTriggerDiscardReason`
  (now with `upgrade_discarded`), and the new
  `TriggerEffectiveAvailabilityKind` (`TriggerEffectiveAvailability.kind`),
  `TriggerHistoryLimbKind` (history `limb_kind`) and `TriggerExecutionResult`
  (history `result`). Editors still suggest the known names. Two patterns need
  a change: a `Record` keyed by one of these types must list every known name
  (the reason list grew to match the engine), and an exhaustive `switch` that
  ends in a `never` check needs a default branch. MAJOR for npm on the type
  surface only; decoded values and the wire are unchanged. In Python the
  `PendingTriggerDiscardReason` alias becomes `str`.

- **Wire-typed reads decode in the Rust core** (ADR 0001, now for reads).
  `queryMarkets`, `queryEvents`, `queryEvent`, `queryAccount`,
  `queryMarketsSnapshot` and the proposal's `AdminAction`
  (`decodeAdminAction`, `decodeProposalDisplayInfo`, `decodeProposalPage`)
  decode as their proof-wire 9 types through WASM instead of hand-written
  positional decoders. The decode is as strict as the wire type, except that
  fields a later engine appends to a market, event or account record (and to
  their fee-tier, attachment, position and binding-scenario rows) are ignored,
  as the markets snapshot already does. A legacy short `AccountInfo` /
  position tuple is refused until the SDK re-pins the wire. `MarketConfig` and `AccountInfo` optional
  fields are now always filled. Refusals carry the core's message, prefixed
  `governance decode: <field>:` or `<Read> decode:`. The exported governance
  decoders need `await ready()` first, like the codec (MAJOR).

- **One binary book per event only** (#225). `EventInfo.ebnMarket` is removed
  and the event reads and markets snapshot refuse a two-book event row, in
  TypeScript, Rust and Python. Rust `market_snapshot::SnapshotEvent` is
  removed; `MarketsSnapshot.events` is the wire `EventInfo` (MAJOR).

### Added

- **Open interest in the markets snapshot** (exchange#1273): long and short
  open interest per market that has had positions, at the snapshot's height.
  `MarketsSnapshot.openInterest` in TypeScript and `open_interest` in Rust are
  absent (`undefined` / `None`) on a node that does not serve it, and an empty
  list when no market has any. A repeated or out-of-order market refuses the
  whole read; Rust reports the order fault as the new
  `SnapshotError::UnorderedOpenInterest`. Additive on the wire (MINOR), but
  code that builds the Rust `MarketsSnapshot` struct field by field must add
  `open_interest`, and an exhaustive `match` on `SnapshotError` must handle the
  new variant (MAJOR for the Rust crate).
- **Python `ExchangeClient.markets_snapshot()`** reads `GET /v1/markets-snapshot`
  bound to the client's chain and returns a `MarketsSnapshot` dataclass with
  markets (in the `markets()` shape), events and open interest. It decodes
  through the Rust core (`decode_markets_snapshot`), so it refuses exactly what
  Rust refuses, as `CodecError`. The body is streamed and refused past
  `MAX_MARKETS_SNAPSHOT_BYTES` (1 MiB) before it is buffered whole, and a
  compressed body is refused unread. `timeout` (10 seconds by default) limits
  each network wait and, between body chunks, the whole read; it is not a
  whole-call deadline. Additive (MINOR).
- **`queryFunding(market)`** reads one market's funding state at
  `GET /v1/funding/{market}` (the gateway's `fundingRate` read): funding rate,
  cumulative funding, last funding time, mark price EWMA, oracle price,
  funding interval and maximum funding rate, as `FundingInfo`. The engine
  serves the oracle price as the mark until the first trade, and zeroed
  fields for an unknown market. A record of fewer than eight fields throws;
  trailing fields are ignored. `decodeFundingInfo` decodes the raw
  MessagePack. Additive (MINOR).
- **`queryLiquidationConfig()`** reads the global liquidation configuration
  every market shares and its sequence at `GET /v1/liquidation-config`
  (api-gateway 7.12.0, served by the node from exchange's
  `liquidation_config` engine query). It returns `LiquidationConfigInfo`:
  `sequence` as a `bigint` (the `predecessor` a `SetLiquidationConfig`
  names, and the `configSequence` liquidation events carry) and the
  `LiquidationConfig`. A record of the wrong shape throws.
  `decodeLiquidationConfigInfo` decodes the raw MessagePack. Additive (MINOR).
- **`queryLiquidationHistory(addressHex?, filters?)`** reads one owner's
  `position_liquidated` and `liquidation_failed` rows at
  `GET /v1/history/liquidations/{owner}`, with `order`, `fromMs`, `toMs`,
  `limit` and the opaque `cursor`. Each row keeps `eventId` (a `bigint`),
  `blockHeight`, `blockTime` as served, `txHash`, `eventIndex` and
  `eventKey`, and its payload decoded by `decodeLiquidationEvent`. A row for
  another owner or of another event type throws. An empty `nextCursor` ends
  the history. `decodeLiquidationHistoryPage` and
  `liquidationHistorySearchParams` are exported. Additive (MINOR).

- **`LiquidationConfig.takeoverDiscountBps`**, the discount at which the insurance fund
  takes over an insolvent position, at most 100 bps (`MAX_TAKEOVER_DISCOUNT_BPS`). Optional
  on input: omitted means the engine's 50 (`INITIAL_TAKEOVER_DISCOUNT_BPS`). Proposals
  and `liquidation_config_set` events decode it; proposals written before it decode with 50. `SetLiquidationConfig` now encodes six config fields, so its content hash changes.
  `LIQUIDATION_REFUSALS` gains `net_delta_grows`. proof-wire pins the v8.0.0 commit
  (`81ed9018`).
- **`ExecInsuranceFund` (tag 26) and `SetMarginOffsetPolicy` (tag 27)** in the
  `AdminAction` union, the tag table and the proposal decoder, so a pending proposal of
  either no longer fails a proposal page.
- **`RawAccountPosition.entryRemainder`**: account and financial state accept the
  seven-field position wire 8 writes when the entry price rounds (0 when omitted).
- **Error codes 113-116** (`InsuranceAccountWithdrawal`, `InsuranceActionRefused`,
  `LiquidationBatchTooManyOwners`, `LiquidationBatchOverBudget`).
- **Typed liquidation event fields**: `PositionLiquidated` `fundCharged`, `fundBinaries`,
  `fundReserve`, `fundRealized`, `fundAbsorbed`; `LiquidationProgressReported`
  `remainderCode`, `remainderRefusal`.

### Changed

- An `order_rejected` event backfilled from history after a reconnect is
  typed `orderUpdate`, not `accountEvent`, in TypeScript and Python. This
  matches api-gateway 10.2.0, which types live rejections the same way
  ([api-gateway #246](https://github.com/Proof-labs/api-gateway/pull/246)), so a
  rejection gets one frame type whether it arrived live or from history.
  Code that handles rejections under `accountEvent` should switch on
  `eventType`. A rejection's payload need not carry an `order_id`. No wire
  change.

### Removed

- **The per-market `partialLiquidationEnabled` flag** (`partial_liquidation_enabled` in
  Python and Rust). Every market liquidates the same way, so `MarketConfig` and the
  `UpdateMarketFees` input no longer carry it
  ([exchange #1233](https://github.com/Proof-labs/exchange/pull/1233)). `MarketConfig` is a
  positional array: `szDecimals`, `ticker` and `maxOpenInterest` move from positions
  22–24 to 21–23. The markets snapshot accepts 24-field rows only. Breaking (MAJOR):
  deploy together with exchange 2.20.0 (proof-wire 8.0.0); older engines' market rows no
  longer decode.

- **`GatewayPendingTriggerRow`, `GatewayTriggerPositionRow` and
  `GatewayTriggerLimbJson`.** They described a `pending` section and a
  `market_kind` field on `GET /v1/triggers/{owner}` that the node never
  served: the route returns the bare `PositionTriggerInfo` list, which
  `positionTriggers()` already decodes (api-gateway 10.6.0 corrects its
  spec the same way). Breaking (MAJOR) for code that imports the types; no
  runtime change.

### Fixed

- `SetOperatorReceiptRegistry` decodes in `decodeSigningMessage` and on
  proposal reads: `operatorKeys` comes back as 32-byte `Uint8Array`s (#292).

- Building a `SetOperatorReceiptRegistry` proposal now refuses a threshold outside
  `1..=operatorKeys.length`, the same check proposal reads apply.

- Account and financial position decoders now reject nonzero entry-cost remainders greater than or equal to position size. Legacy positions retain zero; this intentionally tightens existing reads.

- Trigger reads no longer fail on an engine label this SDK version does not
  know. A reason, limb state, availability kind, executed result and history
  limb kind are engine-defined labels: each decodes as any non-empty string
  and is returned verbatim, in TypeScript and Python. The SDK carries no list
  of their names and no longer checks which row may carry which reason or
  which result goes with which quantities. A stop-loss deferred on a binary
  market with a one-sided book (`no_two_sided_quote`) used to fail the
  owner-history decoder, which made the account's trigger history
  unreadable; rows like it stay in history. Still refused: a missing, empty
  or non-string label and executed quantities that do not add up. No wire
  change.

- A stored trigger limb kind and a trigger history event type this SDK
  version does not know no longer fail the whole read. `StoredTriggerLimb.kind`
  is now `StoredTriggerKind` (the known kinds or any later name, returned
  verbatim); only a slot holding the other known kind (`TakeProfit` in the
  stop-loss slot) is refused as corrupt. A history row with an unknown event
  type is skipped and the rest of the page is returned; a known type on the
  wrong route (a shared market event in owner history) is still refused.
  Same in Python. No wire change.

## [8.1.0] — 2026-10-26

### Added

- **`GatewayReads.bbo(params, opts)`** reads the indexer's order-book
  mid-price candles at `GET /v1/history/bbo` with the same
  `CandleHistoryParams` encoding as `candles()`: the candles envelope over
  OHLC of `(bid + ask) / 2` per stored BBO sample, each bucket carrying its
  closing `bid` and `ask`. Additive (MINOR).

## [8.0.0] — 2026-10-22

### Breaking changes

- **`proof-wire` moves to v7.0.0** (`25f8972e`, tag `v7.0.0`), and the
  manifest pins the proof-wire major (`version = "7"`). The wire drops three
  liquidation work limits, so `LiquidationConfig` is now `targetRatioBps`,
  `fullCloseThreshold`, `partialPenaltyBps`, `maxBookOrders` and
  `maxCommittedFills`: `maxCandidatePrefixes`, `maxStateReads` and
  `maxStateReadBytes` are gone from the TypeScript type, its validation, the
  `SetLiquidationConfig` proposal decoder and the `LiquidationConfigSet`
  event decoder, and `maxCommittedFills` no longer has an upper bound tied to
  another field. A proposal or event in the proof-wire 6.x eight-field shape
  is refused. The `propose_admin_action/set_liquidation_config` conformance
  vector and its content hash are regenerated; every other codec vector is
  unchanged. The liquidation configuration shapes have not shipped in a
  release yet; the next release is still MAJOR for npm and Python (the
  error-code move below changes a released value) and for the Rust core (it
  re-exports the proof-wire 7 types).
- **`ExecErrorCode.InvalidPlpConfig` moves from 101 to 112**, the code
  proof-wire 7.0.0 assigns to a PLP shape fault, in TypeScript, Rust and
  Python. Code 101 is unassigned on the wire and now decodes as unknown.
  This supersedes the separate code-112 correction in
  [#265](https://github.com/Proof-labs/trading-sdk/pull/265).
- The `FullLiquidationFee` event is gone from proof-wire 7.0.0, so
  `decodeLiquidationEvent` no longer decodes `full_liquidation_fee` (it
  returns `null`, like any other event type) and `FullLiquidationFeeEvent`
  is no longer exported.
- **`subscribeAccountEvents` is removed from the TypeScript client.** It
  connected to the gateway's legacy `/account-events` WebSocket path, which
  DevNet's gateway now answers with 404. Use `subscribeAccount`: it carries the
  same account events on the `accountEvents` channel of the multiplexed `/ws`
  feed, with typed frames and auth re-signed on every reconnect. `/ws` does not
  replay missed events after a reconnect (the old `after_id` cursor); read
  `/v1/history/account-events` to fill that gap. The Python
  `AccountEventStream` keeps its name and arguments but now subscribes on `/ws`
  too: it yields the channel-tagged `accountEvents` frames (a snapshot, then
  live events) instead of raw history rows, and no longer replays from
  `after_id`.
- **`subscribeOrderbookDeltas` and the `WsStreamOptions` type are removed
  from the TypeScript client.** The method connected to the legacy
  `/orderbook-deltas` WebSocket path, which DevNet's gateway also answers with 404. Use `subscribeOrderbook`, the `orderbook` channel of `/ws`: a `snapshot`
  frame, then one `update` frame per changed level. `orderbookSnapshot` now
  reads that channel too and resolves the `snapshot` frame (`bids` / `asks`)
  instead of an `l2Book` frame, over a connection of its own so it never
  answers from a book an existing subscription cached. It takes an optional
  timeout (default 10 seconds), rejects when no snapshot arrives, and rejects
  at once with the new `FeedSubscriptionError` (the gateway's `code` and
  message) when the gateway refuses the subscription. `disconnect()` now closes
  only the shared `/ws` feed. In Python, `OrderbookDeltaStream` keeps its name
  and arguments but subscribes on `/ws` and yields the same `orderbook`
  frames, and `orderbook_snapshot` returns the `snapshot` frame and raises
  `TransportError` when the gateway refuses the subscription or no snapshot
  arrives within its `timeout` (default 10 seconds).

### Added

- **Account streams recover the events missed during a reconnect.**
  `subscribeAccount` (and Python's `AccountEventStream`) now, by default,
  read `/v1/history/account-events` back to the last delivered event (or the
  previous snapshot's `height` when none was delivered) after a reconnect,
  once `/v1/history/status` shows history caught up to the new snapshot's
  `height` (waiting up to about 30 seconds). A gap longer than the ten
  500-row pages read reports `failed` and backfills nothing. They deliver the newer rows in history order (marked
  `backfilled: true`), then the live frames that arrived meanwhile — every
  event once across reconnects, also when the socket reconnects again during
  a backfill (a live frame racing a backfill can admit one duplicate).
  Events are matched on `height` + `txHash` + `eventIndex` +
  `eventType` + `txIndex`, a missing position matching any, since history
  serves `tx_position` only when one block carries the same transaction hash
  more than once; the settlement names `conditional_settled` /
  `conditional_voided` match their canonical history names `condition_met` /
  `condition_not_met`. A `snapshot: "resent"` frame is not a reconnect.
  `onRecovery` / `on_recovery` reports each reconnect's outcome once
  (`AccountRecoveryStatus` / `RecoveryStatus`), with `unverified` when the
  snapshot carries no `height`; `recover: false` / `recover=False` turns it
  off. `AccountEventFrame` gains `txHash`, `txIndex`, `eventIndex` and
  `backfilled`; `AccountSnapshotFrame` gains the optional `snapshot` and
  `height`. Python adds `ExchangeClient.account_event_stream`, which reads
  history from the gateway URL. Needs api-gateway 7.9.0, which puts the
  history key on live frames; against an older gateway recovery reports
  `unsupported` and live delivery carries on as before.

- **`decodeLiquidationEvent` decodes three more engine events** from
  exchange 2.18.0 (proof-wire 7.0.0):
  - `position_liquidated` → `PositionLiquidatedEvent`: one per position an
    owner's liquidation attempt reduced, with its `side`, `mode`
    (`LIQUIDATION_MODES`: `partial`, `full`, `insolvent`), sizes before,
    closed and after, the penalty collected and waived, the owner's signed
    `equity`, `maintenance` and `bindingOutcome` (the `BindingScenarioEntry`
    list, empty without event exposure) when the attempt was decided, and
    the configuration sequence.
  - `liquidation_failed` → `LiquidationFailedEvent`: the engine error `code`
    and, when the attempt was refused (code 111, `LIQUIDATION_REFUSED_CODE`),
    the `refusal` (`LIQUIDATION_REFUSALS`: `position_mismatch`,
    `invalid_maker`, `reference_unavailable`); `null` for any other error.
  - `adl_counterparty_skipped` → `AdlCounterpartySkippedEvent`: a profitable
    position auto-deleveraging left out of a deficit's candidate set, with
    its market, pool, size and `reason` (`ADL_SKIP_REASONS`:
    `stale_oracle_dependency`).

  Signed 64-bit values decode to `bigint`. The `mode`, `outcome`,
  `refusal` and ADL `reason` values are passed through as non-empty strings
  (the exported constants list the values the engine writes today), and the
  decoder does not re-check the engine's arithmetic or its code-to-refusal
  pairing, so an event a later engine writes differently still decodes; a
  binding outcome that names one event twice throws. A new `events.ndjson`
  conformance family, generated from proof-wire's own encoder, pins the
  attributes for all three events; the Rust runner re-encodes it and the
  TypeScript runner decodes it. Additive TypeScript API.

- `FundInsuranceFund` (admin tag 18) and `WithdrawInsuranceFund` (admin
  tag 25) proposals: TypeScript types, pre-signing shape validation,
  proposal decoding and Rust governance re-exports. The shared Rust/WASM
  codec is the only encoder. Transfer IDs keep the full `u64` range;
  allocations require a non-zero account, 1–8 distinct ascending pools,
  positive amounts and a total no greater than `i64::MAX`.
  Insurance refusals 102–110 have named TypeScript, Rust and Python error
  classifications.
  Additive npm/Python API; no existing signed bytes change. Availability
  requires the reviewed engine and gateway insurance actions and the
  corresponding public proof-wire release. The SDK does not authorize a
  source account, choose allocations or execute a transfer by itself.
- Rust governance re-exports the canonical insurance action and identifier
  types, including `InsuranceFundingId` and `InsuranceFundAllocation`.
  The added `AdminAction`/`AdminActionType` variants affect exhaustive Rust
  matches and belong to the next Rust MAJOR release.

- **The `SetLiquidationConfig` governance action** (inner tag 17). An
  `AdminAction` of kind `SetLiquidationConfig` carries `predecessor`,
  `sequence` and the global `LiquidationConfig` (target ratio, exact
  full-close threshold, partial penalty, book-order and committed-fill
  caps). Proposals carrying it
  encode, decode, content-hash and render like the engine's;
  `validateSetLiquidationConfig` and `validateLiquidationConfig` mirror
  proof-wire's bounds and run before encoding and after decoding. A
  conformance vector pins the bytes in TypeScript, Rust and Python. MINOR:
  one new inner tag, no existing bytes change.
- **`decodeLiquidationEvent`** decodes the engine's liquidation events from
  their ABCI attributes (a `TxEvent`, or the same attributes as a plain
  object): `LiquidationConfigSet`, `PartialLiquidationFee` (one per partial
  fill) and `LiquidationProgressReported` with its fourteen `LiquidationProgress`
  outcomes. Amounts and identifiers decode to `bigint`; a malformed event
  throws, and any other event type returns `null`.
- The Rust crate re-exports `proof_wire::liquidation_config`,
  `proof_wire::liquidation_progress` and `proof_wire::liquidation_report`
  (the `LiquidationRefusal` that `ExecError::LiquidationRefused` carries), and `governance` re-exports
  `LiquidationConfig` and `SetLiquidationConfig`.
- **Python: typed builders for every published action.** `OracleUpdate`,
  `CreateMarket`, `AuthorizeWithdrawal`, `ConfirmWithdrawalReceipt` and
  `FailWithdrawalReceipt` (with `OperatorReceiptProof` and
  `BridgeWithdrawalReceipt`), and the four governance actions
  `ProposeAdminAction`, `ApproveAdminAction`, `RejectAdminAction` and
  `EmergencyAdminAction`. Each encodes to its shared vector in
  `conformance/codec.ndjson`, byte for byte. Previously these were reachable
  only through `RawAction`. Additive (MINOR).
- A Rust test, `action_type_map`, holds the hand-written TypeScript
  `ActionType` and `TestActionType` maps to the core's
  `codec::get_action_types()` in both directions. CI runs it when either map
  changes.
- **Rust: the bound-inventory bracket retry is client configuration.**
  `MarketsSnapshotClient::with_bracket_retry(BracketRetry { attempts, delay })`
  sets how many whole brackets `read_bound_inventory` reads after a lagging
  read and how long it pauses between them. The defaults are the previous
  fixed 3 attempts, 150 ms apart; zero attempts, more than 8, or a pause over
  5 s is refused with `SnapshotError::InvalidBracketRetry` (#143).

- Error codes from proof-wire 7.0.0, in TypeScript (`ExecErrorCode`,
  `decodeExecError`), Rust and Python, with `manifest/106` to `manifest/112`
  conformance cases: `InsuranceTransferZeroAccount` (106),
  `InsuranceAllocationCount` (107), `InsuranceAllocationOrder` (108),
  `InsuranceAllocationZeroAmount` (109), `InsuranceAmountExceedsI64` (110),
  `LiquidationRefused` (111, a refused liquidation attempt that kept no
  writes) and `InvalidPlpConfig` (112).
- `CancelReason` gains `reduce_only`, `unfunded`, `insufficient_margin` and
  `maker_refused`, the full proof-wire 7.0.0 list.

### Fixed

- **`HistoryResolution.kind` names the resolution kinds the indexer
  serves**: `condition_met` and `condition_not_met`, not `conditional_settled`
  and `conditional_voided`. The indexer's resolutions route only returns the
  canonical names (its ingester renames the legacy engine names on the way in),
  so the old literals never matched a returned row. TypeScript only; the Python
  client returns resolution rows as plain dictionaries and is unchanged.
- **A failed account-subscription signature no longer leaves the stream
  silently unsubscribed.** When the stream-auth signature (or the chain id it
  needs) fails, `subscribeAccount` listeners receive an `error` frame and the
  subscribe is retried with the reconnect backoff on the same connection. A
  gateway refusal with 401 (for example an expired signature), 429 or 503 is
  retried the same way. After five consecutive failures the subscription
  stops retrying and its listeners receive one final `error` frame; it stays
  unconfirmed until the socket is replaced, which starts a fresh budget of
  five.
- **A snapshot resent for a late `subscribeAccount` listener reaches only
  that listener**, so existing listeners no longer see a second snapshot
  without a reconnect.
- **`queryFinancialState` rejects malformed UTF-8 in MessagePack strings.**
  The dependency decoder normalized an overlong encoding into a valid enum
  (`c1 82 75 79` decoded as `Buy`); the response is now rejected before
  decoding. Existing response size, depth and container limits are unchanged.
- **A second `subscribeOrderbook` listener on an active market now starts
  from a snapshot.** The gateway sends one snapshot per socket subscription,
  so a listener that joined after it received only updates and built an
  incomplete book. `GatewayFeed` now keeps each subscribed market's book and
  gives a late listener a snapshot of it, best price first, with no update
  before it. Before the first snapshot, or while reconnecting, the late
  listener waits for the gateway's own snapshot. Existing listeners and the
  wire traffic are unchanged.
- **A second `subscribeAccount` listener for the same owner now starts from
  the account snapshot** (#259). Account events cannot be rebuilt locally, so
  `GatewayFeed` re-subscribes and the gateway (7.5.0 and later) resends the
  snapshot, which every listener of that owner receives. The late listener
  gets no event before it. Listeners that join while a resend is in flight
  share it, so mounting several at once costs one resend, not one per
  listener. Against an older gateway, or when the gateway reports the
  snapshot unavailable, the late listener takes the live events as before.

### Breaking changes (Rust)

- proof-wire 6.4.0 keeps every existing wire byte but changes Rust types the
  crate re-exports from `proof_wire::types`: `AdminActionType::ReservedRt01D`
  becomes `SetLiquidationConfig`; `AdminAction` gains `SetLiquidationConfig`;
  `Event` gains `OrderRejected`, `LiquidationConfigSet`,
  `PartialLiquidationFee`, `FullLiquidationFee` and
  `LiquidationProgressReported`; and `Event::TradeExecuted`
  (`mark_price`, `oracle_price`) and `Event::MarketOrderProcessed`
  (`time_in_force`, `limit_price`, `unfilled_reason`) gain fields. An
  exhaustive `match`, or a struct pattern or literal without `..`, needs
  updating. The Rust crate takes a MAJOR bump at its next release; npm and
  Python are unaffected.
- `SnapshotError` gains `InvalidBracketRetry`; an exhaustive `match` on it
  needs a new arm.
- The market-snapshot chain binding and the oracle signer are their own
  types (#143). Every `expected_chain` parameter (`read`, `read_bound`,
  `chain_identity`, `chain_identity_bound`, `read_bound_inventory`,
  `read_bound_inventory_reporting`, `decode_snapshot`, `decode_bound_snapshot`,
  `decode_bound_identity`) takes a `ChainBinding` instead of `[u8; 32]`, and
  `ChainIdentity::chain_binding` is one; build it with
  `ChainBinding::of_network(name)` or `ChainBinding::new(bytes)`, both of which
  refuse the all-zero binding the decoders already refused.
  `CommittedPriceUpdate::signer()` returns an `Address`; `.bytes()` reads the
  20 bytes out. No wire change.
- `receipt_observation` answers a 404 or 500 error that is not the exact
  not-found shape for the requested hash with the new
  `SnapshotError::UnrecognizedNotFound`, not `RpcUnavailable` (#143): the
  backend answered, so it is not unavailable. It is still never not-found
  evidence. A caller that retried on `RpcUnavailable` should decide whether it
  retries on this too; an exhaustive `match` needs a new arm.

### Documentation

- Both READMEs describe the governance actions; the TypeScript one shows
  `GovernanceAction` as the third member of `Action`.

## [7.3.0] — 2026-10-15

### Release notes

A minor npm release: every TypeScript change below is an addition, and the
signing and transaction wire format is unchanged from npm 7.2.0. Building the
SDK from source no longer needs access to the private Proof-labs/bridge repo.

### Included since npm 7.2.0

- Bridge payload encoders from proof-wire's `bridge` module, dropping
  `bridge-core` (#241).
- An injectable HTTP transport for `ExchangeClient` (#239).
- `InvalidPlpConfig` error code 101 (#242).

### Added

- The Rust crate re-exports `proof_wire::bridge` as `proof_trading_sdk::bridge`
  (the withdrawal-authorization and bridge-receipt payload types).

- **An injectable HTTP transport for `ExchangeClient`** (part of #220).
  `new ExchangeClient({ httpTransport })` sends every HTTP request the client
  makes through one function: typed reads, owner-scoped `/info` reads,
  `reads()` when no `fetch` is given, submission, confirmation polls and the
  chain-id lookup. Each call receives an `ExchangeHttpRequestContext`
  (`purpose`, `priority`, `surface`, and the originating `action` for a
  submission and its confirmations), so an embedding process can apply its own
  admission, pacing, deadlines and retries. Owner-scoped reads are `urgent`,
  other reads `critical`, including through `reads()`, where a read whose
  `/info` body names a `user` or whose query names a `user` or `owner` is
  owner-scoped; a submission takes its action's priority, with cancels
  `urgent` (`exchangeHttpPriorityForAction`). `fetchChainId` takes an
  optional transport as its second argument. The WebSocket feed is not
  affected. Exported: `ExchangeHttpTransport`, `ExchangeHttpRequestContext`,
  `ExchangeHttpPurpose`, `ExchangeHttpPriority`,
  `defaultExchangeHttpTransport`, `exchangeHttpPriorityForAction`. MINOR:
  without the option the client calls `globalThis.fetch` with the same
  arguments as before; no wire change.

### Changed

- The bridge payload encoders (`encodeWithdrawalAuthorization`,
  `withdrawalAuthorizationDigest`, `encodeBridgeReceipt`) now come from
  proof-wire's `bridge` module instead of the private `bridge-core`, so
  building the SDK from source no longer needs access to Proof-labs/bridge.
  The bytes are unchanged; the frozen vectors still pass.

### Fixed

- Decode the proposed engine PLP shape-error code 101 as `InvalidPlpConfig`,
  preserving code 100 for `AccountOrderCapReached` and 99 for withdrawal limits.
  Requires the reviewed engine validation change before relying on this code.

## [7.2.0] — 2026-10-15

### Release notes

A minor npm release: every TypeScript change below is an addition. The signing
and transaction wire format is unchanged from npm 7.1.0; the new
`EnableSubAccounts` admin action adds one inner tag (21) and changes no
existing bytes. Rust and Python package versions remain on their independent
release lines; the Rust-only breaking change below does not affect the npm
version.

### Included since npm 7.1.0

- The `EnableSubAccounts` governance action (#244) and its conformance
  vector (#246).
- `GatewayReads.version()`, the uncached loaded-engine identity read (#219).
- The bad-debt waterfall event types and the uncached history-status read
  (#197).

### TypeScript migration notes

- `AdminAction` gains the `EnableSubAccounts` variant. An exhaustive `switch`
  on `action.kind` (one that assigns the remainder to `never`) needs a new
  case; nothing else changes.

### Added

- `GatewayReads.version()` forwards `GET /v1/version` without caching, preserving
  the raw loaded-engine identity, HTTP errors and caller cancellation. It reports
  one upstream node, not validator-wide compatibility or rollout qualification.
- `AdminAction` gains the `EnableSubAccounts` unit variant (inner tag 21), the
  governed one-way switch that admits `CreateSubAccount` and
  `SubAccountTransfer`. Proposals carrying it encode, decode and content-hash
  like the engine's. `proof-wire` moves to v6.1.0 (`37960d74`).
- `InsuranceFundUpdatedEvent` (`poolId`, `balance`, `delta`),
  `PositionAutoDeleveragedEvent` (`owner`, `market`, `side`, `size`,
  `closePrice`, `closePriceSpec`, `realizedPnl`) and `PlpAbsorbedEvent`
  (`poolId`, `amount`, `plpBalanceAfter`) join the `ExchangeEvent` union and
  the package barrel. They type the bad-debt waterfall events the engine
  already emits on proof-wire 4.1.0 (exchange dev `exchange-wire` `Event`), with
  the same stringified-number convention as `AccountLiquidatedEvent`.
  TypeScript types only: no codec, wire or Rust/Python change.
- `reads().historyStatus()` bypasses HTTP caches (`cache: "no-store"`), so a
  freshness read is never answered from a stale cached response.

### Breaking changes (Rust)

- proof-wire 6.1.0 keeps every wire byte but changes the Rust types the crate
  re-exports from `proof_wire::types` and `proof_wire::crypto`: the address
  fields of `CreateSubAccount`, `SubAccountTransfer`, the `SubAccount`
  registry row (`master`, `address`) and the sub-account events are
  `OwnerAddress` in place of `[u8; 20]` (build one with `OwnerAddress::new`,
  read the bytes with `as_bytes`), and `derive_sub_account` takes and returns
  `OwnerAddress`. `AdminAction` and `AdminActionType` gain
  `EnableSubAccounts`, and `Event` gains `SubAccountsEnabled`, so an
  exhaustive `match` on any of the three needs a new arm. The Rust crate
  takes a MAJOR bump at its next release; npm and Python are unaffected.

## [7.1.0] — 2026-10-13

### Release notes

A minor npm release: the TypeScript additions below are backward compatible,
and the three TypeScript type or behaviour changes are fixes that each need at
most a small migration. The signing and transaction wire format is unchanged
from npm 7.0.0. Rust and Python package versions remain on their independent
release lines; the Rust-only breaking changes below do not affect the npm
version.

### Included since npm 7.0.0

- On-chain engine upgrades: `ScheduleUpgrade` and `CancelUpgrade` admin
  actions, `validateScheduleUpgrade`, `queryUpgrades()` and
  `queryNodeVersion()` (#204).
- Trading No on an event's one binary book, and the one-book upgrade's
  events (#230).
- The F16 primary-with-fallback oracle verdict read and error code 77 (#196).
- The gateway's stated `status` is read as stated (#223).
- Event reads decode the one-book event record (#226).

### TypeScript migration notes

- `ProposalDisplayInfo.action` can be `null`. Under npm 7.0.0 a proposal whose
  action the engine returns as nil failed the whole read; it now decodes with
  `action: null`. Check for null before reading `action.kind`.
- `EventInfo.ebnMarket` is optional and `undefined` on a one-book chain.
- An invalid signature is an `engine` outcome with code `17`, where it used to
  be a `transport` outcome with code 1.

### Added

- **Trading No on an event's one binary book.** An event has one book priced
  in Yes; a long No at `q` is a short Yes at `$1 − q`. TypeScript:
  `ExchangeClient.buyNo` and `sellNo` place the Yes order at `$1 − price`,
  carrying reduce-only, post-only, client order id and time in force, with
  No-priced `stopLoss`/`takeProfit` mirrored in the same role; `yesOrder`,
  `yesLimb`, `yesSide`, `binaryPositionView`, `BINARY_PRICE_MAX` and
  `BinaryPriceError` are exported. Python: `buy_no`, `sell_no`, `no_order`,
  `yes_limb`, `yes_side`, `binary_position_view`. Rust: the `binary` module
  (`yes_order`, `yes_limb`, `binary_position_view`). A No price of 0 or `$1`
  is refused client-side. A new conformance family, `binary.ndjson`, pins the
  translation in all three languages.
- **The one-book upgrade's events.** `ExchangeEvent` gains `OrderMigrated`
  and `PositionMigrated`, and the new `CancelReason` type names the engine's
  cancel reasons, including `upgrade`. Event readers pass unknown event types
  through, so further upgrade-journal events do not break a read.
- `ScheduleUpgrade` (inner tag 14) and `CancelUpgrade` (inner tag 15) in the
  `AdminAction` union, so a client can propose and approve an on-chain engine
  upgrade (#185). `ScheduleUpgrade` carries the target height, the
  successor's engine release `major`/`minor`, and the `successorSha256` pin;
  `validateScheduleUpgrade` mirrors the engine's refusals (zero major,
  all-zero pin) on encode and on proposal decode. Conformance vectors cover
  both inside `ProposeAdminAction`. The Rust crate re-exports both types.
- `queryUpgrades()` reads the pending upgrade plan and executed activation
  ledger (`GET /v1/upgrades`), and `queryNodeVersion()` the answering node's
  loaded engine release (`GET /v1/version`).

### Breaking changes (Rust; TypeScript changes are covered by the migration notes above)

- The Rust crate moves to proof-wire 6.0.0 (pinned to mirror commit
  `ce8dd8bd` until the `v6.0.0` tag is cut), where `ScheduleUpgrade` names
  the successor release as `major`/`minor` in place of `protocol_version`.
  The re-exported `AdminAction::ScheduleUpgrade` changes shape, and a
  `ScheduleUpgrade` that carries `protocol_version` no longer encodes.
- `ProposalDisplayInfo.action` is `AdminAction | null`. The engine returns nil
  for a proposal stored in a shape it no longer decodes; `actionTag`,
  `actionCanonicalBytes` and `contentHash` are still returned.
- The gateway's `status` is read as stated; nothing is inferred
  from message text or field shape (api-gateway 7.0.0, api-gateway #215 and
  #220). `POST /exchange` now answers `ok`, `error`, `refused` or
  `pending`. The TypeScript client and the Rust submit methods switch on that
  value; a `refused` answer is named by its `errorCode` (`Unauthorized`,
  `RateLimited`, `Maintenance`, `Overloaded`, `Unavailable`, `InvalidRequest`,
  `EncodingError`). An invalid signature is the engine's code `17` on an
  `error` answer: `CheckTxRejected` in Rust and an `engine` outcome in
  TypeScript, where it used to be a refusal and `transport` code 1. Rust
  `PreAdmissionRefusal::ProposerOnly` and `::InvalidSignature` are removed.
  The Rust methods no longer accept a pre-7.0.0 gateway's answers. The
  TypeScript client still reads a pre-7.0.0 gateway's engine verdicts and
  reconcile answers, but reconciles its refusals by hash instead of returning
  them as transport errors.

### Added

- Oracle permission reads decode the committed verdict of exchange#831
  (primary with fallback, DEC-219) in both layouts. The fourteen-field
  format-3 read appends `selected` (`"Primary"` / `"Fallback"`, or null) and a
  `diagnostics` u8 bitset: `OnFallback` (bit 0), `PrimaryRefusedDivergence`
  (1), `DivergenceUnchecked` (2), `FallbackUnusable` (3). The twelve-field
  format-2 read of earlier nodes still decodes, with `selected` null. The
  TypeScript `CommittedOracleVerdict` gains `format`, `selected`,
  `diagnostics`, `diagnosticFlags` and `faultReasons`, and exports
  `ORACLE_FAULT_BITS` and `ORACLE_DIAGNOSTIC_BITS`. The Rust
  `CommittedVerdict` gains `format`, `selected` and `diagnostics`, with
  `fault_reasons()` and `diagnostic_flags()`. Both layouts share one
  fault-bit layout; `Disagreement` (bit 7) and `PairTimeMismatch` (bit 13)
  keep their bits but are no longer produced. A format-3 verdict is refused
  when its selected slot, source mask, diagnostics and fault word contradict
  the engine's selection rules. Vectors captured from the exchange encoding
  are in `conformance/oracle-permissions-committed.ndjson`. Additive: every
  read an earlier SDK accepted still decodes the same way, and the
  proof-wire pin (v4.1.0), codec and signing bytes are unchanged.

### Changed

- Event reads decode both engine shapes of the stored event record: the
  two-book record and the one-book record of an engine with one binary book
  per event (exchange #974), told apart by the field after the Yes book (a
  number is the No book, a string is the question). So a client follows a
  chain across the upgrade that retires the No book. In TypeScript,
  `EventInfo.ebnMarket` is optional and `undefined` on a one-book chain
  (`decodeEventInfo`, `queryEvents`, `queryEvent` and the markets snapshot).
  **Breaking in Rust:** `MarketsSnapshot.events` is a list of the new
  `SnapshotEvent`, whose `ebn_market` is an `Option`. A two-book record with
  no No book is refused, in both languages. The tolerance is temporary: a
  later release decodes the one-book shape only.

### Fixed

- `ReferenceUnavailable`, the current exchange name of the old
  `AnchorUnavailable` reason, is an accepted committed-verdict reason; a
  verdict carrying it used to be refused. `AnchorUnavailable` is still
  accepted from older nodes.

## [7.0.0] — 2026-10-06

### Breaking changes

- Standalone MessagePack decoders, including `decodeSubAccountList` and
  `decodeTx`, now require `await ready()` before use. `ExchangeClient` read
  methods initialise WASM automatically. Read-only browser clients therefore
  load the WASM module on their first MessagePack read. This public API
  initialisation change requires a MAJOR npm version (#224).
- The signing and transaction wire format is unchanged from npm 6.4.0;
  the SDK continues to use `proof-wire` v4.1.0. Rust and Python package
  versions remain on their independent release lines.

### Included since npm 6.4.0

- Indexed Explorer history status, block pagination and detail, and transaction
  reads (#222), with HTTP failures and cancellation preserved.
- Strict shared MessagePack validation for malformed gateway read payloads
  (#224, superseding the narrower sub-account check in #216).
- Error codes 77, 99 and 100, and updated local scenario instructions (#205).

The accumulated notes below also describe changes shipped in npm 5.2–6.4;
those existing behaviours are not new in 7.0.0.

### Added

- The error tables gain `OracleVerdictUnavailable` (code 77),
  `WithdrawalLimitExceeded` (code 99) and `AccountOrderCapReached` (code
  100, the per-account resting-order cap), matching the engine: in TypeScript
  (`ExecErrorCode` and `decodeExecError`), in the Rust table, and therefore in
  Python's `get_error_name`. The `errors.ndjson` conformance manifest gains
  `manifest/77`, `manifest/99` and `manifest/100`. Codes 78-81 stay reserved.
- TypeScript Explorer history reads: `ExchangeClient.reads()` gains
  `historyStatus()`, `historyBlocks({ limit, cursor })`,
  `historyBlock(heightOrHash)` and `historyTransaction(hash)`, forwarding
  `GET /v1/history/status`, `/v1/history/blocks`, `/v1/history/blocks/{id}` and
  `/v1/history/txs/{hash}` through the configured gateway. Responses stay raw,
  with HTTP errors and cancellation intact: a block page carries `blocks` and an
  opaque `next_cursor`, block detail carries its ordered `transactions`, and a
  transaction carries its block coordinates, execution `code` (zero is success)
  and base64 `raw_tx`. A missing or unindexed record stays an HTTP 404 and
  unavailable history stays an error, never a fabricated or empty block.
- `ExchangeClient.queryAuthorities()` reads the engine's privileged
  authorization sets through the gateway proxy (`GET /v1/admin/authorities`,
  api-gateway #135) and returns an `AuthoritiesSnapshot`: `relayer`, `oracle`,
  `cexComposite`, `custody`, `marketParams` and `scheduledOps`, each a list of
  20-byte addresses. `decodeAuthoritiesSnapshot` is exported for offline use.
  An empty list is a real chain state; any other shape throws, so a missing
  set never renders as an empty one. It is for the WebAdmin authorities view
  (GV-06).
- TypeScript 5.3.0 adds trigger-history decoding of the pending (pre-fill)
  lifecycle (contract §7-I, indexer #247): `pending_triggers_attached` (order
  id, client order id, and both limb renders — present as
  `trigger_price=<u64>,max_slippage_bps=<u64>,client_trigger_id=<u64|none>`,
  absent as the empty value, at least one limb required) and
  `pending_triggers_discarded` (order id plus one of six reasons:
  `order_cancelled`, `order_expired`, `order_replaced`, `unfilled_terminal`,
  `install_rejected`, `position_closed`). The two rows previously failed the
  owner-history decoder outright. `install_rejected` is the silent
  protection-loss path — the fill stands but the bracket could not install —
  and now survives decoding verbatim so clients can surface it. The additive
  schema-39 attributes decode alongside: `source_order_id` on
  `position_triggers_set` ("0" = none) and `invalidation_reason` on
  `position_triggers_invalidated` (u8, "0" = unspecified), both optional on
  rows projected before the upgrade. TypeScript and Python decoders move in
  lockstep (TR-6 parity); the Python `PendingTriggerDiscardReason` alias is
  exported alongside the TypeScript union. MINOR: this additive decoding
  keeps the released npm 5.2.0 codec and proof-wire 2.1.0 contract; order
  encoding is unchanged, and the Python and Rust packages stay on their own
  release lines.
- Sub-account registry read: `GatewayReads.subAccountList(user)` posts the
  gateway's `subAccountList` /info query and `decodeSubAccountList` unwraps the
  `{"data": "<base64 msgpack>"}` envelope into typed `SubAccountListRow`s. Rows
  decode from the positional `proof-wire` `SubAccount` array
  `[master, sub_account_id, address, name, created_height]` with strict,
  fail-closed validation (exact 20/32-byte fields as bins or integer arrays,
  id 1..=u32, u64 height, duplicate id/address rejection, 4096-row decode
  budget). Python parity: `ExchangeClient.sub_account_list()`, which raises on
  the same malformed input. An HTTP 501 from the node route means the registry
  query is not available yet, never an empty registry.
- TypeScript 5.2.0 adds `reads().marketStats({ markets })` and strict
  `queryMarketStats(reads, markets, { signal })` decoding for F23/UI18's batched
  rolling 24-hour statistics. Contract quantities, raw micro-USDC prices,
  decimal USDC notional and signed decimal basis points stay exact strings;
  freshness, partial coverage and unavailable open interest remain explicit.
  Requests bypass HTTP caches. MINOR: this additive TypeScript read API keeps
  the released npm 5.1.0 codec and proof-wire 2.1.0 contract (exchange v2.12.0 /
  api-gateway 4.1.0). Rust and Python packages and order encoding are unchanged.
- TypeScript 6.1.0: `HistoryResolution.convertedSize` and
  `HistoryResolution.fallbackReason` (with the `ConversionFallbackReason` type)
  for conditional-perp resolutions, as the exchange release after 2.14.0
  (exchange #830) emits them on `conditional_settled` and the indexer's
  `GET /v1/history/resolutions` serves them. A winning conditional converts at
  resolution into a perpetual position on the underlying opened at the
  settlement price, and its result is paid in cash exactly as a winner that
  cannot convert is. `convertedSize` is the size that converted (the whole
  `size`, or `"0"` when it did not); `fallbackReason` says why a winner did not
  convert (`""` otherwise; the margin case is `"maintenance_margin"`).
  `realizedPnl` is unchanged: it is the cash paid for every `conditional_settled`
  row, converted or not. The Python `history_resolutions` returns the raw rows,
  so it carries `converted_size` and `fallback_reason` as served. MINOR: the new
  fields are additive on a read; no codec, order encoding, Rust or Python
  package change.
- `GatewayHttpError.errorCode` — optional typed error code extracted from the
  gateway's JSON response body (e.g. `"MissingMark"`). The `GatewayReads`
  path clones the response to parse the code while leaving the original body
  unconsumed; the `postInfoJson` path (owner-scoped reads via `POST /info`)
  now throws `GatewayHttpError` instead of a plain `Error`, preserving both
  `status` and `errorCode`.
- `isMissingMark(error)` — type guard that returns `true` when the error is a
  503 `GatewayHttpError` with `errorCode === "MissingMark"`. Companion to the
  DEC-175 contract in `exchange/docs/account-query-errors.md`.
- `GatewayClient::account_valuation` — the typed account-valuation read
  (`POST /info` → `clearinghouseState`). Oracle unavailability surfaces as the
  new `gateway::ErrorKind::MissingMark` instead of a generic HTTP failure,
  mirroring the engine's restored `503 errorCode=MissingMark` contract
  (DEC-175; exchange#704). Additive: Rust crate 4.0.0 → 4.1.0.
- **Rust crate 4.1.1 → 4.2.0** —
  `MarketsSnapshotClient::read_bound_inventory_reporting` returns a
  `BoundInventoryRead`: the same result as `read_bound_inventory`, the refusal
  of every bracket attempt it discarded and read again (`retried`), and whether
  the whole-call deadline ended it (`deadline_expired`), so the oracle feeder
  can log or count discarded out-of-order attempts, which a faulty node can
  cause as well as a lagging one (#194). Also new:
  `WitnessError::HeaderBehind { node_height }` (see Fixed). MINOR: additive
  API on a `#[non_exhaustive]` error; no wire change.

### Changed

- **Rust crate 4.0.0 → 4.1.0** — the market-snapshot witness bracket no longer
  requires all three reads (pre-status, snapshot, post-status) to come from the
  same CometBFT node, so it works behind a load balancer that fans reads across
  several full nodes (api-gateway#185, trading-sdk#177). Chain id, height
  ordering, clock monotonicity and the witness app hash against a committed
  header are still checked. The legacy app hash is still not a registry root:
  the bracket proves consistency, not authenticity, and every backend behind
  the load balancer must run a qualified image.

- `postInfoJson` (internal, used by `queryAccount` / `queryOpenOrders` /
  `queryWithdrawals` under `useGateway: true`) now throws `GatewayHttpError`
  instead of `Error`. The message changes from `API error: <reason>` to
  `Gateway request failed (<status>): <reason>`, the error's `response` body
  stays unread, and a non-JSON failure reports its status instead of a JSON
  parse error. `GatewayHttpError` takes an optional fourth `detail` argument
  for the gateway's own error text.

### Removed

- TypeScript 6.0.0 drops `RunLiquidationSweep` (0x11) from the
  `@proof-labs/trading-sdk/testing` subpath: the `RunLiquidationSweep` type,
  its `TestActionType` entry and its `TestAction` variant. The engine retired
  the action and rejects it at decode (exchange#850). `RunFundingTick` (0x12)
  is unchanged. MAJOR: a removed export breaks callers that name it; the main
  entry and all other action bytes are unaffected.

### Deprecated

- `WitnessError::BackendMismatch` is never returned; the bracket does not
  compare node ids.

### Fixed

- TypeScript and Python reads reject integral MessagePack floats wherever the
  wire model has an integer (#189, #221). The float families (`0xca`/`0xcb`)
  decode into the same JavaScript number as an integer, so a row packed with
  `forceIntegerToFloat`-style settings decoded as if it were a wire uint; the
  Python decoder keeps them distinct but its `int(...)` coercions truncated
  them, so the two SDKs disagreed on the same bytes. Every gateway msgpack read
  now runs one strict, type-preserving preflight in the Rust core
  (`proof_trading_sdk::msgpack`, exposed to TypeScript as the WASM
  `reject_floats` and to Python through the PyO3 native module). It refuses
  float families, extensions, non-UTF-8 strings, duplicate map keys, over-deep
  nesting and trailing bytes; bytes inside a bin stay data. The value decode
  runs first, so a payload the decoder already refuses keeps its own
  diagnostic. Reads now initialise the WASM core, so a read-only caller that
  bypasses the client must `await ready()` first (the client does it on the
  first read).

- **Rust crate 4.1.0 → 4.1.1** — `MarketsSnapshotClient::read_bound_inventory`
  now reads a whole new bracket, up to three attempts in all and 150 ms apart
  inside the same whole-call deadline, when one is refused with
  `WitnessError::BracketOutOfOrder` (#184). Behind a load-balanced gateway the
  pre-status, snapshot and post-status reads (and the confirmation polls) can
  land on full nodes a block apart, so honest, committed reads arrived out of
  height order and fenced the DevNet oracle feeder every few minutes. Every
  other refusal is still returned at once, no read is carried between attempts,
  and each attempt passes the unchanged bracket validation; a persistent
  out-of-order bracket still ends in `BracketOutOfOrder`. The exact `H+1`
  header lookup on a lagging node was left unretried here; 4.2.0 below
  retries it (#191). PATCH:
  no wire or public API change.
- **Rust crate 4.1.1 → 4.2.0** — the exact `/v1/block?height=H+1` header
  lookup in `read_bound_inventory` is now retried like an out-of-order bracket
  when it lands on a full node that has not committed `H+1` yet (#191). The
  gateway forwards CometBFT's answer verbatim, and CometBFT refuses a height
  above its own with HTTP 500 and JSON-RPC error `-32603` whose `data` is
  `height H+1 must be less than or equal to the current blockchain height N`;
  only that shape, for the requested height and `N < H+1`, becomes the new
  `WitnessError::HeaderBehind { node_height: N }` and earns another attempt
  within the same three attempts and whole-call deadline. Every other header
  failure (a pruned height, another RPC error, a gateway 502, any other
  status) is still `Snapshot(Http(status))` and final at once.
- **Rust crate 4.1.1 → 4.2.0** — when the whole-call deadline ends
  `read_bound_inventory` after an attempt was already discarded, the call now
  returns that attempt's refusal (`BracketOutOfOrder` or `HeaderBehind`)
  instead of a bare `Snapshot(Timeout)`, so the cause is not hidden (#194). A
  deadline that ends the first attempt is still `Snapshot(Timeout)`. Deadline
  guidance: one attempt with the default confirmation schedule (8 × 250 ms) can
  take about 2 s, so the oracle feeder's current 2 s timeout usually leaves no
  room for a retry. Give the inventory client at least
  `3 × (polls × interval + 4 reads) + 2 × 150 ms` (about 7–8 s with the
  defaults, still inside the feeder's ~10 s inventory refresh), or shorten the
  schedule with `with_confirmation_polling`.

## [5.1.0] — 2026-09-22

npm `@proof-labs/trading-sdk` only; the Rust crates and the Python package keep
their current versions until their own tags are cut. Compatible engine:
exchange v2.12.0 (proof-wire 2.1.0: standalone events Phase 3 and the TR-02
position triggers on the genesis-first node). Required by api-gateway 4.1.0,
whose structured order ingress verifies a signature over the 2.1.0 order
payload only and refuses a 5.0.0 signature as `invalid signature`. MINOR: the
new order fields are optional and 5.0.0 order bytes still decode.

- Pre-fill (pending) SL/TP limbs on the order actions and the F2 trigger
  expansion's client surface (contract: ProofOfBrain
  `delivery/epics/trigger-expansion-binary-conditional-prefill.md`, §7-T).
  `PlaceOrder` (0x01), `MarketOrder` (0x04) and `CancelReplaceOrder` (0x1A)
  gain optional `stopLoss` / `takeProfit` (`TriggerLimb`) fields in TypeScript,
  Python and the Rust/WASM core's shared wire contract, validated client-side
  with the same parity rules as `SetPositionTriggers` (at least one limb,
  non-zero trigger price, bps `1..=9999`, distinct limb client ids) plus the
  engine's new `TriggerOrderIncompatible` (code 98) for limbs on a reduce-only
  order — the code is pinned in the TypeScript and Rust error tables and the
  `errors.ndjson` conformance manifest. Gateway read types for the additive
  `/v1/triggers/{owner}` `pending` section and `market_kind` on position rows
  are added to the gateway reads module (§7-G). Encoding is pinned to the
  published Proof-labs/wire release tag `v2.1.0`; the five contract §1.7
  vectors are pinned byte-exactly in `conformance/` — payloads in
  `codec.ndjson`, full signed envelopes in `signing.ndjson` — and the
  pre-2.1.0 9-field PlaceOrder bytes are pinned (signing row + TS
  decode-compat test) as decode-compat: they decode with absent limbs and
  re-encode canonically with the two trailing nils.

- The TypeScript error table gains `MarkUnavailable` (code 97), matching the
  Rust table and the engine, and the checked-in `errors.ndjson` manifest gains
  its `manifest/97` row. The new gateway trigger read types
  (`GatewayPendingTriggerRow`, `GatewayTriggerPositionRow`,
  `GatewayTriggerLimbJson`) are exported from the package entry point.

- Adds the typed `SetOracleGuards` multisig action (inner tag 13), proposal
  read decoding, and client-side engine-shape validation. Optional fields stay
  unchanged; zero/unset guards are rejected. Wire-pinned codec/signing vectors
  cover both fields and each field alone (trading-sdk#165).

- Mirrors the `UpdateAuthoritySet` governance arm (inner tag `0x07`,
  exchange#422 / DEC-87): addition/removal of members in one privileged
  authority allowlist (`Oracle`, `CexComposite`, `Relayer`, `Custody`,
  `MarketParams`, `ScheduledOps`). TypeScript decode (`governance-query.ts`)
  and encode (`codec-adapter.ts`) both went through the generic struct path
  already used by `UpdateAdminSignerRegistry`; `add`/`remove` needed one
  addition to the decode-side byte-field allowlist to come back as
  `Uint8Array[]` rather than plain objects. Content-hash golden vectors
  pinned identically in the TypeScript (WASM) and Python (PyO3) suites.
  Closes exchange#472 — the last gateway/SDK gap from the `CancelAllOrdersForAccount`
  kill lever (exchange#467, DEC-151); the gateway side landed in api-gateway#150.

### Deprecated

- TypeScript `queryTriggerStatus()`, `decodeTriggerStatusJson` and the
  `TriggerStatus` type, and Python `trigger_status()`. `GET /v1/triggers/status`
  is deleted upstream: the node dropped it with its activation gates
  (exchange#619, genesis-first) and the gateway drops it in gateway 4.0.0
  (api-gateway#175). Trigger actions are permanently active, so there is
  nothing left to read; once a gateway or node stops serving the route the
  calls fail with the 404 response error. Behaviour is unchanged and they will
  be removed in the next major version. The `proof-integration` scenario
  `src/scenarios/trigger-surfaces.ts` lists `queryTriggerStatus` in its
  required-method list; it must drop it only when that removal release lands,
  not now. Refs #166.

## [5.0.0] — 2026-09-18

npm `@proof-labs/trading-sdk` 5.0.0 (tag `npm-v5.0.0`); the Rust core, PyO3 and
Python packages move to 4.0.0 in the same commit. Compatible engine: the
exchange `dev` merge of standalone events Phase 2 (proof-wire 2.0.0). MAJOR:
the impact-market family is gone from every surface (see the first entry).

- **BREAKING (MAJOR) — proof-wire 2.0.0: the impact-market family is gone and
  every conditional belongs to an event.** The npm package moves to **5.0.0**,
  the Rust core to **4.0.0**, the PyO3 and Python packages to **4.0.0**.
  - Removed: `CreateImpactMarket` (0x0e) and `ResolveImpactMarket` (0x0f) in
    every language, the `ImpactMarketInfo` / `ImpactMarketStatus` types, the
    `CreateImpactMarket` governance arm and batch item, `queryImpactMarkets()`,
    `GatewayReads.impactMarkets()` / `impactMarket(id)`, and error codes 24,
    25 and 31. The retired bytes never decode again.
  - Changed: `MarketKind` conditional and binary payloads carry the event id;
    `EventInfo` gains `attachedConditionals` (`[underlying, cpy, cpn]`
    triples) and its status type is `EventStatus`; `MarketsSnapshot.events`
    replaces `impactMarkets`; `AccountInfo.bindingScenario` entries name
    `eventId`; `CreateEvent` gains a per-book `maxOpenInterest` trailer;
    `queryHistoryResolutions` / `history_resolutions` filter on `eventId` /
    `event_id` and each row names its `eventId` (the indexer's route moved
    with the wire); the raw read surface follows: `reads().events()` /
    `reads().event(id)` replace `impactMarkets()` / `impactMarket(id)`, and
    `reads().historyResolutions` filters on `event_id`.
  - Added: the `AttachConditional` governance arm (inner tag 10) as a
    singleton and as the second `Batch` item, with its own `maxOpenInterest`
    trailer; typed `CreateSubAccount` (0x28), `SubAccountTransfer` (0x29) and
    `ClaimWithdrawalPayout` (0x2e) actions absorbed from wire 1.9.0 and
    1.10.0; error codes 72–76, 82 and 83–96 classified.
    `GatewayReads.events()` / `event(id)` use the gateway's event queries.
  - Conformance vectors regenerated: the family cases leave, the attach,
    batch, create-event oracle-source and new outer-action cases arrive; the
    engine snapshot fixture is `engine-349fa9b.hex`. The wire pin is the
    `v2.0.0` tag.

### Added

- TypeScript 4.2.0 adds gateway-only `queryFinancialState({markets, owners})`:
  one finalized snapshot of selected raw accounts, fee/funding market state,
  fee pool, per-pool insurance and PLP configuration/account. Strict selector,
  tuple, integer, exact-coverage and 2048-total-position validation; five-second
  read deadline, one-MiB response limit and pre-decode nesting/allocation budgets.
  Missing keys remain null. Bootstrap
  baselines and lifetime fee counters are not additional cash. No valuation,
  risk authorization, signing or new mutation; Rust/Python/WASM are unchanged.

- Rust core 3.2.0 adds the optional `gateway` transport: bounded gateway-only
  chain identity, committed oracle permissions, byte-exact externally signed
  submission and hash-matched execution receipts. No signing, nonce allocation,
  automatic retries or operational oracle-health API. Ambiguous submission,
  CheckTx rejection, committed execution and oracle permission remain distinct;
  response bodies, credentials and signed bytes are excluded from diagnostics.
  Existing wire bytes and default codec/WASM dependencies are unchanged.

- Retains current exchange `CreateEvent` governance tag 9 alongside F16 tag 12:
  typed standalone-event proposals and strict proposal-read decoding (not a Batch
  item). Binary market tuples name their event id; conditional perps retain their
  family id. Existing action vectors and tag-8 cancel semantics remain unchanged.

- TypeScript SDK 4.1.0 adds `queryAccountState(ownerHex?)`: finalized raw settled
  balance and six-field positions, independent of oracle valuation. Strict
  owner binding, integer precision and positional schema validation; no equity,
  margin or trading/withdrawal permission is inferred. Rust/Python codecs unchanged.

- TypeScript `queryOraclePriceHistoryPage` reads market-filtered `price_updated`
  history through the gateway, preserving exact prices, opaque cursors,
  cancellation and HTTP errors. Primary and composite updates share the
  upstream event shape; the API does not distinguish their sources.
  `ExchangeClient.queryOraclePriceHistory()` wraps it bound to the client's
  own `gatewayUrl`, matching the trigger-history convention of an exported
  low-level function plus a client method — direct callers no longer have to
  thread a gateway URL themselves.

- Rust native gateway `submit_signed_bytes_with_evidence` adds typed,
  source-qualified per-attempt pre-admission refusal and maintenance evidence,
  plus header-first JSON `retryAfterMs` fallback rounded up without overflow.
  Unknown HTTP/body outcomes retain the local reconciliation hash; no earlier
  attempt is declared absent. `SubmissionOutcome::RejectedBeforeAdmission`
  carries the classified refusal (`()` from the original submission method), so
  a refusal cannot disagree with its outcome. The original method's behaviour,
  TypeScript/Python API and wire bytes are unchanged.
  This additive native API requires a Rust MINOR release when published;
  it authorizes no activation, retry or durable-journal retirement by itself.

- Rust gateway `MarketsSnapshotClient::read_bound_inventory()` binds the
  snapshot's own finalized clock and post-height app hash to the actual Comet
  node identity across the read bracket. A bounded exact-H+1 header lookup
  handles fast chains without comparing pre-H and post-H hashes. Missing or
  mismatched witnesses fail closed; legacy snapshot/status APIs, receipt
  handling, signing and wire bytes are unchanged. This additive API requires
  a Rust MINOR release when published; exact qualified images and unique node
  keys remain prerequisites because the legacy app hash is not a registry root.
  `BoundMarketsSnapshot`, `BoundChainIdentity` and `BoundInventorySnapshot`
  expose read-only getters; only the SDK decoders and `validate_bound_inventory`
  construct them, so a caller cannot forge or alter a validated witness.
  Node identities, app hashes, heights, market ids and micro-USDC amounts on
  this surface are `NodeId`, `AppHash`, `BlockHeight`, `MarketId` and
  `MicroUsdc` rather than bare integers and byte arrays, and receipt reads take
  the existing `TxHash`. Each type carries the check its decoder performed.
  `ChainIdentity` and `CommittedReceipt` have one definition, shared by the
  gateway client and the snapshot client, with `BlockHeight` heights; the
  snapshot reads report `catching_up: false`, having refused a catching-up node.
  `read_bound_inventory()` takes its confirmation-poll schedule from the client:
  `MarketsSnapshotClient::with_confirmation_polling` accepts a
  `ConfirmationPolling { polls, interval }`, defaulting to the previous 8 polls
  250 ms apart, with 64 polls and a five-second interval as the outer ceiling.
  The whole-call deadline still ends the wait.
  `WitnessError` names one fault per variant: an unsupported witness version
  (carrying the version), a malformed witness field, a witness/snapshot height
  disagreement, an out-of-order bracket, an inconsistent anchor height, a
  header answered for the wrong height, an `H + 1` overflow, a clock mismatch,
  an app-hash mismatch, a missing caller-supplied block body, and a height that
  is simply not committed yet.

- Rust gateway `MarketsSnapshotClient::receipt_observation()` distinguishes an
  exact committed receipt from a canonical HTTP 404/500 not-found observation
  naming only the requested hash. Calls and bodies are bounded; other statuses,
  malformed/hashless/conflicting responses and transport failures stay errors.
  Not-found is not non-inclusion, expiry or accepted-price-effect proof. Existing
  `committed_receipt()` and signing/wire contracts are unchanged.
  A single well-formed plaintext `price_updated` event in a code-zero receipt
  is preserved as typed `CommittedPriceUpdate` evidence. Consumers must bind
  it to their retained signed action before inferring a primary-oracle effect;
  composite actions share this event. Missing, duplicate, mixed, malformed or
  unsupported event evidence leaves only the committed receipt, never a proof
  of price acceptance. When a `price_updated` event is present but fails a
  structural check, the observation is `RejectedPriceEvidence` and names the
  reason as a typed `PriceEvidenceRejection`, so a consumer can count or alert
  on evidence it expected to be usable. `MalformedPriceEvent` identifies a
  single `price_updated` event whose attributes cannot be decoded, including
  missing fields, non-string values and duplicate JSON keys. A receipt with
  no identifiable price event, or a non-zero execution code, stays `Committed`.
  No extra HTTP or wire change is introduced.
  `ReceiptObservation::CommittedPriceUpdate` carries a `CommittedPriceUpdate`
  struct with read-only getters that only the receipt classifier constructs.

- `ExchangeClient.reads().oracleHealth()` forwards gateway freshness responses
  for existing Web-UI warnings and order guards, preserving unavailable-feeder
  data, HTTP failures and caller cancellation. Thresholds remain in the frontend.
  ADR 0003 supersedes ADR 0002: every gateway interaction, including oracle
  health and admin calls, goes through the SDK.
- `queryHistoryPositionsPage()` preserves nullable close fields, exact indexer
  timestamps and opaque pagination cursors alongside the existing array API.
- External async Ed25519 signers, per-transaction delivery waits and optional
  DeliverTx `info`, preserving private-key compatibility and signed bytes.
- Multiplexed `/ws` orderbook, trades and account subscriptions with refcounts,
  reconnect authentication and cleanup. Snapshot plus live; no missed-event replay.
- Named gateway responses through `ExchangeClient.reads()` and validated portfolio
  history pages with opaque cursors, micro-USDC values and source provenance.

- Atomic `queryMarketsSnapshot()` through the gateway, with an explicit chain
  pin, complete typed registry decoding and bounded failure handling. The Rust
  `market_snapshot` module shares canonical wire records and adds an optional
  `gateway` feature for the snapshot, committed chain-time and exact-hash receipt
  reads. Unknown or malformed evidence is an error, never an empty inventory or
  proof that a pending transaction failed. No signing or action wire changes.
  The Rust gateway client also submits already-signed bytes once, with bounded
  request/response sizes, exact-hash verdicts and sanitized typed errors; it
  never allocates a nonce or retries an ambiguous submission.
  npm 4.1.0 and Rust core 3.1.0 are additive MINOR changes over current dev;
  unchanged WASM/Python package versions and exchange-wire 1.4.0 pin are retained.
- `ExchangeClient.queryHistoryFills()` — fills-history reads against the
  gateway's history surface, keyset-paged (`HistoryFillsPage` carrying
  `nextCursor`), filterable by market and time window, optional
  `addressHex` override (#91).
- `queryOraclePermissions(market)` reads committed single-dependency policy,
  calendar, activation and frozen verdict state with exact integers. This is not
  operational oracle health (`reads().oracleHealth()`), nor portfolio-wide
  trading authorization.
  npm 3.2 is additive; unchanged Rust/Python packages retain their versions.
- Integrates the reviewed admin-tag-8 mirror and compatibility vectors from
  trading-sdk #106 (`09cf55f`) alongside F16. Cancel-all scoped/unscoped bytes,
  proposal reads, omitted/null scope semantics and content hashes stay pinned.
  The independent tag-7 TypeScript mirror remains tracked in exchange #472.

### Changed

- Ambiguous submissions retain their hash and HTTP diagnostics for reconciliation.

### Fixed

- TypeScript submission treats a fixed, known set of structured, hashless
  HTTP 200/503 gateway refusals as terminal transport errors with the
  original reason, mirroring the Rust core's exact allowlist. Any other
  hashless HTTP 200/503 body — an unrecognized message, in particular —
  still reconciles by transaction hash without resubmission, same as
  before, since an unfamiliar message is not proof the transaction never
  reached the broadcaster.

- Position-history reads decode the indexer's page envelope and `entry_px` /
  `block_time` fields. The array API retains string fields, using empty strings
  for absent close data; the paged API preserves nulls.
- Deposit and withdrawal history use owner-filtered account events through the
  gateway, including direct `deposited` / `withdrawn` events. Results are bounded
  merged event lists, not final withdrawal status;
  ownerless confirmations are absent from the current index. Unknown withdrawal
  debit/refund deltas remain empty because event amounts exclude custody fees.
- Delivery polling accepts omitted zero codes and numeric-string codes only in a
  valid transaction result; malformed reads remain uncertain.
- Timestamp allocation rejects clock-window exhaustion without reusing a nonce.

## [4.0.0] — 2026-09-10

npm `@proof-labs/trading-sdk` only; the Rust crates and the Python package keep
their current versions until their own tags are cut. Compatible engine:
exchange v2.9.0 (exchange-wire 1.4.0, the pinned `6a640c45`). MAJOR for the
npm package because `ConfirmDeposit` payloads gain an unconditional fifth
element (see Changed); everything else in this release is additive.

### Added

- `AdminAction` gains `CancelAllOrdersForAccount` (inner tag `0x08`,
  exchange#467 / DEC-151): the multisig kill lever that cancels every resting
  order of one wallet, optionally confined to one market. Typed on the
  TypeScript side (`{ owner, market? }`), decoded from proposal reads, and
  pinned by two conformance vectors (scoped and unscoped) plus a content-hash
  golden shared with the Python suite. The `exchange-wire` pin moves to the
  merged exchange#471 revision (wire 1.4.0), which also brings 1.3.0's
  `UpdateAuthoritySet` (inner tag `0x07`) and `AuthorityDomain` into the Rust
  and Python surfaces; the TypeScript mirror of tag `0x07` is tracked in
  exchange#472. Additive (MINOR).

- `@proof-labs/trading-sdk/testing` subpath: `registerTestActions()` makes the
  engine-internal `RunLiquidationSweep` (0x11) and `RunFundingTick` (0x12)
  actions encodable for dev-stack harnesses. Not exported from the main entry.
- Operator `SubmitOracleObservation` (`0x2D`) and multisig
  `ConfigureOraclePolicy` (inner tag `0x0C`) bindings, shared Rust codec vectors,
  TypeScript byte-field round trips and typed Python builders. Requires an engine
  built with `exchange-wire >= 1.5.0` and its separately governed oracle activation;
  existing actions retain their bytes. Additive MINOR: npm/core/Python/PyO3 3.1.0,
  WASM binding 2.2.0; unchanged helper crates are not bumped. Relay authentication
  is not cryptographic provider-proof verification. Opaque policy bytes must be
  independently decoded/reviewed before signing; no policy defaults, activation,
  automatic approval or oracle-health read method is introduced (ADR-0002).
  The draft development dependency pins the exact F16 reconciliation commit;
  that exchange branch must be published before clean-checkout SDK CI can resolve
  it. Before release, replace it with the independently reviewed immutable
  exchange revision and rerun all binding/conformance checks. Local validation
  against the feature worktree is not proof that this upstream branch or an
  activated engine artifact has been published. New policy vectors prove only
  the outer wire encoding, not policy validity or permission to activate it.

- **Proposal-lifecycle error codes 54-71** - the multisig-governance error
  family (`ProposalNotFound` ... `InvalidAdminRegistry`) is now mirrored across
  all three bindings from the engine's `ExecError` and the frozen
  `exchange/sdk` reference table. `decodeExecError` / `get_error_name`
  previously returned `null`/unknown for any propose/approve/reject or
  emergency-admin rejection in this range, so Web Admin and governance tooling
  could not name those failures. Decode-only and additive (MINOR): no wire
  change, and the client never constructs these errors, it classifies result
  codes. The `no_code_holes_in_documented_range` gate now covers `1..=71` and
  the `errors.ndjson` conformance manifest pins every new code to its name.
- `AdminAction` gains an `UnpauseBridge` unit variant (inner tag `0x06`), a
  multisig operation that lifts a bridge pause. It carries no fields and
  serializes as the bare string `"UnpauseBridge"` (distinct from the
  `{ Variant: {} }` map form a fieldless struct variant takes), so it is
  additive (MINOR): every pre-existing admin-action payload still decodes
  unchanged. Mirrors engine `exchange-wire` 1.2.0 (exchange#435, DEC-65). New
  conformance vector `propose_admin_action/unpause_bridge` is byte-for-byte the
  engine's frozen wire vector; `decodeAdminAction` renders it on the governance
  read path.
- `ConfirmDeposit` gains a trailing optional `DepositLocator`
  (`{ topIndex, innerIndex? }`) identifying the USDC transfer's instruction
  position within its Solana transaction, so two transfers sharing one Solana
  transaction signature are no longer deduplicated into one credit. Mirrors
  engine `exchange-wire` 1.1.0 (exchange#434). New conformance vectors
  `confirm_deposit/with_locator` and `confirm_deposit/no_locator` pin the bytes.

### Changed

- **BREAKING (npm): the package is now `@proof-labs/trading-sdk`.** The
  npm scope follows the `proof-labs` organisation that owns it on the
  registry; `@proof/trading-sdk` was never published. Consumers that
  install from git rename the dependency key and every import specifier
  (`@proof-labs/trading-sdk`, `@proof-labs/trading-sdk/testing`). The Rust
  crate and the Python package keep their names.

- **BREAKING (MAJOR) — `ConfirmDeposit` payloads gain an unconditional fifth
  element.** The locator is appended as a trailing `nil` even when the caller
  supplies none, so every `ConfirmDeposit` this SDK emits changes from a
  4-element positional array (`94 …`) to a 5-element one (`95 … c0`) — including
  calls whose source code is unchanged. Backward decode holds in one direction
  only: pre-locator bytes still decode on the new code, but a strict 4-field
  `rmp-serde` decoder **rejects** what the new code emits, which
  `exchange-wire`'s own `deposit_locator_is_backward_decodable` test asserts at
  the pinned revision. Per CLAUDE.md ("if it breaks backward decode in either
  direction it is a MAJOR bump") this is a MAJOR bump for every package that
  encodes `ConfirmDeposit` — the same classification this changelog applied to
  the `CreateMarket` open-interest cap, which grew a positional array by one
  unconditional trailing element in exactly the same way.

  Compatible engine: `exchange-core >= 2.6.0` **built against
  `exchange-wire >= 1.1.0`** (exchange#434, rev `2a6d079`). Note `exchange-core`
  reads 2.6.0 both with and without the locator, so it is the `exchange-wire`
  floor — not the `exchange-core` version — that distinguishes an engine which
  accepts these bytes. Pointing this SDK at an engine below that floor fails
  every deposit confirmation, so upgrade the engine first.

- The Python `admin_proposal_content_hash` stub now types `action` as
  `dict[str, object] | str`, and its docstring names the unit-variant form. The
  binding already accepted the bare string at runtime, but the declared type
  rejected it — so a type-checked Python approver could not pass the only
  canonical `UnpauseBridge` shape without suppressing the error.

- Decoding a governance `action` that arrives as a bare string now throws
  unless the string is a known unit variant, matching the allowlist the encode
  direction already used and the fail-closed posture of `decodeAdminAction`. An
  SDK build that does not know an operation must not hand callers a `kind`
  outside the `AdminAction` union for them to render or approve.

- The Rust core's `exchange-wire` pin moves from rev `2a6d079`
  (exchange-wire 1.1.0) to rev `f4feefd3` (exchange-wire 1.2.0, exchange#435),
  which is where `AdminAction::UnpauseBridge` is defined. The wire variant is
  no longer mirrored in this repository — `crates/proof-trading-sdk` re-exports
  it from the shared crate, so the SDK and the engine cannot disagree about it.

### Fixed

- **Python wheel ABI floor pinned to CPython 3.11** (`cp311-abi3`) via the
  `pyo3/abi3-py311` feature in `python/pyproject.toml` and the PyO3 crate,
  instead of bare `abi3`. Bare `abi3` takes the floor from whichever interpreter
  runs the build, so a wheel built under Python 3.14 was tagged `cp314-abi3` and
  would not install on 3.11–3.13 even though `requires-python = ">=3.11"`
  promises them; those users silently fell back to building the sdist, which
  needs a Rust toolchain. CI happened to build on 3.11, so published wheels were
  correct by coincidence rather than by construction (#90). Packaging-only:
  PATCH for the Python distribution, no wire or API change.

## [3.0.0] — 2026-08-24

First published release: this is the first version of any of these packages
to reach npm, crates.io, or PyPI. Earlier entries below describe versions
that were tagged in this changelog only and never published.

The npm, Rust core, PyO3, and Python packages move to **3.0.0**. The MAJOR bump
renumbers `OpenInterestLimitExceeded` from result code 50 to 51 (and repurposes
code 50 to `SlippageExceeded`), which changes the result for any consumer that
switches on the integer code, and adds the public code-51
`OpenInterestLimitExceeded` classification while preserving safe decoding across
a rolling engine upgrade. The WASM crate takes a MINOR bump to **2.1.0** (a new
`admin_proposal_content_hash` export; existing API and wire behaviour
unchanged), the derive crate stays at **1.1.0**, and the unpublished
conformance crate continues to label the v2 vectors as **2.0.0**.

This release also includes the two breaking changes first staged at 2.0.0: the
open-interest-cap wire contract and the cutover of the action codec + signing
onto a WASM build of the Rust core (ADR 0001).

Open-interest cap — every v2 `CreateMarket` wire payload now has one canonical
12-field encoding, including an explicit final `0` for uncapped markets. The npm
input treats omission, null, and explicit zero identically. That changes its
existing uncapped output from 11 to 12 fields and normalizes a decoded legacy
absent tail from `undefined` to `0n`; a v1 gateway/engine cannot be assumed to
accept the new bytes. Frozen v1 `rmp-serde` decoders also reject populated
12-field `CreateMarket` and 21-field `UpdateMarketFees` payloads, and the Rust
wire structs gain source-incompatible fields. The unchanged derive crate stays
at **1.1.0**; the unpublished conformance crate labels the v2 vectors as
**2.0.0**. Compatible engine: `exchange-core >= 2.0.0, < 3.0.0` for the wire as
a whole; the bridge-custody actions added below (`0x22` / `0x23` / `0x24`)
require `exchange-core >= 2.4.0` (the next engine release to declare them,
PR #316 — release C was tagged `v2.3.0` from a cut that predates that wire
surface, and `2.2.0` earlier still) — an earlier engine rejects those
action types.

### Added

- **`SubmissionPending` (Python)** — a new public exception for the gateway
  shape that carries a `txHash` but no engine `code`. The gateway broadcast the
  transaction and could not report its on-chain outcome in time; the tx may
  still commit, so the caller reconciles by `tx_hash` instead of re-submitting.
  Exported from `proof_trading_sdk`.

- **Position-linked stop-loss/take-profit support (W32-10)** — canonical
  `SetPositionTriggers` (`0x25`) and `CancelPositionTriggers` (`0x26`) wire
  actions, governed trigger-market configuration tag `0x05`, delegated-owner
  signing, persistent position-epoch discovery, current trigger/config/status
  reads, and lossless owner/market lifecycle-history reads now ship across the
  Rust, WASM/TypeScript, and Python bindings. Engine-produced golden vectors
  pin both action payloads/envelopes and the administration content hash; all
  JSON-facing `u64` identifiers remain decimal strings or native lossless
  integer types. This additive surface folds into the still-uncut `3.0.0`
  release and requires the coordinated W32-10 engine/gateway contract
  (`exchange-core >= 2.5.0`) before it is advertised as active.
- **Receipt-carrying terminal withdrawal actions `ConfirmWithdrawalReceipt`
  (`0x22`) and `FailWithdrawalReceipt` (`0x23`)** — the operator-multisig
  withdrawal-settlement phase (W28-20). Each carries a
  `BridgeWithdrawalReceipt` (wire mirror of the frozen 327-byte
  `bridge_core::BridgeReceiptV1`, a fixed 16-field record) plus an
  `OperatorReceiptProof` (a signer bitmap and one 64-byte ed25519 signature per
  set bit — `bridge_core::ReceiptProofV1::OperatorEd25519`). The engine verifies
  the operator quorum signed exactly the receipt bytes in consensus, replacing
  the trusted-relayer assertion of the legacy `ConfirmWithdrawal` (`0x0a`) /
  `FailWithdrawal` (`0x0b`). This is **additive and MINOR in nature** — the two
  legacy actions keep their discriminants and still decode byte-for-byte, and
  transactions produced before this change are unaffected. The encoded payloads
  are **byte-identical to the engine's committed golden vectors**
  (`docs/spec/golden-vectors/{confirm,fail}_withdrawal_receipt.hex` on the
  engine branch), proven by the Rust core test
  `codec::tests::w28_20_receipt_action_golden_vectors`, the conformance vectors
  `confirm_withdrawal_receipt/paid` and `fail_withdrawal_receipt/cancelled`, and
  the TypeScript codec round-trip. Mirrors engine PR #316 (+ gateway #100). The
  change folds into this uncut `3.0.0` release; no separate version bump.
- **`AuthorizeWithdrawal` (`0x24`)** — the authorization leg the terminal
  receipts settle against: the operator-quorum-signed 221-byte
  `WithdrawalAuthorizationV1` bytes (`bridge_core` fixed encoding) plus the
  same `OperatorReceiptProof`. The engine requires it recorded before a
  `0x22`/`0x23` receipt can settle. The engine commits no golden `.hex` for
  this action; the byte pin is `crates/spec/golden-vectors/authorize_withdrawal.hex`,
  derived by encoding the fixture with `exchange-core` itself (engine branch
  commit `c32f7d1`, method control-checked against the committed `0x22`
  vector), asserted by the Rust golden test plus the
  `authorize_withdrawal/operator` conformance vector in all three runners.

### Changed

- **BREAKING — the TypeScript `ExecErrorCode.TimestampNonceRejected` (code 21)
  is renamed `InvalidNonce`** (#63), aligning the TS SDK with the engine
  `ExecError` variant and the Rust/Python bindings, which already used that
  name. `decodeExecError(21).name` / `execErrorName(21)` now return
  `"InvalidNonce"`; any TS consumer keying on the old string must update. Code
  21 is now pinned in the `errors` conformance manifest across all three
  bindings (the `MANIFEST_NAME_DIVERGES` carve-out is removed). Folds into this
  uncut `3.0.0` release; no separate version bump.
- **BREAKING — the action codec and signing now run through a WASM build of the
  Rust core** (ADR 0001). `encodeSignedTx` / `signAndEncode` /
  `signEnvelopeFromPayload` / `encodePayloadBytes` / `decodeTx` are byte-identical
  to the exchange engine _by construction_; the ~770-line hand-written TS codec
  is deleted (`codec.ts` is now a thin adapter over the WASM core). Because WASM
  initializes asynchronously, **call `await ready()` once** (exported from the
  package) before any codec/signing call — `ExchangeClient` does this internally
  (`submitTx` / `ready()`); only raw `signAndEncode` / `decodeTx` callers need
  it. Building and testing now require the Rust + `wasm-bindgen` toolchain
  (`npm run build:wasm`). **The wire format is unchanged** — this is an API/build
  break, not a wire break, but the async-init requirement warrants a MAJOR bump.

### Removed

- The hand-written positional MessagePack codec in `src/codec.ts` (~770 lines of
  encode/decode arms + enum/byte helpers) — superseded by the WASM core and
  `src/codec-adapter.ts` (a name/enum translation layer).

### Fixed

- **The Python client no longer reports a rejected submit as a success** (#7).
  `_check_response` handled a fixed set of statuses and then returned the
  response, so any other non-2xx (400, 402, 405–428, 431, 3xx) was treated as a
  successful submit. Every non-2xx now raises: 5xx stays `GatewayError`
  ("retry with backoff"), and a 3xx/4xx raises `TransportError` carrying
  `status_code` — it must not be blind-retried.
- **`submit_action` no longer defaults a missing engine `code` to 0**, and no
  longer mistakes an unresolved broadcast for a rejection (#7). The four
  documented `/exchange` shapes are now dispatched by body, matching the
  contract the TypeScript binding pins in `submitViaGateway`: a structured
  `code` is authoritative; a code-less `{"status": "ok"}` is a legacy CheckTx
  ack and **succeeds**; a code-less body carrying a hash raises
  `SubmissionPending` (reconcile by hash — **not** a rejection, since calling
  it one would make a trader re-place an order that is about to fill); and a
  bare error string recovers its leading `"<code>: "` engine code, falling back
  to 1. Because `_check_response` has already raised for every status >= 300,
  any non-object body reaching this point is a 2xx compatibility error string
  and is classified as an `EngineError`, not a transport failure — a terminal
  rejection reported as transport would invite a pointless resubmit. A body
  that is valid JSON but not an object (a bare string, a list) no longer
  escapes as a raw `AttributeError`, and a non-JSON body no longer propagates a
  raw `JSONDecodeError`.
- **A default-constructed `ExchangeClient()` no longer clobbers env/TOML
  config** (#8). The `config=None` branch passed the falsy constructor defaults
  (`gateway_url=""`, `api_key=""`, `timeout_secs=0`) straight into
  `load_config`, so configured values were ignored and every request ran with
  `httpx.Timeout(0)` and failed instantly. Only truthy overrides are forwarded
  now, restoring the documented precedence (defaults < env < TOML < explicit).
- **`wasm-bindgen` is exact-pinned (`=0.2.126`)** so `npm run build:wasm` (and
  the `pretest` / `build` / `prepare` scripts that depend on it) cannot break
  when a new `0.2.x` release ships: the wasm-bindgen CLI hard-errors on any
  version mismatch with the crate, and with `Cargo.lock` gitignored a caret
  range let every machine float independently of the installed CLI (#58).
  Install the matching CLI with `cargo install wasm-bindgen-cli --version
0.2.126`; CI already resolves the CLI version from the crate graph.
- **A failed WASM init no longer stays cached.** `ready()` used to memoize the
  first instantiation attempt permanently, so a transient failure (e.g. one
  dropped `.wasm` fetch in a browser) made every later `ready()` — and every
  `ExchangeClient` submit — replay the same rejection until page reload. A
  failed attempt is now cleared and the next call retries instantiation.
- **The codec adapter rejects unknown enum values loudly, by field name.** An
  out-of-range numeric enum on encode (`side: 99`) or an unknown variant name
  on decode used to cross the WASM boundary as `undefined` and surface as
  serde's unrelated-looking `invalid type: unit value`; both directions now
  throw e.g. `unknown side enum value: 99` at the adapter.
- **Byte fields decode by name, not by array-shape guess.** The adapter's
  decode direction converted any non-empty all-numbers array to `Uint8Array`,
  which would silently truncate the first future numeric-list wire field; byte
  fields are now an explicit name set (`owner`, `signer`, `agentPubkey`,
  `primaryOracleSigner`, `solanaDestination`, `solanaTxSig`), an empty byte
  field decodes as an empty `Uint8Array` (previously `[]`), and non-u8 content
  in a byte field throws.
- **`peekActionType()` no longer leaks unknown action-type bytes as
  `ActionTypeValue`** (#56). It now returns `null` for an action-type slot
  this SDK build does not know — an unassigned byte, a newer engine's wire
  type under an older SDK, or a non-numeric msgpack value — matching its
  declared return type. Previously the raw slot value was cast through
  unvalidated, so code trusting the type to imply membership (e.g. indexing
  a `Record<ActionTypeValue, …>`) hit `undefined` at runtime. Callers that
  need the raw byte of an unknown envelope should decode it themselves.
- **Documented price unit corrected: order prices are `u64` micro-USDC (6 dp),
  not cents.** `PlaceOrder.price` and every other wire price field (oracle,
  composite, execution, mark, entry, orderbook, amend) are micro-USDC — the unit
  the engine's `notional_micro` margin math actually consumes — but the SDK docs
  and examples described them as "cents (2 dp)", **off by 10,000×**. Anyone who
  followed the docs mispriced orders by that factor. No wire or logic change (the
  SDK passes the `u64` through unchanged); corrects `types.ts` JSDoc, CLAUDE.md,
  AGENTS.md, and `examples/connect-and-trade.ts`. The gateway `openapi.yaml` and
  some `exchange/docs` still say "cents" for order prices — tracked for the
  platform team to reconcile.

- **`UpdateMarketFees.markSourceMode` was encoded as a bare integer** instead of
  its enum variant name (`"OracleOnly"` / `"Median"`), the form the engine's
  `rmp-serde` (and the gateway's signature re-encoding) produce. A
  `markSourceMode` update signed by the SDK therefore disagreed with the
  gateway's canonical payload and was **rejected at signature verification**. No
  conformance vector exercised it, so it went undetected (surfaced by the WASM
  differential test). Encode now emits the variant name; decode still accepts
  the legacy integer form for back-compat. A regression test pins both.
- TypeScript now emits the canonical 12-field `CreateMarket` for omitted, null,
  zero, and non-zero caps, matching the v2 Rust core and gateway re-encoder. It
  also rejects negative/out-of-u64 non-null cap values before encoding.
- Python market reads decode `MarketConfig.max_open_interest` from slot 24.
- Rust `Event::MarketConfigUpdated` now matches the engine's complete event
  shape, including `im_bps`, `mm_bps`, and `max_open_interest`.
- Rolling-upgrade error-code classification across Rust, TypeScript, and
  Python. Upgraded engines use code 50 for `SlippageExceeded` and the new code
  51 for `OpenInterestLimitExceeded`; code 51 decodes directly without a log.
  Legacy code-50 open-interest rejects remain recognizable from their
  canonical DeliverTx prefix, while absent or unknown code-50 logs resolve to
  `AmbiguousCode50` rather than guessing.
- The public Rust `ExecError` mirror now includes `SlippageExceeded` with code
  50, so constructed Rust errors, the error-kind manifest, and the live engine
  agree on both sides of the 50/51 split.

### Added

- **Admin-actions v2 mirrors: `CreateImpactMarket` + `Batch` proposals**
  (engine Proof-labs/exchange#334) — the engine's two new `AdminAction` arms
  land in every SDK surface: tag 3 `CreateImpactMarket` and tag 4 `Batch`, a
  **closed, non-recursive** list of 2–4 market-creation items
  (`AdminBatchItem` ∈ {`CreateMarket`, `CreateImpactMarket`}) executed
  atomically on chain. Implemented once in the Rust core and inherited by the
  WASM (TS) and PyO3 (Python) bridges; the TypeScript surface adds the union
  arms, the read-model decoders (impact payload with its three
  `serde(default)` trailers, oracle source, batch items — each failing closed
  on unknown variants), a kind→tag **table** replacing the previous two-arm
  ternary, and `Batch` recursion in the codec adapter. The engine's v2 golden
  content hashes and frozen canonical wire bytes are pinned byte-for-byte in
  all three languages, and a `propose_admin_action/batch_perp_plus_impact`
  conformance vector asserts the batch bytes cross-language.
  - **Source compatibility:** widening the `AdminAction` union is a
    source-level break for TypeScript consumers that switch exhaustively over
    `action.kind` (an exhaustiveness check stops compiling until the new arms
    are handled — which is the point: an approving client must decide what it
    renders). The **wire** is backward compatible: every pre-existing payload
    encodes byte-identically, and the new tags never appear unless a client
    builds them.
  - **Versioning:** rides this release's already-staged bumps — npm / Rust
    core / PyO3 / Python at **3.0.0**, WASM crate at **2.1.0** (new enum arms
    accepted by existing exports; no new API), derive crate unchanged at
    **1.1.0**, conformance vectors still labeled **2.0.0** (one additive
    case). No further bump beyond what this release already declares.
  - **Compatible engine / activation ordering:** building or hashing the new
    arms requires an engine with admin-actions v2 (exchange#334;
    `exchange-core >= 2.3.0` — release C, tag `v2.3.0`; the earlier "2.2"
    claim here was wrong, that release predates #334). Order of operations
    matters: this SDK (and the
    clients consuming it — Web Admin, signer-cli) must be **deployed before**
    the engine's `UPGRADE_HEIGHT_ADMIN_ACTIONS_V2` is pinned at release-tag
    time. The proposals read fails closed on unknown action variants, so a v2
    proposal reaching a pre-v2 strict client blanks its proposals page — the
    rollout-ordering precondition in WebAdmin Specs §11.4. Against older
    engines the new surface is inert: decoders tolerate the shorter legacy
    impact-market tuples (12/13 slots), and the v2 tags simply never occur.
- `ExchangeClient.queryImpactMarkets()` — impact-market families via the
  gateway's public read (`GET /v1/impact_markets`). Strict, fail-closed
  decoding in the same posture as the governance reads: missing encoded-data
  envelope, non-list payloads, out-of-range integers, malformed text fields,
  unknown status/outcome/oracle variants, and tuple lengths outside the
  supported 12–15 range are refusals, never partial renders. The three
  incrementally-shipped trailers ([12] `oracleSource` BE-54, [13]
  `description` / [14] `rules` admin-actions v2) decode when present and stay
  `undefined` on older gateways so callers can tell "not served" from
  "empty"; decoders are pinned against engine-serialized golden bytes for the
  current 15-slot and both legacy shapes.
- **Admin-multisig governance action mirrors (W30-11)** — the engine's four
  governance wire actions land in every SDK surface: `ProposeAdminAction`
  (0x1E), `ApproveAdminAction` (0x1F), `RejectAdminAction` (0x20), and the
  single-signer `EmergencyAdminAction` (0x21), with the `AdminAction` /
  `EmergencyAction` inner enums. Implemented once in the Rust core
  (`governance.rs` + `impl_action_encoding!`), inherited by the WASM (TS) and
  PyO3 (Python) bridges by construction; the TypeScript surface adds the typed
  interfaces, the `GovernanceAction` union arm, and the externally-tagged enum
  mapping in the codec adapter. The engine's §2.4 domain-separated proposal
  content hash (`admin_proposal_content_hash`) is reproduced in Rust, pinned
  byte-for-byte against the engine's golden vectors, and exported through the
  WASM and PyO3 bridges (`adminProposalContentHash` on npm,
  `admin_proposal_content_hash` in Python) so an approving client verifies a
  server-supplied hash locally instead of trusting it; the governance codec
  vectors are asserted cross-language. Purely **additive** wire change — every
  pre-existing payload encodes and decodes unchanged (MINOR-class; it ships
  inside this release's already-MAJOR bump). The new action types require an
  engine that knows them: `exchange-core >= 2.1.0`.
- `ExchangeClient.queryProposals()` and
  `ExchangeClient.queryAdminSignerRegistry()` — governance reads via the
  gateway proxies (`/v1/proposals`, `/v1/admin/signer-registry`). An absent
  registry decodes as `null`, meaning admin multisig is **inactive**
  (fail-closed) — deliberately distinct from an empty roster. Their typed
  decoders reject missing envelopes, trailing tuple fields, out-of-range
  integers, and action-tag mismatches instead of partially rendering
  malformed or newer governance state.
- **Governance error codes 52 (`AdminGovernanceInactive`) and 53
  (`NotAdminSigner`)** are mirrored from the consensus contract (exchange #282
  / `ddad45b`) into all three error tables (Rust, TypeScript, Python) and
  pinned by the errors conformance manifest. Previously
  `decodeExecError(52/53)` returned `null`, so a live admin-multisig rejection
  decoded as unknown (#60). Purely additive — no existing code changes
  meaning.
- `errors` conformance-vector family (`conformance/errors.ndjson`) pinning the
  ExecError code→name classification across the Rust, TypeScript, and Python
  SDKs. A bare code pins the numeric `ERROR_KINDS` manifest name (including
  `50 → SlippageExceeded` and `51 → OpenInterestLimitExceeded`, the split that
  the pre-#55 SDK would have failed); a code plus canonical DeliverTx log pins
  the log-aware decoder (transitional code-50 slippage/open-interest cases →
  `AmbiguousCode50` without a recognized log). Generated from the Rust core and
  asserted by all three runners. Every code is pinned, including 21 — the TS
  SDK was aligned to the engine name `InvalidNonce` (see Changed), removing the
  earlier carve-out.
- **`ExchangeClient.submitSignedTx(txBytes)` / `submitSignedTxCommit(txBytes)`**
  — public submission of **externally signed** wire bytes (built via
  `signingMessage()` → external signature → `encodeSignedTx()`), for callers
  that never load a private key into the client: hardware/CLI signers and the
  Web Admin's multisig propose/approve flows. Pure byte-exact transport — the
  bytes are never decoded or re-encoded, so what was signed is exactly what
  the gateway receives (and action types newer than this SDK build still
  submit). `submitSignedTx` routes and reconciles identically to `submitTx`
  (gateway by default, same hash-only background verification);
  `submitSignedTxCommit` shares `submitTxCommit`'s finality logic and returns
  the final chain verdict scoped to the call — added after adversarial review
  flagged that without it, external signers had no deterministic commit path
  under degraded-gateway responses (hash-only ambiguous, legacy CheckTx-only
  ack). Previously the only submission paths required `setPrivateKey`,
  forcing external-signer apps toward hand-rolled `POST /exchange` calls. No
  wire change.
- Aggregate open-interest cap support across Rust, TypeScript, and Python:
  `CreateMarket.maxOpenInterest` is an optional/nullable input normalized to
  an explicit zero tail when uncapped,
  `UpdateMarketFees.maxOpenInterest` occupies the engine's trailing slot 20,
  and `MarketConfig.maxOpenInterest` decodes from slot 24. Legacy 11-field
  `CreateMarket` payloads still decode as uncapped, but every new encoding is
  the canonical 12-field form and decodes the cap as `0` / `0n`.
- **`decodeSigningMessage()` + `DecodedSigningMessage`** — decode a v3
  signing preimage (the exact `signingMessage()` output an external signer
  signs) back into chain id, action type + name, seq, and the decoded
  action, so signer-side tools can show a human WHAT they are about to sign
  on a trust base independent of whoever built the bytes (the Web Admin
  signer CLI is the first consumer; any future hardware-signer tool needs
  the same). Structurally-invalid input (short, wrong domain prefix) throws;
  an unknown action-type byte or undecodable payload degrades honestly to
  `action: null` + `decodeError` with the envelope fields still parsed —
  newer wire actions than the SDK build must never look like structural
  rejections. `DOMAIN_PREFIX` is now exported alongside `ENVELOPE_VERSION`.
  Decode-only; no wire change.
- Rust exports a `Milliseconds` alias for every millisecond timestamp/duration
  wire field and `UpdateMarketFees::new(market, signer)` for concise no-op
  defaults; the alias remains source- and wire-identical to `u64`.
- **`ExecErrorCode` enum** export (#29) — branch on
  `code === ExecErrorCode.InsufficientMargin` instead of a bare `12`; kept in
  agreement with the decode table by a test.
- **`ENVELOPE_VERSION` constant** export (#32) — the wire envelope version byte
  (`2`), replacing the bare literal in the encoders/decoder. Documented as
  distinct from the `"ProofExchange-v3"` signing domain prefix.

### Changed

- **Gateway submissions consume the synchronous on-chain result** (#50) when
  available, so `submitTxCommit` no longer repeats a `/v1/tx/{hash}` poll and
  `submitTx` no longer starts a redundant background verifier. Hash-only error
  responses remain ambiguous and are still reconciled; pre-upgrade gateway
  acknowledgements retain the existing polling behavior.
- `UpdateMarketFees` now includes the engine's existing `imBps` and `mmBps`
  tail slots before `maxOpenInterest`, preventing the OI cap from being
  misinterpreted as a margin-ratio update.
- **`TxResult` gains `ok`, `outcome`, and `error`** (#29; additive — `code` /
  `hash` / `height` / `log` / `events` and existing `result.code === 0` checks
  are unchanged). `ok` is a boolean discriminant; `outcome` is
  `"ok" | "engine" | "transport" | "timeout"`; `error` is the auto-decoded
  `ExecErrorInfo` (null off the engine path). Transport/timeout failures are
  tagged via `outcome` so their synthesized HTTP `code` is not mistaken for an
  engine `ExecError`.
- **`hexToBytes` now throws on malformed input** (#32) — an odd number of digits
  or a non-hex character raises instead of silently zero-filling (`parseInt` →
  `NaN` → `0`), preventing silent corruption of a key/address/signature field.

- **WASM core crate (`crates/proof-trading-sdk-wasm`)** — a `wasm-bindgen`
  binding over the Rust core's `encode_payload_dyn` / `decode_payload_dyn` and
  Ed25519 signing, the JS/WASM sibling of the PyO3 crate. Lets the TypeScript
  codec move to bytes that are identical to the exchange engine _by
  construction_ (see `docs/adr/0001-wasm-core-vs-parallel-types.md`). Built with
  `npm run build:wasm` (Rust + `wasm-bindgen` toolchain); a differential test
  (`src/wasm-codec.test.ts`) proves the WASM reproduces every
  `conformance/codec.ndjson` vector byte-for-byte, including full-`u64`
  precision via BigInt. No wire or TS-API change: this lands the crate alongside
  the existing hand-written codec (both coexist); wiring the TS codec to call it
  is the next step.
- **WASM-backed codec path landed alongside the legacy TS codec** (coexist +
  differential; ADR 0001). A lazy loader (`src/wasm-loader.ts` — `ready()` /
  `getWasm()`) and a TS↔WASM field adapter (`src/codec-adapter.ts`) route the TS
  `Action` shape through the Rust core's `encode_payload`. A differential test
  (`src/codec-adapter.test.ts`) proves the WASM path reproduces the legacy
  encode bytes for representative and complex actions (nested `FeeTier`,
  `EventOracleSource` variants, `legs` arrays, enum fields). Not yet wired into
  the public API — the cutover (routing `codec.ts` through WASM, decode, and
  deleting the hand-written arms) follows.

### Notes

- The differential test surfaced a **latent bug in the hand-written TS codec**
  that no conformance vector covers: `UpdateMarketFees.markSourceMode` is encoded
  as the integer variant index, but the authoritative core (and the Python
  binding) encode it as the enum _name_ — so a legacy-signed `markSourceMode`
  update would fail the gateway's signature check. The WASM path is correct; the
  cutover fixes it. (Operator-only action; narrow blast radius.)

- **Convenience action builders on `ExchangeClient`** — `placeOrder`,
  `marketOrder`, `cancelOrder`, `cancelClientOrder`, `cancelAllOrders`,
  `closePosition` — that fill `owner` from the loaded signer key and wrap
  `submitTx`, so callers stop hand-writing `{ type, data: { owner, … } }`
  literals. Raw `submitTx` / `submitTxCommit` remain for power users.

## [1.1.0]

Additive wire change — **MINOR**. Transactions produced before this release
still decode unchanged; the previous SDK still accepts everything this one
emits (the new action is a new `action_type` byte, and the new
`UpdateMarketFees` tail fields are trailing optionals). Golden vectors
re-diffed; a decode test pins that a pre-change composite payload (no trailing
`publish_time_ms`) still round-trips. Compatible engine: `exchange-core >=
1.1.0, < 2.0.0` (BE-31 composite-median wire).

### Added

- **Operator action `OracleUpdateComposite` (0x14)** across all three bindings
  (Rust crate, TypeScript, Python) — submits a composite-CEX price, BE-31
  Phase B's third mark-price-median source. Gated by a **separate** engine
  feeder allowlist (distinct trust domain from `OracleUpdate`); not a trading
  action. Typed builders carry operator-only docs.
- **Operator/trader segregation in the TS surface:** `Action` is now
  `TraderAction | OperatorAction`; trading integrations can narrow to
  `TraderAction` to keep operator actions out of autocomplete. Purely additive
  — `Action`, `submitTx`, and every existing variant are unchanged.
- `UpdateMarketFees` multi-source-mark tunables (`markSourceMode`,
  `maxMarkSpreadBps`, `cexCompositeStalenessMs`) are now exercised end-to-end
  and covered by conformance.
- Conformance vectors for `OracleUpdateComposite` (full + serde-default-tail
  cases) generated by `crates/spec` and asserted by the Rust, TS, and Python
  runners.

## [1.0.0]

First stable release. Adopts semver-only pinning (off the `0.x` track, so only a
MAJOR difference is wire-incompatible — see CLAUDE.md → "Versioning & wire-format
compatibility"). The **wire format is unchanged** from `0.1.0` (envelope v2,
`ProofExchange-v3` signing domain, 32-byte `chain_id` binding); the MAJOR is
justified by the breaking public-API changes below, not a wire bump.

Compatible engine: `exchange-core >= 1.0.0, < 2.0.0`. The SDK MAJOR tracks the
engine wire MAJOR.

This entry recovers history that accumulated under `[0.1.0]` but went
unrecorded; future releases keep `[Unreleased]` current per-PR instead.

### Added

- Gateway-native streaming feed replacing the direct CometBFT WebSocket, with
  Python/TypeScript parity.
- Single-gateway-URL model: all reads, chain status/blocks, tx-status polling,
  the chain-id bootstrap, and the WebSocket now route through the gateway;
  endpoint config consolidated onto one `gatewayUrl`.
- Python/PyO3 SDK: dedicated action builders for all core action types, plus
  query methods (health, ticker, orderbook, ADL queue, status, blocks,
  history), and an ergonomics pass (StrEnum, hex helpers, default account
  owner).
- TypeScript queries: `queryOpenOrders`, `queryBalance`, `queryEquity`, and
  restored `queryTicker` / `queryAdlQueue` (+ `adl_queue` decode).
- Conformance suite wires every core action type and exports
  `signEnvelopeFromPayload` / `encodePayloadBytes`; codec golden-vector tests
  unskipped.
- Engine parity across all bindings: `CreateMarket` fields and
  `AtomicBasketOrder`.

### Changed

- `ExchangeClient` throws typed errors on API failures instead of silently
  returning `[]` / `null`.
- Owner-scoped reads route via `POST /info`; chain reads via `/v1/*`.

### Removed

- **Breaking:** internal engine abstractions pruned from the public TS, Rust,
  and Python SDK API surface.

### Fixed

- Hardened `/info` decode (Python) and owner-bytes coercion (TS).
- Correct msgpack envelope decode for `markets()` / `orderbook()` (Python).
- E2E suite adapted to the testnet gateway.

### Security

- Secret/leak fixes; removed leaking internal abstractions from the public
  surface; CVE fix and audit gates wired into CI.

## [0.1.0]

Initial public release.

- TypeScript client: Ed25519 signing, MessagePack codec, timestamp-nonce
  allocation, and CometBFT/gateway submission helpers.
- Python package (`proof-trading-sdk`): PyO3 bindings over the shared Rust core
  for signing and codec, with a native HTTP/WebSocket gateway client.
- Wire envelope v2 with the `ProofExchange-v3` signing domain and 32-byte
  `chain_id` binding.

[Unreleased]: https://github.com/Proof-labs/trading-sdk/compare/npm-v18.0.0...HEAD
[18.0.0]: https://github.com/Proof-labs/trading-sdk/compare/npm-v17.1.0...npm-v18.0.0
[17.1.0]: https://github.com/Proof-labs/trading-sdk/compare/npm-v17.0.0...npm-v17.1.0
[13.2.0]: https://github.com/Proof-labs/trading-sdk/compare/npm-v13.1.0...npm-v13.2.0
[13.1.0]: https://github.com/Proof-labs/trading-sdk/compare/npm-v13.0.0...npm-v13.1.0
[13.0.0]: https://github.com/Proof-labs/trading-sdk/compare/npm-v12.1.0...npm-v13.0.0
[12.1.0]: https://github.com/Proof-labs/trading-sdk/compare/npm-v12.0.0...npm-v12.1.0
[12.0.0]: https://github.com/Proof-labs/trading-sdk/compare/npm-v11.0.0...npm-v12.0.0
[11.0.0]: https://github.com/Proof-labs/trading-sdk/compare/npm-v10.1.0...npm-v11.0.0
[10.1.0]: https://github.com/Proof-labs/trading-sdk/compare/npm-v10.0.0...npm-v10.1.0
[10.0.0]: https://github.com/Proof-labs/trading-sdk/compare/npm-v9.2.0...npm-v10.0.0
[9.2.0]: https://github.com/Proof-labs/trading-sdk/compare/npm-v9.1.0...npm-v9.2.0
[9.1.0]: https://github.com/Proof-labs/trading-sdk/compare/npm-v9.0.0...npm-v9.1.0
[9.0.0]: https://github.com/Proof-labs/trading-sdk/compare/npm-v8.1.0...npm-v9.0.0
[8.1.0]: https://github.com/Proof-labs/trading-sdk/compare/npm-v8.0.0...npm-v8.1.0
[8.0.0]: https://github.com/Proof-labs/trading-sdk/compare/npm-v7.3.0...npm-v8.0.0
[7.3.0]: https://github.com/Proof-labs/trading-sdk/compare/npm-v7.2.0...npm-v7.3.0
[7.2.0]: https://github.com/Proof-labs/trading-sdk/compare/npm-v7.1.0...npm-v7.2.0
[7.1.0]: https://github.com/Proof-labs/trading-sdk/compare/npm-v7.0.0...npm-v7.1.0
[7.0.0]: https://github.com/Proof-labs/trading-sdk/compare/npm-v6.4.0...npm-v7.0.0
[5.1.0]: https://github.com/Proof-labs/trading-sdk/compare/npm-v5.0.0...npm-v5.1.0
[5.0.0]: https://github.com/Proof-labs/trading-sdk/compare/npm-v4.0.0...npm-v5.0.0
[4.0.0]: https://github.com/Proof-labs/trading-sdk/compare/npm-v3.0.0...npm-v4.0.0
[3.0.0]: https://github.com/Proof-labs/trading-sdk/releases/tag/npm-v3.0.0
[1.1.0]: https://github.com/Proof-labs/trading-sdk/compare/v1.0.0...v1.1.0
[1.0.0]: https://github.com/Proof-labs/trading-sdk/compare/v0.1.0...v1.0.0
[0.1.0]: https://github.com/Proof-labs/trading-sdk/releases/tag/v0.1.0
