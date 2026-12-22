import { Encoder } from "@msgpack/msgpack";
import { expect, it } from "vitest";
import { decodeTx } from "./codec.js";
import { ActionType } from "./types.js";
import { getWasm } from "./wasm-loader.js";

it("does not decode a funded policy as a supported admin proposal", () => {
  const tag = ActionType.ProposeAdminAction;
  const payload = getWasm().encode_payload(tag, {
    proposer: new Uint8Array(20),
    registry_version: 1n,
    action: {
      SetFundedWithdrawalPolicy: {
        deployment: new Uint8Array(32),
        registry_epoch: 1n,
        program: new Uint8Array(32),
        proof_genesis: new Uint8Array(32),
        solana_genesis: new Uint8Array(32),
        bridge_minimum: 1n,
        withdrawal: { fee_micro_usdc: 1n, min_withdrawal_micro_usdc: 1n },
        max_age_seconds: 1n,
        max_future_skew_seconds: 1n,
        admission_budget_seconds: 1n,
      },
    },
  });
  const wire = new Encoder({ useBigInt64: true }).encode([
    2,
    tag,
    1n,
    payload,
    new Uint8Array(32),
    new Uint8Array(64),
  ]);
  expect(() => decodeTx(wire)).toThrow(
    "unsupported governance action: SetFundedWithdrawalPolicy",
  );
});
