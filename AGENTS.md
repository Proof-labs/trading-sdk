# Proof-labs working agreement (any AI agent)

Tool-agnostic agent instructions, synced from `Proof-labs/.github` (`templates/agent-config/AGENTS.md`). Read by Aider, Codex CLI, Continue, Cursor (newer), and any agent that follows the AGENTS.md convention. Claude Code reads it through `CLAUDE.md`, which imports this file, so this is the only copy of the policy.

<!-- ===== org-policy (synced, do not edit by hand) ===== -->

## Branching policy (hard-enforced where possible)

Before any code edit:

1. Ask the user: **"Which GitHub issue is this work for?"** Work runs through an issue: a Task or Bug, or a `Phase N:` sub-issue under a Feature's tracker issue (`Proof-labs/ProofOfBrain` → `workflows/feature-workflow-on-github-issues.md`). If the user already named one, don't ask again. If there is none, offer to open one; routine work such as a CI fix or an ops task may go without.
2. Read the issue (`gh issue view <N> -R Proof-labs/<repo>`) before editing; for a Feature's sub-issue, also its tracker and the spec it links.
3. Create a branch:
   - **With an issue (preferred):** `GH<issue>/<type>/<slug>` (e.g. `GH98/fix/oracle-source-vectors`), where `<type>` ∈ `chore`, `feat`, `fix`, `docs`, `hotfix`, `infra`, `refactor`.
   - **No issue, small change:** `<type>/<slug>`.
   - `W##-NN/<slug>` board-card branches are still accepted until the register and board machinery retire, but no new board cards are made.
4. Confirm scope with the user before editing.

In Claude Code, the `PreToolUse` hook at `.claude/hooks/pre-tool-use.sh` rejects `Edit` / `Write` / `NotebookEdit` calls until the current branch matches the convention (writes to the plan file in plan mode are exempt). Don't try to bypass, fix the branch.

`main`, `dev`, `develop`, `master` (any case) are blocked for direct edits (org-wide ruleset).

## Pull-request policy

When you open a pull request, fill the **Issue** section of the PR body:

1. `Closes #<issue>` when the PR finishes the issue, `Part of #<issue>` when it is one step of it (another repository: `Part of Proof-labs/<repo>#<issue>`, closed by hand after merge, because a cross-repository reference is not closed on merge). Use the issue from the branch name or the conversation; ask "which GitHub issue?" only if neither gives one.
2. A PR stacked on another PR reuses that PR's issue.
3. Tick **No issue, small change** only for routine work such as a CI fix or an ops task. It is counted as its own share, so don't use it for feature work.

Promotions (`dev` → `main`), back-merges, dependency bumps and reverts need nothing. From the terminal you can use the helper `bash .github/open-pr.sh`, which asks for the issue and then runs `gh pr create`. The `issue link` check is **advisory only and never blocks a merge**. Use `dev` as the integration branch; `develop` and `master` are blocked org-wide via ruleset.

## Linked GitHub issues and labels

Work on a GitHub issue names it in both places: the branch leads with `GH<issue>/` and the
PR body carries `Closes #<issue>` or `Part of #<issue>` (see the policies above).

**A pull request inherits the labels of the issue it closes.** In particular, a PR that
closes a `critical` issue is itself `critical`: the label records the change's blast radius,
and the closing keyword in the PR body is the signal (`close[sd]` / `fix(es|ed)` /
`resolve[sd]`, optional colon, comma lists, same-repo refs; cross-repo refs are ignored).
Labels are additive: the workflow only adds them, and a label is removed only with the
user's explicit authorisation. A GitHub API error fails the run rather than mislabeling
silently. The org ships this as a copyable GitHub Actions workflow:
`.github/workflows/label.yml` with `.github/scripts/label_rules.sh` and its self-test;
`.github/label-rules.json` is an optional per-repo list of path-based label categories.
`scripts/sync-agent-config.sh` in `Proof-labs/.github` distributes them.

## Filing an issue — type, Kind, priority, release

Whoever opens an issue sets its values, person or agent. The rules are in
`Proof-labs/ProofOfBrain` → `workflows/issue-severity-and-priority.md`; in short:

- **Type:** `Task`, `Bug` or `Feature`. A Feature is a tracker for work with an approved
  spec (`workflows/feature-workflow-on-github-issues.md`); its Task sub-issues are titled
  `Phase N: …`.
- **Kind** (issue field): for a Task, `Refactor`, `Test`, `Chore` (documentation too),
  `Infrastructure`, `Performance` or `Process Improvement`; for a Bug, `Bug` or `Incident`.
  A Feature has no Kind.
- **Priority** (issue field): every issue. For a Task or Feature, set it directly.
- **A Bug only** also carries:
  - **Severity** (issue field): anything that can lose, create, lock or misdirect money, or
    opens a security hole, is **Critical**, with no lowering for DevNet, a small amount or
    insider access. Otherwise Low = small user impact; Critical = broken, significant impact,
    no work-around; High = broken, significant impact, with a work-around; Medium = the rest.
  - **Likelihood** (issue field): High = normal use, or anyone can trigger it on purpose;
    Medium = specific but realistic conditions; Low = rare conditions nobody controls.
  - **Priority** = Severity × Likelihood from the grid in that note.
  - **Environment** (issue field): where it was found — `DevNet` for now.
  - **Milestone:** the launch phase it must be fixed by (`Private Alpha`, …); every
    repository has the same milestone names.
  - **Incident severity** (issue field, `P1` to `P4`) when its Kind is `Incident`, in place of
    Severity and Likelihood. Its Priority is read from it: P1 Urgent, P2 High, P3 Medium, P4 Low.

  State the reason for the Severity and Likelihood in one sentence in the issue body.
- **Never set fake bug values on a Task or Feature.** A milestone is optional outside Bugs
  and launch trackers.
- **Parent:** the `Feature` issue it belongs to, as a sub-issue; a Private Alpha blocker that
  belongs to no feature goes under `Proof-labs/ProofOfBrain#950` (Misc — Private Alpha).

The code owner corrects the values on the issue if they disagree. The `critical`, `high`,
`alpha-blocker` and `post-alpha` labels stay alongside the fields until the first release is
cut from the milestone search; where a label and the fields disagree, the fields win, so
correct or remove the label. The `issue triage` workflow labels an issue `needs-triage` and
comments with exactly what is missing until its values are set.

## Pull-request queue discipline

- **Draft means the author is not requesting review yet.** It doesn't mean the PR can't be reviewed, only that the author likely knows it is incomplete, so a review of a draft is advisory. When asked to review every PR that requests your review, treat drafts separately and leave them out.
- **Pending decisions block merge, not review.** If merging requires a product, economic, organisational, or release decision, cite its `DEC-N` rows from `Proof-labs/ProofOfBrain` → `delivery/decision-register.md`. Review and discuss the proposal in the PR; the authorised decision owner records the outcome in the register. Do not merge until every cited row is Decided.
- **Re-scan at PR time.** Re-read the full branch diff and fill the **Decisions** section: no decision required, routine engineering decisions made (with a real list), or decisions needing authority (with register rows). The PR-creation hook validates this declaration, not decision status. New register rows stopped on 2026-12-03 (phase 1 of retiring the register): a product decision goes in the Feature's spec, in its *Decisions* section, and a workflow agreement in its `workflows/` note in ProofOfBrain. Cite only rows that already exist. `/dec`, `.github/new-decision-row.py` and `open-pr.sh --new-decision` are disabled.
- **Merge check.** `Decision rows` fails for missing or undecided cited rows, an unreadable register, or a checked “Needs authority” declaration without rows. It does not change draft status. Require `decision-rows / validate` in branch protection for enforcement; after the register changes, re-run the check before merging.

## Scope, commits and history

Avoid mixing concerns. If a feature needs a fix, the fix can be a separate PR in a stack;
`gh stack` manages one (the official extension, `gh extension install github/gh-stack`).
Bundling the fix into the same PR is also fine, but tell the user the trade-offs: a large
PR takes longer to review, is harder to review by hand, and can block a large body of work.

Use Conventional Commits: `feat`, `fix`, `refactor`, `style`, `chore`, `docs`, `test`, and
`perf` or `opt` for optimisation work. The commits are a log of atomic changes to the code
base, so every commit must compile.

To update a branch, prefer a rebase when the changes are simple, and merge only when a
rebase would take much longer. Avoid squash merges where possible, because they destroy the
record of changes. If the commits are much smaller than they need to be, group them into
logical changes with a local interactive rebase instead of a blanket squash. Full rule:
`Proof-labs/.github` → `CONTRIBUTING.md`.

## Binary artifacts and large files (never commit)

Never stage or commit any file **at or over 1 MiB** into a Proof repo: video, audio,
images, archives, design exports, model weights, datasets. Blobs that reach `dev` or
`main` are permanent: the org ruleset forbids force-pushing protected branches, so the
payload bloats every future clone forever.

- **Small assets referenced from docs (under 1 MiB) are fine**. The vault convention
  deliberately allows images and PDFs next to their notes.
- **Larger assets** go through **Git LFS** (`git lfs track '<pattern>'`, commit
  `.gitattributes`, then add the file; LFS pointers pass every check) or are hosted
  externally and referenced by URL.
- **Already staged?** `git rm --cached <file>` (amend if not yet pushed). Never push
  first and clean up later. Removing a pushed blob needs a history rewrite.
- Enforcement: the Claude Code `pre-tool-use` hook blocks oversized `git add`; the
  `No large binaries` CI check (opt-in per repo) enforces the same threshold on PRs.

## Writing

Prose you write into a repository follows the unslop rules in `.claude/skills/unslop/SKILL.md`: docs, READMEs, code comments, doc comments, commit messages and pull-request descriptions. The rules fix what makes text hard to read. They are not meant to disguise text a model wrote. Claude Code loads the file through `CLAUDE.md`. Other agents have to open it before they write.

Apply the rules to the lines you add or rewrite. Leave existing text alone unless the task is to rewrite it, and never rewrite another person's text without being asked.

## Authorship

Never add Claude or any other AI assistant as `Co-Authored-By` on commits, and never add a "Generated with" footer to commits or pull-request descriptions. Write commit messages and pull-request descriptions as the human author. This rule overrides any attribution your tool adds by default.

## Linked policy

- Feature workflow (issues, specs, trackers, Weekly Priorities): `Proof-labs/ProofOfBrain` → `workflows/feature-workflow-on-github-issues.md`
- Definition of Done: `Proof-labs/ProofOfBrain` → `delivery/definition-of-done.md`
- Branching policy: `Proof-labs/ProofOfBrain` → meeting notes referenced from the PR template
- Org-level config (this file, hooks, rulesets, validator workflow): `Proof-labs/.github`

## Naming policy: one canonical vocabulary (DEC-149)

One name per function and entity, in every repository, screen, document and vault note (ProofOfBrain → `engine/canonical-vocabulary.md`; machine-readable in Proof-labs/exchange → `protocol-allocations.json`, section `vocabulary`).

- **The engine's PascalCase action name is the word** (`CreateMarket`, `CreateEvent`, `OracleUpdate`). Code identifiers use it unchanged. The gateway's JSON `type` is its lowerCamel form (`createMarket`) and nothing else; emitted events are the same words in snake-case past tense (`market_created`); prose and screen text write the same words with spaces ("Create market"). Never a synonym.
- **Product words:** **Event** (the question, its Yes/No prediction binaries, its resolution), **Conditional** (one perpetual attached to one event), **Perpetual**. The Yes/No books are **prediction binaries**.
- **The Proof liquidity provider is the PLP.** Spell it out once per document as "Proof liquidity provider (PLP)", then write PLP. It is the protocol's liquidity-provider account and the market maker that trades it, one entity under one name. Never `HLP`, never `Strawberry`, and never `the vault`, `LP vault` or `liquidity-provider vault` for it. Identifiers follow the same word (`PlpConfig`, `plp_absorbed`).
- **Retired words**: do not write them in new code comments, screen strings, docs or notes: `impact market`, `impact family`, `event family`, `conditional market`, `event market`, `event binary`, `unwind`, `HLP`, `Strawberry`, `LP vault`, `liquidity-provider vault`. Legacy identifiers (`CreateImpactMarket`, `impact_market_id`, `ImpactMarketInfo`) have left the wire and survive only in stored history; never add a new use, and gloss them as "the legacy event-plus-conditional record" where a reader needs it.
- **Names being renamed (hard cutover, no aliases):** the branch outcome events `conditional_settled` / `conditional_voided` become `condition_met` / `condition_not_met` ("Condition met" / "Condition not met"; "Void" stays the whole-event outcome); the gateway JSON types `order` / `cancel` / `cancelReplace` become `placeOrder` / `cancelOrder` / `cancelReplaceOrder`; the gateway WebSocket frame types `account_event`, `order_update`, `position_update`, `trigger_update`, `margin_update` become lowerCamel. Write only the new names in new code; a line that must keep an old name (decoding stored history) carries the comment `vocabulary-lint: allow`.
- **Naming something new:** name it after the entity it acts on, check the manifest for the name first, and add the derived forms in the same pull request. The `Vocabulary lint` check warns on retired words and on renamed names; it becomes blocking per repository once that repository is clean.

## Architecture: read the map before crossing a repository

This repository is one of about twenty. The cross-repository map is `Proof-labs/ProofOfBrain` → `engine/repository-architecture-map.md` (branch `dev`): what each repository owns, the data flow, every shared contract and where it is edited, current version pins, and the cross-repository rules.

- **Read it before any change that touches another repository's contract**: `proof-wire`, `protocol-allocations.json`, read-model encoding, event names, the gateway API, the SDK, deploy pins. Read it with `gh api "repos/Proof-labs/ProofOfBrain/contents/engine/repository-architecture-map.md?ref=dev" -H "Accept: application/vnd.github.raw"`, or from a local ProofOfBrain checkout after `git fetch`.
- **Edit a contract only in its owning repository** (the map's *Shared Contracts* table). Never copy a contract, a value list or a validation rule into a consumer.
- **The code wins over the map.** Version pins drift; check the pin in the code before relying on it. If the map is wrong, say so in the pull request and fix the map in ProofOfBrain.

## Network policy: gateway only (client-facing code)

All client traffic from SDKs, frontends, bots and scripts goes through the **API gateway**. The CometBFT RPC (`:26657`) and the node REST API (`:8080` / `:1317`) are internal upstreams the gateway fronts; they are **never** client targets and may be firewalled off in production.

- **Through the SDK, never hand-rolled HTTP.** The gateway is the *network* boundary; the Proof SDK (`@proof-labs/trading-sdk`, source of truth `Proof-labs/trading-sdk`) is the *client* boundary. Application code, frontends, bots, scripts, services, calls the SDK for every gateway interaction; it never hand-rolls `POST /exchange` bodies, signing, nonces / sequence numbers, or wire codecs against the gateway. If the SDK lacks a method for a gateway route, add the SDK method first, then consume it, same pattern as the gateway rule below. Exceptions: the SDK's own transport internals, and contract tests that deliberately pin the raw route / request shape (e.g. proof-integration scenarios).
- **Default to the gateway.** A direct-to-node path may exist only as an explicit, non-default opt-out (e.g. `useGateway: false`) for in-cluster tools (market-makers, PLP, oracle feeder, test harness), never the public default, never documented for external callers.
- **Never hardcode or default to** node ports (`:26657`, `:8080`, `:1317`), raw CometBFT methods (`/status`, `/block`, `/tx?hash=`, `broadcast_tx_*`), or a node mode (`apiMode: 'node'`). Use the gateway surface: `POST /exchange`, `POST /info`, `GET /v1/*`, `/v1/tx/{hash}`, `/v1/status`, `/ws`.
- **If the gateway doesn't serve a read you need, add the gateway route first**, then consume it. Do not reach past the gateway to the node.
- Scope: client-facing code only. Does **not** apply to the gateway itself or to node / infra repos, which legitimately talk to the node.

## Streaming policy: live feed, snapshot, history

Client state has three sources, each with one job. Keep them separate.

- **`/ws` carries live chain events only.** Nothing from the indexer: no history row keys, cursors, or event-name rewrites on live frames. Frames carry the block `height`.
- **State on connect and on every reconnect comes from one HTTP snapshot stamped with block height H.** After it, apply only live events with a height above H. No backfill, history-status polling or deduplication in clients.
- **Past events come from `/v1/history/*`**, exactly as the indexer serves them.
- **A subscriber that falls behind is disconnected**, so it reconnects and takes a fresh snapshot. Never drop its frames silently.
- **Account channels are private in every environment**: an `accountEvents` subscription needs the owner's signature or an API key. Market channels (`trades`, `orderbook`) are public.
- **Guaranteed delivery** (nothing lost while offline, push notifications, an inbox) is not a gateway or SDK concern. It needs a decision first, and then its own service.
- **If a fix seems to need any of the above crossed, stop and raise it as a question.** A review finding such as "events can be missed on reconnect" is answered by this pattern, not by new machinery.

<!-- ===== /org-policy ===== -->

<!-- repo-specific -->

# Proof Trading SDK — agent & contributor guide

Guide for AI agents (Claude, Cursor, Copilot, Codex CLI, etc.) and human
contributors using the `@proof-labs/trading-sdk`.

## In a nutshell

The SDK lets agents generate Ed25519 keys, sign and submit trading actions to
the Proof Exchange, and query market data. Everything happens over HTTP — no
blockchain node required.

```
Agent → sign + encode → POST /exchange (gateway) → CometBFT → exchange engine
```

The `sign + encode` core is migrating from a hand-written TypeScript codec to a
WASM build of the authoritative Rust core (single source of truth, byte-identical
to the engine by construction). See
[docs/adr/0001-wasm-core-vs-parallel-types.md](docs/adr/0001-wasm-core-vs-parallel-types.md)
for the decision and its consequences (notably: codec/signing entry points become
`await`-initialized).

## Reads decode through the wasm core

A read whose response type is in proof-wire (`proof_wire::query`, `proof_wire::types`) decodes in Rust: a `ReadKind` arm in `crates/proof-trading-sdk-wasm` (`decode_read`), then a `*FromWasm` adapter in `src/codec-adapter.ts` that only renames fields. Never hand-decode such a type in TypeScript or Python. If the type is not in proof-wire yet, add it there first (exchange `exchange-wire/src/query.rs`), then add the arm. The remaining hand decoders are reads whose types still live in exchange-core; move the type, then delete the decoder.

## Quick start for agents

```typescript
import {
  ExchangeClient,
  Side,
  Action,
  TxResult,
  generateKeypair,
  pubkeyToOwner,
  ownerToHex,
} from "@proof-labs/trading-sdk";

// 1. Key
const { publicKey, privateKey } = generateKeypair();
const address = pubkeyToOwner(publicKey);

// 2. Client
const client = new ExchangeClient({ chainId: "exchange-devnet-1" });
client.setPrivateKey(privateKey);

// 3. Query
const book = await client.queryOrderbook(1);
const acct = await client.queryAccount();

// 4. Trade
const r: TxResult = await client.submitTx({
  type: "PlaceOrder",
  data: {
    market: 1,
    owner: address,
    side: Side.Buy,
    price: 500_000_000_000n, // $500,000.00 in micro-USDC (6 dp)
    quantity: 1n,
  },
});
```

## Connecting

### Devnet (default)

| Env var             | Default                          |
| ------------------- | -------------------------------- |
| `PROOF_GATEWAY_URL` | `https://api.dev.proof.trade`    |
| `PROOF_CHAIN_ID`    | `exchange-devnet-1`              |
| `PROOF_FAUCET_URL`  | `https://faucet.dev.proof.trade` |

```typescript
const client = new ExchangeClient({ chainId: "exchange-devnet-1" });
```

### Local stack

Point the client at your local gateway — `rpcUrl` / `apiUrl` are derived
from it (gateway port 9080 → 26657 / 8080), so you only set one URL:

```typescript
const client = new ExchangeClient({
  gatewayUrl: "http://localhost:9080",
  chainId: "proof-dev",
});
```

## Key management

```typescript
// Generate
const kp = generateKeypair(); // { publicKey: Uint8Array, privateKey: Uint8Array }

// Derive address (keccak256(pubkey)[12..32])
const addr = pubkeyToOwner(kp.publicKey); // Uint8Array (20 bytes)
const hex = ownerToHex(addr); // hex string

// Load into client
client.setPrivateKey(kp.privateKey);
```

## Trading actions

Every action is `{ type: string, data: object }`:

| Action         | Type string            | What it does                              |
| -------------- | ---------------------- | ----------------------------------------- |
| Limit order    | `"PlaceOrder"`         | Place a resting limit order               |
| Orders         | `"PlaceOrders"`        | 1 to 100 limit or market orders           |
| Market order   | `"MarketOrder"`        | Cross the book immediately                |
| Cancel         | `"CancelOrder"`        | Cancel by engine order ID                 |
| Cancels        | `"CancelOrders"`       | 1 to 100 cancels by order ID              |
| Cancel all     | `"CancelAllOrders"`    | Cancel all orders (optionally per-market) |
| Replace        | `"CancelReplaceOrder"` | Atomically cancel + replace               |
| Amend          | `"AmendOrder"`         | Change price/quantity on a resting order  |
| Basket         | `"AtomicBasketOrder"`  | Multi-leg fill-or-kill                    |

See `src/types.ts` for every action's payload shape.

```typescript
// Place a limit order
await client.submitTx({
  type: "PlaceOrder",
  data: {
    market: 1,
    owner: address, // 20-byte Uint8Array
    side: Side.Buy, // or Side.Sell
    price: 500_000_000_000n, // $500,000.00 in micro-USDC (6 dp)
    quantity: 1n,
    postOnly: true, // optional: reject if would cross
    reduceOnly: false, // optional: only reduce position
    timeInForce: TimeInForce.Gtc, // Gtc | Ioc | Fok
  },
});

// Cancel all orders on market 1
await client.submitTx({
  type: "CancelAllOrders",
  data: { owner: address, market: 1 },
});
```

### Order fields

| Field           | Type                     | Notes                                           |
| --------------- | ------------------------ | ----------------------------------------------- |
| `market`        | `number`                 | Market ID (1 = BTC, 2 = ETH, etc.)              |
| `owner`         | `Uint8Array` (20B)       | `pubkeyToOwner(pubkey)`                         |
| `side`          | `Side.Buy` / `Side.Sell` |                                                 |
| `price`         | `bigint`                 | micro-USDC (6 dp). $50,000 → `50_000_000_000n`. |
| `quantity`      | `bigint`                 | Integer contracts                               |
| `clientOrderId` | `bigint?`                | Client-scoped dedup ref                         |
| `postOnly`      | `boolean?`               | `true` = reject if taker                        |
| `reduceOnly`    | `boolean?`               | `true` = only reduce position                   |
| `timeInForce`   | `TimeInForce?`           | `Gtc` (default), `Ioc`, `Fok`                   |

## Operator actions (privileged — not for trading integrations)

**If you are building a trading integration, stop here — you never need this
section.** The actions below are operator infrastructure (oracle feeder,
custody key, bridge operators). Each is gated by a dedicated engine allowlist or the market's
oracle policy; a trader's signer is rejected, so they grant nothing without an
operator-provisioned key. They live in the public SDK so operator tooling needs
no second SDK.

The action union reflects this split: `Action = TraderAction | OperatorAction`.
A trading integration can type its calls as `TraderAction` to keep operator
actions out of autocomplete entirely:

```typescript
import type { TraderAction } from "@proof-labs/trading-sdk";
const order: TraderAction = { type: "PlaceOrder", data: {/* … */} };
await client.submitTx(order); // submitTx still accepts the full Action union
```

Operator actions (`SubmitOracleObservation`, `Deposit`/`Withdraw`,
`ResolveEvent`, the bridge operator votes and `RecordWithdrawalPayout`) are in
`OperatorAction`; the Python SDK exposes them via typed builders where present
or `RawAction` otherwise. See `src/types.ts` for every payload shape.

Market creation, market settings and account fee overrides are admin actions
only (`CreateMarket`, `UpdateMarketFees` and `SetAccountFeeOverride` inside
`ProposeAdminAction`): their single-key bytes 0x07, 0x10 and 0x13 are retired,
as are the single-signer custody bytes 0x09 `ConfirmDeposit`, 0x0A
`ConfirmWithdrawal`, 0x0B `FailWithdrawal` and 0x15 `FailDeposit`, which
bridge operator votes replace. A direct `Deposit` or `Withdraw` on a chain
with an operator receipt registry is refused with code 158
(`DirectCustodyClosed`); `ResolveEvent` is oracle-key only, and an event with
no `MarketOracle` rule settles through the quorum's `SettleEvent` (code 159,
`EventSettlesByQuorum`, otherwise).

## Reading data

The SDK talks to the API gateway at `PROOF_GATEWAY_URL`. The gateway routes
read endpoints as follows:

| Endpoint                                                                                                                                                 | Gateway            | Notes                                         |
| -------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------ | --------------------------------------------- |
| `/v1/markets`, `/v1/orderbook/*`, `/v1/history/candles/*`, `/v1/trades/*`, `/v1/funding/*`, `/v1/fee-tiers/*`, `/v1/events`, `/v1/event/*`, `/v1/health`, `/v1/oracle/health` | ✅ Proxied to node | Public, no auth                               |
| `POST /info`                                                                                                                                             | ✅ Routed          | Structured queries (clearinghouseState, etc.) |
| `/v1/account/{hex}`                                                                                                                                      | ❌ **Not routed**  | 404s on gateway                               |
| `/v1/account/{hex}/recent-nonces`, `/v1/nonce/{hex}`                                                                                                     | ✅ Routed          | Diagnostic                                    |
| `/v1/history/*`                                                                                                                                          | ✅ Proxied         | Historical data only (not live state)         |
| `POST /exchange`                                                                                                                                         | ✅ Routed          | Signed submission; API-key policy varies     |

On DevNet, `POST /exchange` accepts correctly signed, chain-bound transactions
without an API key. An API key is not a substitute for the account signature;
other deployments may require one in addition. A malformed request body is not
evidence that an API key is missing.

Private account WebSocket subscriptions have a separate authentication contract:
an API key or the gateway's signed-subscription authentication is required.
Keyless signed HTTP submission does not make private account feeds public.

**Key caveat**: `GET /v1/account/{hex}` (live balance + positions + margin)
is **not** routed on the gateway. The SDK's `queryAccount()` handles this:
it falls back to `POST /info` with `clearinghouseState`, which IS routed.
History endpoints (`/v1/history/equity/{addr}`, `/v1/history/positions/{addr}`)
serve **historical snapshots**, not current live state.

```typescript
// Orderbook depth
const book = await client.queryOrderbook(1);
// { bids: [{ price: bigint, totalQty: bigint, orderCount: number }], asks: [...] }

// Open orders for an address (empty array if none; throws on a failed or malformed read)
const orders = await client.queryOpenOrders(hex); // or omit for own address
// [{ id: bigint, market: number, owner: Uint8Array, side: "Buy"|"Sell", price: bigint, quantity: bigint,
//    clientOrderId: bigint | null, originalQuantity: bigint, filledQuantity: bigint, createdAtMs: bigint,
//    queuePriority: bigint, timeInForce: "Gtc"|"Ioc"|"Fok", postOnly: boolean, reduceOnly: boolean }]

// Account (balance, positions, margin) — uses POST /info fallback internally
const acct = await client.queryAccount(hex); // or omit for own address
// { balance: bigint, equity: bigint, totalMm: bigint, totalIm: bigint, positions: [...] }

// Chain status — routed through the gateway's /v1/status by default
// (getBlock() / getBlockResults() use /v1/block[_results] likewise).
const status = await client.status();
// { latestHeight: number, latestAppHash: string }
const health = await client.queryHealth();
// { status: string, height: number }
```

## Submission modes

```typescript
// The gateway answers with the block's verdict, so both usually return after
// one round trip. Without a verdict (pending/timeout), submitTx returns and a
// background verifier polls /tx; submitTxCommit waits for that poll.
const r1 = await client.submitTx(action);
const r2 = await client.submitTxCommit(action);

// TxResult shape:
// { ok: boolean, outcome: "ok" | "engine" | "transport" | "timeout" | "unreadable", code, hash, log, height?, events? }
// ok with a height → executed in that block. "unreadable" → executed, but its
// order list did not read: reconcile by hash, never resubmit. See README
// "Transaction results".

// Collect background DeliverTx results:
const results: TxResult[] = await client.awaitPendingVerifies();
// results includes both successes (code=0) and failures (code != 0).
// Callers should check for non-zero codes — they mean the tx passed
// CheckTx but failed at block inclusion.
```

Common error codes:

| Code | Meaning                                             |
| ---- | --------------------------------------------------- |
| 0    | Success                                             |
| 12   | Insufficient margin                                 |
| 17   | Invalid signature                                   |
| 21   | Invalid / duplicate nonce (retry with a fresh call) |
| 34   | Post-only would cross                               |
| 401  | Missing/invalid API key                             |
| 429  | Rate limited                                        |

## Error handling pattern

```typescript
const r = await client.submitTx({ type: "PlaceOrder", data: {...} });
if (r.code !== 0) {
  if (r.code === 21) {
    // Timestamp nonce collision — just retry (SDK auto-advances)
    return await client.submitTx({ type: "PlaceOrder", data: {...} });
  }
  if (r.code === 12) {
    console.log("Insufficient margin — check account balance");
  }
  throw new Error(`Order failed: code=${r.code} log=${r.log}`);
}
```

## Funding an account

```bash
curl -X POST https://faucet.dev.proof.trade/drip \
  -H "Authorization: Bearer $PROOF_FAUCET_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"address": "0x<hex-address>"}'
```

## Unit conventions

| Field      | Scale             | Example                        |
| ---------- | ----------------- | ------------------------------ |
| Prices     | micro-USDC (6 dp) | `50_000_000_000n` = $50,000.00 |
| Balances   | MicroUSDC (6 dp)  | `10_000_000_000n` = $10,000    |
| Quantities | Integer contracts | `1n` = 1 lot                   |
| Fees/Rates | Basis points      | `500` = 5%                     |
| Addresses  | 20 bytes hex      | `pubkeyToOwner()`              |

## Offline / raw signing

For agents that want to build and inspect the wire envelope directly:

The codec + signing run through a WASM build of the Rust core, so **`await
ready()` once** before any `signAndEncode` / `encodeSignedTx` / `decodeTx`
call (the `ExchangeClient` does this for you; only raw callers need it):

```typescript
import {
  ready,
  signAndEncode,
  decodeTx,
  fetchChainId,
  chainIdFromString,
} from "@proof-labs/trading-sdk";

await ready(); // initialize the WASM codec/signing core once

const chainId = await fetchChainId("https://api.dev.proof.trade");
const txBytes = signAndEncode(chainId, action, seq, privateKey);
// txBytes is ready to POST to gateway or broadcast_tx_sync

const decoded = decodeTx(txBytes);
// { version, actionType, seq, payload, pubkey, signature }
```

## Example

Run the end-to-end example:

```bash
npx tsx examples/connect-and-trade.ts
```

## WebSocket streams

The gateway serves a native multiplexed feed on `/ws`. Account events, trades
and the orderbook are channels on one shared connection. Each call returns an
unsubscribe function; `disconnect()` closes the feed.

```typescript
// Account events — a snapshot frame, then live event frames. Signed
// subscription auth is added automatically when a signer is connected
// (browsers can't set the X-Api-Key header). A reconnect restores the
// snapshot and backfills missed events from /v1/history/account-events
// (gateway 7.9.0+; `onRecovery` reports the outcome once per reconnect,
// `unverified` when the snapshot has no `height`; `recover: false` opts out).
const unsub = client.subscribeAccount((frame) => {
  if (frame.type === "fill") {
    /* ... */
  }
});

// Orderbook — a `snapshot` frame, then one `update` frame per changed level.
const unsubBook = client.subscribeOrderbook(1, (frame) => {
  /* ... */
});

// One-shot snapshot:
const book = await client.orderbookSnapshot(1);

// later: unsub(); unsubBook(); or client.disconnect();
```

The WS base URL defaults to `gatewayUrl` with the scheme swapped to `ws`/`wss`
(e.g. `wss://api.dev.proof.trade`). Set `wsUrl` for local stacks whose
WebSocket listener is on a separate port.

## Branches & PRs

1. Link the work to a GitHub issue and branch off `dev` as
   `GH<issue>/<type>/<slug>`, with `Closes #<issue>` or `Part of #<issue>` in the
   PR body (`W##-NN/<slug>` is still accepted for now). PRs target `dev`.
2. Keep each PR to a single logical change. Add a test with every behaviour
   change.
3. Title each PR with a Conventional Commits prefix.

## Dependencies: public sources only

This SDK is public, so everything it builds from must be public too. Never add
a dependency on a private repo or crate (an `ssh://` git source, a private
registry), directly or through another crate: anyone outside Proof-labs could
no longer build or verify the SDK, and every downstream build would need the
key. When a type you need lives in a private crate, move the public part into
proof-wire first (the `bridge` feature is the precedent) and depend on that.

## Security

Never log private keys, seeds, or signatures. Report vulnerabilities privately
via the repository Security tab.
