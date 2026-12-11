// Golden-vector tests for the governance read-model decoders.
//
// PROVENANCE — these hex strings are not hand-written. Each is the output of
// `rmp_serde::to_vec` run against a record built with exchange-core's own
// types, harvested with a throwaway test in the engine repo:
//
//   exchange-core/tests/tmp_governance_query_vectors.rs
//     use exchange_core::query::{AdminSignerRegistryInfo, AdminSignerRegistryRoster,
//                               ProposalDisplayInfo, ProposalPage};
//     use exchange_core::types::{AdminAction, CreateMarket, ExpiryReason, ProposalId,
//                               ProposalStatus, RegistryVersion, SignatureThreshold,
//                               SignerAddress, UpdateAdminSignerRegistry};
//     ...build a record, then rmp_serde::to_vec(&record) and print it as hex.
//   cargo test -p exchange-core --test tmp_governance_query_vectors -- --nocapture
//
// That generator is deliberately NOT committed to either repo: it depends on
// exchange-core, which this SDK does not (and must not) depend on — the SDK
// mirrors the engine, it never imports it. The bytes below ARE the artifact.
// To regenerate after an engine struct changes, recreate the generator from
// the recipe above; the field values used are visible in the assertions.
//
// Why golden bytes rather than hand-written expectations: the engine encodes
// with the COMPACT MessagePack form, where structs are positional arrays and
// several encoding choices are invisible in the struct definitions —
// `[u8; N]` becomes an array of integers rather than a byte string, unit enum
// variants become bare strings while payload variants become single-entry
// maps, and `Option` is transparent. Every one of those was confirmed here,
// not assumed. A decoder that transposes two same-typed fields is silently
// wrong, so each record below gives every field a distinct value.

import { describe, it, expect } from "vitest";
import { Decoder } from "@msgpack/msgpack";
import {
  ACTION_TAG_BY_KIND,
  decodeAdminAction,
  decodeAdminSignerRegistry,
  decodeAdminSignerRegistryInfo,
  decodeAuthoritiesSnapshot,
  decodeNodeVersion,
  decodeProposalPage,
  decodeProposalDisplayInfo,
  decodeProposalStatus,
  decodeUpgradesInfo,
} from "./governance-query.js";
import { isSubmittableAdminAction } from "./codec.js";

// Matches the client's decoder options: only 64-bit msgpack ints become
// bigint, so small values arrive as `number` — the case the decoders
// normalize away.
const decoder = new Decoder({ useBigInt64: true });

function fromHex(hex: string): Uint8Array {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

/** Decode a golden vector the way the client does. */
function decodeVector(hex: string): unknown {
  return decoder.decode(fromHex(hex));
}

const addrOf = (fill: number) => Uint8Array.from(new Array(20).fill(fill));

// --- the vectors ------------------------------------------------------------

/** `AdminSignerRegistryInfo { registry: Some(version 7, threshold 2, 3 members) }` */
const REGISTRY_PRESENT =
  "9193070293dc0014ccaaccaaccaaccaaccaaccaaccaaccaaccaaccaaccaaccaaccaaccaaccaaccaaccaaccaaccaaccaadc0014ccbbccbbccbbccbbccbbccbbccbbccbbccbbccbbccbbccbbccbbccbbccbbccbbccbbccbbccbbccbbdc0014cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc";

/** `AdminSignerRegistryInfo { registry: None }` — multisig inactive. */
const REGISTRY_ABSENT = "91c0";

/** `ProposalPage` — one Pending proposal wrapping a CreateMarket, no cursor. */
const PAGE_PENDING_CREATE_MARKET =
  "92919f2aa750656e64696e67a750656e64696e670702dc0014ccaaccaaccaaccaaccaaccaaccaaccaaccaaccaaccaaccaaccaaccaaccaaccaaccaaccaaccaaccaa92dc0014ccaaccaaccaaccaaccaaccaaccaaccaaccaaccaaccaaccaaccaaccaaccaaccaaccaaccaaccaaccaadc0014ccbbccbbccbbccbbccbbccbbccbbccbbccbbccbbccbbccbbccbbccbbccbbccbbccbbccbbccbbccbb91dc0014ccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccce000f4549cf0000018bcfe56800cf0000018bd50bc4000181ac4372656174654d61726b65749bcd1092cd03e8cd01f40703ce0036ee80cd03200904a4474f4c44ce075bcd1595ccdeccadccbeccef01dc00205a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5ac0";

/** `ProposalPage` — an Executed proposal wrapping a registry rewrite, with a cursor. */
const PAGE_EXECUTED_REGISTRY_UPDATE =
  "92919f2ba84578656375746564a845786563757465640702dc0014ccaaccaaccaaccaaccaaccaaccaaccaaccaaccaaccaaccaaccaaccaaccaaccaaccaaccaaccaaccaa92dc0014ccaaccaaccaaccaaccaaccaaccaaccaaccaaccaaccaaccaaccaaccaaccaaccaaccaaccaaccaaccaadc0014ccbbccbbccbbccbbccbbccbbccbbccbbccbbccbbccbbccbbccbbccbbccbbccbbccbbccbbccbbccbb91dc0014ccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccce000f4549cf0000018bcfe56800cf0000018bd50bc4000281b955706461746541646d696e5369676e65725265676973747279920394dc00141111111111111111111111111111111111111111dc00142222222222222222222222222222222222222222dc00143333333333333333333333333333333333333333dc0014444444444444444444444444444444444444444495ccdeccadccbeccef01dc00205a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a2b";

/** One page per `ProposalStatus` shape — the encoding that cannot be guessed. */
const PAGE_STATUS_FAILED =
  "92919f3281a64661696c656491cd0fa181a64661696c656491cd0fa10702dc0014ccaaccaaccaaccaaccaaccaaccaaccaaccaaccaaccaaccaaccaaccaaccaaccaaccaaccaaccaaccaa92dc0014ccaaccaaccaaccaaccaaccaaccaaccaaccaaccaaccaaccaaccaaccaaccaaccaaccaaccaaccaaccaadc0014ccbbccbbccbbccbbccbbccbbccbbccbbccbbccbbccbbccbbccbbccbbccbbccbbccbbccbbccbbccbb91dc0014ccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccce000f4549cf0000018bcfe56800cf0000018bd50bc4000181ac4372656174654d61726b65749bcd1092cd03e8cd01f40703ce0036ee80cd03200904a4474f4c44ce075bcd1595ccdeccadccbeccef01dc00205a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5ac0";

const PAGE_STATUS_REJECTED =
  "92919f3281a852656a656374656491dc0014ccddccddccddccddccddccddccddccddccddccddccddccddccddccddccddccddccddccddccddccdd81a852656a656374656491dc0014ccddccddccddccddccddccddccddccddccddccddccddccddccddccddccddccddccddccddccddccdd0702dc0014ccaaccaaccaaccaaccaaccaaccaaccaaccaaccaaccaaccaaccaaccaaccaaccaaccaaccaaccaaccaa92dc0014ccaaccaaccaaccaaccaaccaaccaaccaaccaaccaaccaaccaaccaaccaaccaaccaaccaaccaaccaaccaadc0014ccbbccbbccbbccbbccbbccbbccbbccbbccbbccbbccbbccbbccbbccbbccbbccbbccbbccbbccbbccbb91dc0014ccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccce000f4549cf0000018bcfe56800cf0000018bd50bc4000181ac4372656174654d61726b65749bcd1092cd03e8cd01f40703ce0036ee80cd03200904a4474f4c44ce075bcd1595ccdeccadccbeccef01dc00205a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5ac0";

const PAGE_STATUS_EXPIRED_TTL =
  "92919f3281a74578706972656491a354746c81a74578706972656491a354746c0702dc0014ccaaccaaccaaccaaccaaccaaccaaccaaccaaccaaccaaccaaccaaccaaccaaccaaccaaccaaccaaccaa92dc0014ccaaccaaccaaccaaccaaccaaccaaccaaccaaccaaccaaccaaccaaccaaccaaccaaccaaccaaccaaccaadc0014ccbbccbbccbbccbbccbbccbbccbbccbbccbbccbbccbbccbbccbbccbbccbbccbbccbbccbbccbbccbb91dc0014ccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccce000f4549cf0000018bcfe56800cf0000018bd50bc4000181ac4372656174654d61726b65749bcd1092cd03e8cd01f40703ce0036ee80cd03200904a4474f4c44ce075bcd1595ccdeccadccbeccef01dc00205a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5ac0";

const PAGE_STATUS_EXPIRED_REGISTRY_CHANGED =
  "92919f3281a74578706972656491af52656769737472794368616e67656481a74578706972656491af52656769737472794368616e6765640702dc0014ccaaccaaccaaccaaccaaccaaccaaccaaccaaccaaccaaccaaccaaccaaccaaccaaccaaccaaccaaccaa92dc0014ccaaccaaccaaccaaccaaccaaccaaccaaccaaccaaccaaccaaccaaccaaccaaccaaccaaccaaccaaccaadc0014ccbbccbbccbbccbbccbbccbbccbbccbbccbbccbbccbbccbbccbbccbbccbbccbbccbbccbbccbbccbb91dc0014ccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccce000f4549cf0000018bcfe56800cf0000018bd50bc4000181ac4372656174654d61726b65749bcd1092cd03e8cd01f40703ce0036ee80cd03200904a4474f4c44ce075bcd1595ccdeccadccbeccef01dc00205a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5ac0";

/** `ProposalPage { items: [], next_cursor: None }` */
const PAGE_EMPTY = "9290c0";

/** Pull the single proposal out of a one-item page vector. */
function firstProposal(hex: string) {
  const [items] = decodeVector(hex) as [unknown[], unknown];
  return decodeProposalDisplayInfo(items[0] as unknown[], 0);
}

describe("decodeAdminSignerRegistry", () => {
  it("decodes a seeded registry from engine bytes", () => {
    const [registry] = decodeVector(REGISTRY_PRESENT) as [unknown];
    expect(decodeAdminSignerRegistry(registry)).toEqual({
      version: 7n,
      threshold: 2,
      members: [addrOf(0xaa), addrOf(0xbb), addrOf(0xcc)],
    });
  });

  it("returns null when no registry is seeded (multisig inactive)", () => {
    const [registry] = decodeVector(REGISTRY_ABSENT) as [unknown];
    expect(registry).toBeNull();
    expect(decodeAdminSignerRegistry(registry)).toBeNull();
  });

  it("normalizes a small version to bigint", () => {
    // Version 7 encodes as a msgpack fixint, so it arrives as `number`. The
    // declared type is bigint; a field's type must not depend on magnitude.
    const [registry] = decodeVector(REGISTRY_PRESENT) as [unknown];
    expect(typeof decodeAdminSignerRegistry(registry)!.version).toBe("bigint");
  });

  it("rebuilds members as bytes, not as the number[] the wire carries", () => {
    // serde encodes [u8; 20] as an ARRAY OF INTEGERS, not msgpack bin.
    const [registry] = decodeVector(REGISTRY_PRESENT) as [unknown];
    const members = decodeAdminSignerRegistry(registry)!.members;
    expect(members[0]).toBeInstanceOf(Uint8Array);
    expect(members[0]!.length).toBe(20);
  });
});

describe("decodeProposalDisplayInfo", () => {
  it("decodes every field of a pending CreateMarket proposal", () => {
    const p = firstProposal(PAGE_PENDING_CREATE_MARKET);
    // Each value is distinct in the source record, so a transposed decode
    // cannot coincidentally satisfy this.
    expect(p.proposalId).toBe(42n);
    expect(p.statusStored).toEqual({ kind: "Pending" });
    expect(p.statusEffective).toEqual({ kind: "Pending" });
    expect(p.registryVersion).toBe(7n);
    expect(p.threshold).toBe(2);
    expect(p.proposer).toEqual(addrOf(0xaa));
    expect(p.approvals).toEqual([addrOf(0xaa), addrOf(0xbb)]);
    expect(p.rejections).toEqual([addrOf(0xcc)]);
    expect(p.createdHeight).toBe(1_000_777n);
    expect(p.createdMs).toBe(1_700_000_000_000n);
    expect(p.expiryMs).toBe(1_700_086_400_000n);
    expect(p.actionTag).toBe(1);
    expect(p.actionCanonicalBytes).toEqual(
      Uint8Array.from([0xde, 0xad, 0xbe, 0xef, 0x01]),
    );
    expect(p.contentHash).toEqual(Uint8Array.from(new Array(32).fill(0x5a)));
  });

  it("decodes the wrapped CreateMarket with its own field order intact", () => {
    const p = firstProposal(PAGE_PENDING_CREATE_MARKET);
    expect(p.action.kind).toBe("CreateMarket");
    if (p.action.kind !== "CreateMarket") throw new Error("unreachable");
    expect(p.action.value).toEqual({
      market: 4242,
      imBps: 1000,
      mmBps: 500,
      takerFeeBps: 7,
      makerFeeBps: 3,
      fundingIntervalMs: 3_600_000n,
      maxFundingRateBps: 800,
      poolId: 9,
      szDecimals: 4,
      ticker: "GOLD",
      maxOpenInterest: 123_456_789n,
      // A stored 11-element payload predates the grid and decodes with both 0.
      tickSize: 0n,
      lotSize: 0n,
    });
  });

  it("decodes a wrapped signer-registry rewrite", () => {
    const p = firstProposal(PAGE_EXECUTED_REGISTRY_UPDATE);
    expect(p.proposalId).toBe(43n);
    expect(p.statusEffective).toEqual({ kind: "Executed" });
    expect(p.actionTag).toBe(2);
    expect(p.action.kind).toBe("UpdateAdminSignerRegistry");
    if (p.action.kind !== "UpdateAdminSignerRegistry")
      throw new Error("unreachable");
    expect(p.action.value.newThreshold).toBe(3);
    expect(p.action.value.newMembers).toEqual([
      addrOf(0x11),
      addrOf(0x22),
      addrOf(0x33),
      addrOf(0x44),
    ]);
  });

  it("names the page position when a proposal is malformed", () => {
    expect(() => decodeProposalDisplayInfo([1, "Pending"], 3)).toThrow(
      /proposal\[3\]/,
    );
  });
});

describe("decodeProposalStatus — every variant shape", () => {
  // Unit variants encode as bare strings, payload variants as single-entry
  // maps whose payload is itself a positional array. Neither is visible in
  // the Rust enum definition; both are pinned here by engine bytes.
  it("decodes a unit variant carried as a bare string", () => {
    expect(firstProposal(PAGE_PENDING_CREATE_MARKET).statusStored).toEqual({
      kind: "Pending",
    });
    expect(firstProposal(PAGE_EXECUTED_REGISTRY_UPDATE).statusStored).toEqual({
      kind: "Executed",
    });
  });

  it("decodes Failed with its unnarrowed engine error code", () => {
    expect(firstProposal(PAGE_STATUS_FAILED).statusEffective).toEqual({
      kind: "Failed",
      code: 4001,
    });
  });

  it("decodes Rejected with the deciding member", () => {
    expect(firstProposal(PAGE_STATUS_REJECTED).statusEffective).toEqual({
      kind: "Rejected",
      by: addrOf(0xdd),
    });
  });

  it.each([
    ["Ttl", PAGE_STATUS_EXPIRED_TTL],
    ["RegistryChanged", PAGE_STATUS_EXPIRED_REGISTRY_CHANGED],
  ])("decodes Expired with reason %s", (reason, hex) => {
    expect(firstProposal(hex).statusEffective).toEqual({
      kind: "Expired",
      reason,
    });
  });

  it("fails closed on a status this build does not know", () => {
    // An engine that adds a variant must not be rendered as though this SDK
    // understood it — a proposal shown with the wrong status is worse than
    // one that refuses to render.
    expect(() => decodeProposalStatus("Superseded")).toThrow(/unknown/i);
    expect(() => decodeProposalStatus({ Vetoed: [1] })).toThrow(/unknown/i);
  });

  it("rejects an enum encoding with more than one variant key", () => {
    expect(() => decodeProposalStatus({ Failed: [1], Rejected: [2] })).toThrow(
      /exactly 1/,
    );
  });
});

// Engine-frozen admin-actions-v2 wire bytes (exchange-core codec.rs,
// `admin_action_v2_wire_vectors_frozen`) — the exact canonical bytes the
// engine serializes for the two new arms, byte for byte.
/** `AdminAction::CancelAllOrdersForAccount { owner: C1×20, market: Some(7) }`
 *  and the `None` twin — exchange-wire's frozen tag-8 vectors. */
const ACTION_CANCEL_ALL_SCOPED =
  "81b943616e63656c416c6c4f7264657273466f724163636f756e7492dc0014ccc1ccc1ccc1ccc1ccc1ccc1ccc1ccc1ccc1ccc1ccc1ccc1ccc1ccc1ccc1ccc1ccc1ccc1ccc1ccc107";
const ACTION_CANCEL_ALL_UNSCOPED =
  "81b943616e63656c416c6c4f7264657273466f724163636f756e7492dc0014ccc1ccc1ccc1ccc1ccc1ccc1ccc1ccc1ccc1ccc1ccc1ccc1ccc1ccc1ccc1ccc1ccc1ccc1ccc1ccc1c0";

/** `AdminAction::UpdateAuthoritySet { domain: Oracle, add: [B2×20], remove: [] }`
 *  and the `{ domain: Oracle, add: [], remove: [C3×20] }` twin — the
 *  SDK's own `conformance/codec.ndjson` frozen tag-7 vectors
 *  (`propose_admin_action/update_authority_set_add` and `_remove`),
 *  generated from the real Rust core via `cargo run -p
 *  proof-trading-sdk-conformance --bin gen-vectors`. */
const ACTION_UPDATE_AUTHORITY_SET_ADD =
  "81b2557064617465417574686f7269747953657493a64f7261636c6591dc0014ccb2ccb2ccb2ccb2ccb2ccb2ccb2ccb2ccb2ccb2ccb2ccb2ccb2ccb2ccb2ccb2ccb2ccb2ccb2ccb290";
const ACTION_UPDATE_AUTHORITY_SET_REMOVE =
  "81b2557064617465417574686f7269747953657493a64f7261636c659091dc0014ccc3ccc3ccc3ccc3ccc3ccc3ccc3ccc3ccc3ccc3ccc3ccc3ccc3ccc3ccc3ccc3ccc3ccc3ccc3ccc3";

const ACTION_ATTACH =
  "81b1417474616368436f6e646974696f6e616c995b0fcd238ccd0d06cd0683050200ce3b9aca00";
const ACTION_BATCH =
  "81a542617463689281ac4372656174654d61726b65749d0fcd0d06cd06830502cdea60cd0bb80000a000010181b1417474616368436f6e646974696f6e616c995b0fcd238ccd0d06cd0683050200ce3b9aca00";
const ACTION_TRIGGER_CONFIG =
  "81b6536574547269676765724d61726b6574436f6e666967970703c3ccfacd1388cd03e820";

describe("decodeAdminAction", () => {
  it("fails closed on an operation this build does not know", () => {
    // The closed inner allowlist depends on this: an unknown operation must
    // never reach a caller that would render or approve it.
    expect(() => decodeAdminAction({ DelistMarket: [1] })).toThrow(/unknown/i);
  });

  it("rejects a non-enum value", () => {
    expect(() => decodeAdminAction("CreateMarket")).toThrow(
      /governance decode: action: invalid type: unit variant/,
    );
  });

  it("decodes the UnpauseBridge unit variant carried as a bare string", () => {
    // A fieldless admin action serializes as the bare variant name, not a
    // `{ Variant: {} }` map — the same shape decodeProposalStatus handles.
    expect(decodeAdminAction("UnpauseBridge")).toEqual({
      kind: "UnpauseBridge",
    });
  });

  it("refuses the retired EnableSubAccounts unit variant", () => {
    expect(() => decodeAdminAction("EnableSubAccounts")).toThrow(
      /unknown variant `EnableSubAccounts`/,
    );
    expect(Object.values(ACTION_TAG_BY_KIND)).not.toContain(21);
  });

  it("decodes the engine's frozen CancelAllOrdersForAccount bytes, scoped and unscoped", () => {
    // exchange-wire `cancel_all_orders_for_account_wire_vectors_frozen`: the
    // `AccountAddress` newtype is transparent, so the payload is a flat
    // 2-tuple of a 20-element owner array and an Option market.
    expect(decodeAdminAction(decodeVector(ACTION_CANCEL_ALL_SCOPED))).toEqual({
      kind: "CancelAllOrdersForAccount",
      value: { owner: addrOf(0xc1), market: 7 },
    });
    expect(decodeAdminAction(decodeVector(ACTION_CANCEL_ALL_UNSCOPED))).toEqual(
      {
        kind: "CancelAllOrdersForAccount",
        value: { owner: addrOf(0xc1), market: null },
      },
    );
    const short = Array.from({ length: 19 }, () => 0xc1);
    expect(() =>
      decodeAdminAction({ CancelAllOrdersForAccount: [short, 7] }),
    ).toThrow(/invalid length 19, expected 20 bytes/);
  });

  it("decodes the engine's frozen UpdateAuthoritySet bytes, add and remove", () => {
    // `domain` is externally tagged as its bare variant name, so the
    // positional payload is [domain: string, add: Address[], remove: Address[]].
    expect(
      decodeAdminAction(decodeVector(ACTION_UPDATE_AUTHORITY_SET_ADD)),
    ).toEqual({
      kind: "UpdateAuthoritySet",
      value: { domain: "Oracle", add: [addrOf(0xb2)], remove: [] },
    });
    expect(
      decodeAdminAction(decodeVector(ACTION_UPDATE_AUTHORITY_SET_REMOVE)),
    ).toEqual({
      kind: "UpdateAuthoritySet",
      value: { domain: "Oracle", add: [], remove: [addrOf(0xc3)] },
    });
    expect(() =>
      decodeAdminAction({ UpdateAuthoritySet: ["NotADomain", [], []] }),
    ).toThrow(/unknown variant `NotADomain`/);
  });

  it("refuses an UpdateAuthoritySet naming a retired list", () => {
    // Lists 2 to 6 left the wire with protocol 20: they no longer decode.
    for (const domain of [
      "CexComposite",
      "Relayer",
      "Custody",
      "MarketParams",
      "ScheduledOps",
    ]) {
      expect(() =>
        decodeAdminAction({
          UpdateAuthoritySet: [domain, [new Array(20).fill(0xb2)], []],
        }),
      ).toThrow(new RegExp(`unknown variant \`${domain}\``));
    }
    const live = decodeAdminAction(
      decodeVector(ACTION_UPDATE_AUTHORITY_SET_ADD),
    );
    expect(isSubmittableAdminAction(live)).toBe(true);
  });

  it("decodes the engine's frozen attach bytes (admin tag 10)", () => {
    expect(decodeAdminAction(decodeVector(ACTION_ATTACH))).toEqual({
      kind: "AttachConditional",
      value: {
        eventId: 91,
        underlyingMarket: 15,
        childMarketBase: 9_100,
        impactNotional: 1_000_000_000n,
        imBps: 3334,
        mmBps: 1667,
        takerFeeBps: 5,
        makerFeeBps: 2,
        maxOpenInterest: 0n,
        // The wire-12 tail, at its serde default in the frozen bytes.
        impactNotional: 1_000_000_000n,
      },
    });
  });

  it("decodes the engine's frozen v2 batch bytes — both item variants", () => {
    const action = decodeAdminAction(decodeVector(ACTION_BATCH));
    if (action.kind !== "Batch") throw new Error("expected Batch");
    expect(action.value).toHaveLength(2);
    const [perp, attach] = action.value;
    if (perp!.kind !== "CreateMarket") throw new Error("expected CreateMarket");
    expect(perp!.value.market).toBe(15);
    expect(perp!.value.imBps).toBe(3334);
    expect(perp!.value.fundingIntervalMs).toBe(60_000n);
    if (attach!.kind !== "AttachConditional") {
      throw new Error("expected AttachConditional");
    }
    expect(attach!.value.eventId).toBe(91);
    expect(attach!.value.underlyingMarket).toBe(15);
    expect(attach!.value.childMarketBase).toBe(9_100);
  });

  it("decodes the engine's frozen trigger-config bytes (admin tag 5)", () => {
    expect(decodeAdminAction(decodeVector(ACTION_TRIGGER_CONFIG))).toEqual({
      kind: "SetTriggerMarketConfig",
      value: {
        market: 7,
        expectedCurrentVersion: 3n,
        enabled: true,
        maxTriggerSlippageBps: 250,
        maxMarkAgeMs: 5_000n,
        maxFuturePublishSkewMs: 1_000n,
        maxActiveBrackets: 32n,
      },
    });
  });

  it("tolerates the serde(default) trailers' absence, like the engine", () => {
    // 7 slots — an attachment written before the open-interest trailer
    // existed, and 8 slots — an event written before its trailers. The
    // engine's decoder defaults them; the mirror must too, not refuse the
    // whole proposal list.
    const attach = decodeAdminAction({
      AttachConditional: [91, 15, 9_100, 3334, 1667, 5, 2],
    });
    if (attach.kind !== "AttachConditional") {
      throw new Error("expected AttachConditional");
    }
    expect(attach.value.maxOpenInterest).toBe(0n);
    const event = decodeAdminAction({
      CreateEvent: [
        700,
        70_000,
        0,
        "Will the Fed cut rates?",
        1_778_000_000_000,
        1_000,
        5,
        2,
      ],
    });
    if (event.kind !== "CreateEvent") throw new Error("expected CreateEvent");
    expect(event.value.oracleSource).toBeUndefined();
    expect(event.value.description).toBe("");
    expect(event.value.rules).toBe("");
    expect(event.value.maxOpenInterest).toBe(0n);
  });

  it("fails closed on a batch item outside the closed market-creation set", () => {
    // The engine's `AdminBatchItem` cannot carry a registry change or a
    // nested batch; a decoder that silently accepted one would render a
    // proposal the chain would never execute.
    expect(() =>
      decodeAdminAction({ Batch: [{ UpdateAdminSignerRegistry: [2, []] }] }),
    ).toThrow(/expected `CreateMarket` or `AttachConditional`/);
    expect(() => decodeAdminAction({ Batch: [{ Batch: [] }] })).toThrow(
      /expected `CreateMarket` or `AttachConditional`/,
    );
  });
});

describe("page envelope", () => {
  it("decodes an empty page", () => {
    expect(decodeProposalPage(decodeVector(PAGE_EMPTY))).toEqual({
      proposals: [],
      nextCursor: null,
    });
  });

  it("carries the next cursor when one is present", () => {
    // 43 is a fixint, so it arrives as `number` — the client normalizes it.
    expect(
      decodeProposalPage(decodeVector(PAGE_EXECUTED_REGISTRY_UPDATE))
        .nextCursor,
    ).toBe(43n);
  });

  it("decodes the registry envelope without conflating malformed data with inactivity", () => {
    expect(decodeAdminSignerRegistryInfo(decodeVector(REGISTRY_ABSENT))).toBe(
      null,
    );
    expect(() => decodeAdminSignerRegistryInfo([])).toThrow(
      /registryInfo has 0 fields, expected exactly 1/,
    );
    expect(() => decodeAdminSignerRegistryInfo([null, null])).toThrow(
      /registryInfo has 2 fields, expected exactly 1/,
    );
  });

  it("rejects malformed proposal-page envelopes", () => {
    expect(() => decodeProposalPage([])).toThrow(
      /proposalPage has 0 fields, expected exactly 2/,
    );
    expect(() => decodeProposalPage([[], null, "trailing"])).toThrow(
      /proposalPage has 3 fields, expected exactly 2/,
    );
  });
});

describe("byte-field validation", () => {
  // The byte fields on this path ARE the identities and the commitments a
  // signer approves against, so they are validated rather than coerced.
  // `Uint8Array.from` is lossy in exactly the wrong way: it truncates
  // out-of-range values modulo 256 and maps non-numbers to 0, so a corrupted
  // address would decode into a DIFFERENT but entirely plausible-looking
  // address. Every case below would have silently produced one before.

  /** The decoded-JS form of a valid proposal — what msgpack hands the
   *  decoder. Tests copy it and corrupt exactly one field. */
  function validProposalRaw(): unknown[] {
    const addr = (fill: number) => new Array(20).fill(fill);
    return [
      42n,
      "Pending",
      "Pending",
      7n,
      2,
      addr(0xaa),
      [addr(0xbb)],
      [],
      1n,
      2n,
      3n,
      1,
      {
        CreateMarket: [1, 1000, 500, 7, 3, 0n, 800, 0, 4, "T", 0n, 1n, 1n],
      },
      [0xde, 0xad],
      new Array(32).fill(0x5a),
    ];
  }

  /** Corrupt one positional field and decode. */
  function withField(index: number, value: unknown) {
    const raw = validProposalRaw();
    raw[index] = value;
    return () => decodeProposalDisplayInfo(raw);
  }

  it("reads a SetOracleGuards proposal only under its tag 13", () => {
    const raw = validProposalRaw();
    raw[11] = 13;
    raw[12] = { SetOracleGuards: [10, 30_000, 2_000] };
    expect(decodeProposalDisplayInfo(raw).action).toEqual({
      kind: "SetOracleGuards",
      value: {
        market: 10,
        markPriceMaxOracleAgeMs: 30_000n,
        maxOracleDeviationBps: 2_000,
      },
    });
    raw[11] = 12;
    expect(() => decodeProposalDisplayInfo(raw)).toThrow(
      /does not match SetOracleGuards tag 13/,
    );
  });

  it("reads ScheduleUpgrade and CancelUpgrade proposals under tags 14 and 15", () => {
    const raw = validProposalRaw();
    raw[11] = 14;
    raw[12] = { ScheduleUpgrade: [50_780_000, 2, 1, new Array(32).fill(0xab)] };
    expect(decodeProposalDisplayInfo(raw).action).toEqual({
      kind: "ScheduleUpgrade",
      value: {
        targetHeight: 50_780_000n,
        major: 2,
        minor: 1,
        successorSha256: new Uint8Array(32).fill(0xab),
      },
    });
    raw[11] = 15;
    expect(() => decodeProposalDisplayInfo(raw)).toThrow(
      /does not match ScheduleUpgrade tag 14/,
    );
    raw[12] = { ScheduleUpgrade: [50_780_000, 2, 1, new Array(32).fill(0)] };
    raw[11] = 14;
    expect(() => decodeProposalDisplayInfo(raw)).toThrow(/all-zero/);
    raw[11] = 15;
    raw[12] = { CancelUpgrade: [50_780_000] };
    expect(decodeProposalDisplayInfo(raw).action).toEqual({
      kind: "CancelUpgrade",
      value: { targetHeight: 50_780_000n },
    });
  });

  it("reads a variant this wire does not have as null, keeping the rest", () => {
    const raw = validProposalRaw();
    raw[12] = { NotAnAdminAction: [1] };
    const info = decodeProposalDisplayInfo(raw);
    expect(info.action).toBeNull();
    expect(info.actionError).toMatch(/unknown variant `NotAnAdminAction`/);
    expect(info.actionTag).toBe(1);
    expect(info.actionCanonicalBytes).toEqual(new Uint8Array([0xde, 0xad]));
    expect(info.contentHash).toEqual(new Uint8Array(32).fill(0x5a));
    expect(() => decodeAdminAction(raw[12])).toThrow(
      /unknown variant `NotAnAdminAction`/,
    );
  });

  it("still throws on a readable action that fails validation", () => {
    const raw = validProposalRaw();
    raw[11] = 14;
    raw[12] = { ScheduleUpgrade: [50_780_000, 2, 1, new Array(32).fill(0)] };
    expect(() => decodeProposalDisplayInfo(raw)).toThrow(/all-zero/);
  });

  it("keeps the tag, bytes and hash of a proposal whose action is nil", () => {
    const raw = validProposalRaw();
    raw[11] = 14;
    raw[12] = null;
    const info = decodeProposalDisplayInfo(raw);
    expect(info.action).toBeNull();
    expect(info.actionError).toBeNull();
    expect(info.actionTag).toBe(14);
    expect(info.actionCanonicalBytes).toEqual(new Uint8Array([0xde, 0xad]));
    expect(info.contentHash).toEqual(new Uint8Array(32).fill(0x5a));
  });

  it("reads a CancelAllOrdersForAccount proposal under its tag 8", () => {
    // The kind→tag table row is only exercised through a proposal read: a
    // wrong tag here would refuse every real tag-8 proposal as a mismatch.
    const raw = validProposalRaw();
    raw[11] = 8;
    raw[12] = { CancelAllOrdersForAccount: [new Array(20).fill(0xc1), 7] };
    const info = decodeProposalDisplayInfo(raw);
    expect(info.actionTag).toBe(8);
    expect(info.action).toEqual({
      kind: "CancelAllOrdersForAccount",
      value: { owner: addrOf(0xc1), market: 7 },
    });
    raw[11] = 7;
    expect(() => decodeProposalDisplayInfo(raw)).toThrow(
      /actionTag 7 does not match CancelAllOrdersForAccount tag 8/,
    );
  });

  it("reads an UpdateAuthoritySet proposal under its tag 7", () => {
    const raw = validProposalRaw();
    raw[11] = 7;
    raw[12] = {
      UpdateAuthoritySet: ["Oracle", [new Array(20).fill(0xb2)], []],
    };
    const info = decodeProposalDisplayInfo(raw);
    expect(info.actionTag).toBe(7);
    expect(info.action).toEqual({
      kind: "UpdateAuthoritySet",
      value: { domain: "Oracle", add: [addrOf(0xb2)], remove: [] },
    });
    raw[11] = 8;
    expect(() => decodeProposalDisplayInfo(raw)).toThrow(
      /actionTag 8 does not match UpdateAuthoritySet tag 7/,
    );
  });

  it("reads a stored UpdateAuthoritySet naming a retired list as action null", () => {
    // Stored before protocol 20: the list left the wire, so the action no
    // longer decodes, but the page still reads.
    const raw = validProposalRaw();
    raw[11] = 7;
    raw[12] = {
      UpdateAuthoritySet: ["Relayer", [], [new Array(20).fill(0xc3)]],
    };
    const info = decodeProposalDisplayInfo(raw);
    expect(info.actionTag).toBe(7);
    expect(info.action).toBeNull();
    expect(info.actionError).toMatch(/unknown variant `Relayer`/);
  });

  it("accepts the uncorrupted baseline", () => {
    // Guards the negative cases below: if the baseline itself threw, every
    // assertion here would pass for the wrong reason.
    expect(() => decodeProposalDisplayInfo(validProposalRaw())).not.toThrow();
  });

  it("rejects missing or trailing positional fields", () => {
    const short = validProposalRaw();
    short.pop();
    expect(() => decodeProposalDisplayInfo(short)).toThrow(
      /proposal has 14 fields, expected exactly 15/,
    );

    const long = validProposalRaw();
    long.push("newer-field");
    expect(() => decodeProposalDisplayInfo(long)).toThrow(
      /proposal has 16 fields, expected exactly 15/,
    );

    expect(() => decodeAdminSignerRegistry([1n, 2, [], "trailing"])).toThrow(
      /registry has 4 fields, expected exactly 3/,
    );
    expect(() => decodeProposalStatus({ Failed: [1, "trailing"] })).toThrow(
      /Failed has 2 fields, expected exactly 1/,
    );
  });

  it("decodes a 13-element CreateMarket with its tick and lot size", () => {
    const p = decodeProposalDisplayInfo(validProposalRaw());
    if (p.action.kind !== "CreateMarket") throw new Error("unreachable");
    expect(p.action.value.tickSize).toBe(1n);
    expect(p.action.value.lotSize).toBe(1n);
  });

  it("rejects an action tag that does not match the decoded action", () => {
    expect(withField(11, 2)).toThrow(
      /actionTag 2 does not match CreateMarket tag 1/,
    );
  });

  it("rejects malformed CreateMarket tuples and coerced tickers", () => {
    // The core refuses both; the proposals page reads such an action as null.
    const raw = validProposalRaw();
    const action = raw[12] as { CreateMarket: unknown[] };
    action.CreateMarket.push("trailing");
    expect(() => decodeAdminAction(action)).toThrow(
      /action: array had incorrect length, expected 13/,
    );
    expect(decodeProposalDisplayInfo(raw).action).toBeNull();

    const nonString = validProposalRaw();
    const nonStringAction = nonString[12] as { CreateMarket: unknown[] };
    nonStringAction.CreateMarket[9] = null;
    expect(() => decodeAdminAction(nonStringAction)).toThrow(
      /action: invalid type: unit value, expected a string/,
    );
    expect(decodeProposalDisplayInfo(nonString).action).toBeNull();
  });

  it("rejects unsafe, negative, fractional, and out-of-range integers", () => {
    expect(withField(0, -1n)).toThrow(/outside the unsigned integer range/);
    expect(withField(0, 1n << 64n)).toThrow(
      /outside the unsigned integer range/,
    );
    expect(withField(4, 0x1_0000_0000n)).toThrow(
      /outside the unsigned integer range/,
    );
    expect(withField(11, 256)).toThrow(/outside the unsigned integer range/);
    expect(withField(8, 1.5)).toThrow(/not a safe unsigned integer/);
    expect(withField(8, Number.MAX_SAFE_INTEGER + 1)).toThrow(
      /not a safe unsigned integer/,
    );
  });

  it.each([
    ["a short proposer", 5, new Array(19).fill(1)],
    ["a long proposer", 5, new Array(21).fill(1)],
    ["a short content hash", 14, new Array(31).fill(1)],
    ["a long content hash", 14, new Array(33).fill(1)],
  ])("rejects %s by length", (_label, index, value) => {
    expect(withField(index, value)).toThrow(/bytes, expected/);
  });

  it.each([
    ["above 255", 300],
    ["negative", -1],
    ["fractional", 1.5],
    ["not a number", "ff"],
    ["null", null],
  ])("rejects a byte value that is %s", (_label, bad) => {
    const corrupted = new Array(20).fill(1);
    corrupted[7] = bad;
    // Without validation, 300 would wrap to 44 and "ff"/null would become 0 —
    // a different address that still looks like a valid one.
    expect(withField(5, corrupted)).toThrow(/is not a byte/);
  });

  it("names the offending element, not just the field", () => {
    const corrupted = new Array(20).fill(1);
    corrupted[13] = 999;
    expect(withField(5, corrupted)).toThrow(/proposer\[13\]/);
  });

  it("validates every address in the approvals and rejections lists", () => {
    expect(withField(6, [new Array(19).fill(1)])).toThrow(
      /approvals\[0\] is 19 bytes/,
    );
    expect(
      withField(7, [new Array(20).fill(1), new Array(33).fill(1)]),
    ).toThrow(/rejections\[1\] is 33 bytes/);
  });

  it("reads a CreateMarket that still carries the retired inner signer as null", () => {
    // Release 18.0 removed the always-zero signer from the payload: the core
    // cannot read a stored 17.0 action with it, and the proposals page keeps
    // the proposal with `action: null` instead of throwing, so this SDK reads
    // a 17.0 node's proposals before the activation.
    const raw = validProposalRaw();
    const action = raw[12] as { CreateMarket: unknown[] };
    action.CreateMarket.splice(5, 0, new Array(20).fill(0));
    expect(() => decodeAdminAction(action)).toThrow(
      /^governance decode: action: wrong msgpack marker Array16$/,
    );
    const info = decodeProposalDisplayInfo(raw);
    expect(info.action).toBeNull();
    expect(info.actionError).toMatch(/wrong msgpack marker Array16/);
    expect(info.actionTag).toBe(1);
    expect(info.contentHash).toEqual(new Uint8Array(32).fill(0x5a));
  });

  it("accepts actionCanonicalBytes at any length but still checks its elements", () => {
    // Variable by nature: it is the stored action payload, whose size
    // depends on the operation.
    expect(withField(13, [])).not.toThrow();
    expect(withField(13, new Array(500).fill(7))).not.toThrow();
    expect(withField(13, [0, 256])).toThrow(
      /actionCanonicalBytes\[1\] is not a byte/,
    );
  });

  it("validates registry members", () => {
    expect(() =>
      decodeAdminSignerRegistry([1n, 2, [new Array(20).fill(1)]]),
    ).not.toThrow();
    expect(() =>
      decodeAdminSignerRegistry([1n, 2, [new Array(19).fill(1)]]),
    ).toThrow(/registry\.members\[0\] is 19 bytes, expected 20/);
    expect(() =>
      decodeAdminSignerRegistry([1n, 2, [new Array(20).fill(-5)]]),
    ).toThrow(/is not a byte/);
  });

  it("validates the deciding member on a Rejected status", () => {
    expect(() =>
      decodeProposalStatus({ Rejected: [new Array(21).fill(1)] }),
    ).toThrow(/Rejected\.by is 21 bytes, expected 20/);
  });
});

describe("decodeUpgradesInfo (engine golden vector)", () => {
  // rmp_serde of UpgradesInfo from exchange-core/src/query.rs.
  it("decodes a pending plan and an executed activation", () => {
    const info = decodeUpgradesInfo(
      decodeVector(
        "9295ce0306d7600201dc0020" +
          "ccab".repeat(32) +
          "cf000000012a05f2009193210200",
      ),
    );
    expect(info.plan).toEqual({
      targetHeight: 50_780_000n,
      major: 2,
      minor: 1,
      successorSha256: new Uint8Array(32).fill(0xab),
      scheduledHeight: 5_000_000_000n,
    });
    expect(info.executed).toEqual([
      { activatedHeight: 33n, major: 2, minor: 0 },
    ]);
  });

  it("decodes absence as a null plan and an empty ledger", () => {
    expect(decodeUpgradesInfo(decodeVector("92c090"))).toEqual({
      plan: null,
      executed: [],
    });
  });

  it("refuses a short sha256", () => {
    expect(() => decodeUpgradesInfo([[1, 2, 1, [0xab], 1], []])).toThrow(
      /successorSha256/,
    );
  });
});

describe("decodeNodeVersion", () => {
  const body = {
    node: "2.13.0",
    engine: "2.1-1",
    engine_abi_version: 1,
    engine_major: 2,
    engine_minor: 1,
    engine_lib_path: "/data/engines/libexchange_ffi.2.1.so",
    engine_lib_sha256: "ab".repeat(32),
  };

  it("reads the loaded release", () => {
    expect(decodeNodeVersion(body)).toEqual({
      node: "2.13.0",
      engine: "2.1-1",
      engineAbiVersion: 1,
      engineMajor: 2,
      engineMinor: 1,
      engineLibSha256: "ab".repeat(32),
    });
  });

  it("refuses a malformed body", () => {
    expect(() => decodeNodeVersion({ ...body, engine_major: -1 })).toThrow();
    expect(() =>
      decodeNodeVersion({ ...body, engine_lib_sha256: "x" }),
    ).toThrow();
    expect(() => decodeNodeVersion(null)).toThrow();
  });
});

describe("decodeAuthoritiesSnapshot", () => {
  const addr = (b: number) => new Array(20).fill(b);

  it("checks all six engine slots and returns only the oracle list", () => {
    // Wire order: five retired slots around the oracle list, second. From
    // protocol 20 the engine keeps the retired slots empty; they are
    // non-empty here, as an earlier node serves them, to prove they are
    // dropped.
    const got = decodeAuthoritiesSnapshot([
      [addr(0xaa)],
      [addr(0xbb)],
      [addr(0xcc)],
      [addr(0xdd)],
      [addr(0xee)],
      [addr(0xff)],
    ]);
    expect(got).toEqual({ oracle: [addrOf(0xbb)] });
  });

  it("still fails closed on a malformed retired slot", () => {
    expect(() =>
      decodeAuthoritiesSnapshot([[new Array(19).fill(1)], [], [], [], [], []]),
    ).toThrow(/retired\[0\]/);
    expect(() =>
      decodeAuthoritiesSnapshot([[], [], [], [new Array(19).fill(1)], [], []]),
    ).toThrow(/retired\[3\]/);
    expect(() =>
      decodeAuthoritiesSnapshot([[], [], [], [], [new Array(19).fill(1)], []]),
    ).toThrow(/retired\[4\]/);
  });
});
