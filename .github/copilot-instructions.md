# Proof-labs working agreement (GitHub Copilot)

Synced from `Proof-labs/.github` (`templates/agent-config/.github/copilot-instructions.md`). Same policy lives in `AGENTS.md`, `CLAUDE.md`, and `.cursorrules`.

<!-- ===== org-policy (synced, do not edit by hand) ===== -->

## Branching policy

Before any code suggestion that would be committed:

1. Work runs through a GitHub issue: a Task or Bug, or a `Phase N:` sub-issue under a Feature's tracker issue (`Proof-labs/ProofOfBrain` → `workflows/feature-workflow-on-github-issues.md`). If you don't know which, ask: "Which GitHub issue is this work for?"
2. The current branch must be `GH<issue>/<type>/<slug>` (preferred, e.g. `GH98/fix/oracle-source-vectors`) or, for a small change with no issue, `<type>/<slug>`, where `<type>` ∈ `chore`, `feat`, `fix`, `docs`, `hotfix`, `infra`, `refactor`. `W##-NN/<slug>` board-card branches are still accepted for now; no new board cards are made.
3. `main`, `dev`, `develop`, `master` are blocked for direct commits org-wide.

## Pull-request policy

When you open a PR, fill the **Issue** section of the body:

- `Closes #<issue>` when the PR finishes it, `Part of #<issue>` when it is one step of it.
- A PR stacked on another PR reuses that PR's issue.
- Tick **No issue, small change** only for routine work such as a CI fix or an ops task.

Promotions, back-merges, dependency bumps and reverts need nothing. The `issue link` workflow is **advisory only and never blocks a merge**. From the terminal, `bash .github/open-pr.sh` asks for the issue, then runs `gh pr create`.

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

## Linked policy

- Feature workflow (issues, specs, trackers, Weekly Priorities): `Proof-labs/ProofOfBrain` → `workflows/feature-workflow-on-github-issues.md`
- Definition of Done: `Proof-labs/ProofOfBrain` → `delivery/definition-of-done.md`
- Org-level config: `Proof-labs/.github`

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
<!-- Add repo-specific Copilot instructions below this line. -->
