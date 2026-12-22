import { encode } from "@msgpack/msgpack";
import { expect, it, vi } from "vitest";
import {
  openWithdrawalProgressSession,
  readWithdrawalProgress,
  revokeWithdrawalProgressSession,
} from "./withdrawal-progress.js";
import { bytesToHex, hexToBytes } from "./crypto.js";

const owner = "ab".repeat(20);
const challenge = "cd".repeat(32);
const chain = new Uint8Array(32).fill(7);
const gateway = "https://gateway.test";
const withdrawalId = (1n << 64n) - 1n;
const token = `${owner}.${"ef".repeat(32)}`;

function witnessed(payload: unknown): Response {
  return Response.json({
    data: btoa(String.fromCharCode(...encode(payload, { useBigInt64: true }))),
    witness: {
      version: 1,
      nodeId: "ab".repeat(20),
      height: "13",
      finalizedBlockTimeMs: "9876",
      appHash: "ab".repeat(32),
    },
  });
}

it("signs once, reuses the credential after restore, and revokes it on logout", async () => {
  const transport = vi
    .fn()
    .mockResolvedValueOnce(Response.json({ challenge }))
    .mockResolvedValueOnce(Response.json({ token, expiresInSeconds: 900 }))
    .mockResolvedValueOnce(
      witnessed({
        withdrawal_id: withdrawalId,
        owner: hexToBytes(owner),
        request_height: 12n,
        net_amount: 99n,
        status: "pending",
        milestone: "awaiting_admission",
        request_deadline: 8675309n,
      }),
    )
    .mockResolvedValueOnce(Response.json({ revoked: true }));
  const signRaw = vi.fn().mockResolvedValue(new Uint8Array(64));
  const session = await openWithdrawalProgressSession(
    gateway,
    chain,
    { owner, legacyPublicKey: new Uint8Array(32), signRaw },
    { transport },
  );
  const domain = bytesToHex(
    new TextEncoder().encode("ProofWithdrawalProgressSession-v1"),
  );
  expect(signRaw).toHaveBeenCalledExactlyOnceWith(
    hexToBytes(domain + bytesToHex(chain) + owner + challenge),
  );
  const restored = JSON.parse(JSON.stringify(session)) as typeof session;
  const answer = await readWithdrawalProgress(restored, withdrawalId, {
    transport,
  });
  expect(answer.progress).toMatchObject({
    withdrawalId,
    owner,
    requestDeadline: 8675309n,
  });
  expect(answer.witness.height).toBe(13n);
  expect(transport.mock.calls[2]?.[0]).toBe(
    `${gateway}/v1/withdrawal-progress/${withdrawalId}`,
  );
  expect(transport.mock.calls[2]?.[1]).toMatchObject({
    headers: { Authorization: `Bearer ${token}` },
    redirect: "error",
  });
  await revokeWithdrawalProgressSession(restored, { transport });
  expect(transport.mock.calls[3]?.[1]).toMatchObject({
    method: "DELETE",
    headers: { Authorization: `Bearer ${token}` },
  });
  expect(signRaw).toHaveBeenCalledTimes(1);
});

it("omits the legacy key for registered owners and preserves a witnessed miss", async () => {
  const transport = vi
    .fn()
    .mockResolvedValueOnce(Response.json({ challenge }))
    .mockResolvedValueOnce(Response.json({ token, expiresInSeconds: 900 }))
    .mockResolvedValueOnce(witnessed(null));
  const session = await openWithdrawalProgressSession(
    gateway,
    chain,
    { owner, signRaw: () => new Uint8Array(3309) },
    { transport },
  );
  expect(
    JSON.parse(transport.mock.calls[1]?.[1]?.body as string),
  ).not.toHaveProperty("legacyPublicKey");
  const miss = await readWithdrawalProgress(session, withdrawalId, {
    transport,
  });
  expect(miss.progress).toBeNull();
  expect(miss.witness.height).toBe(13n);
});
