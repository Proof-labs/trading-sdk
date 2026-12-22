import { describe, expect, it } from "vitest";
import {
  decodeTx,
  encodePayloadBytes,
  ExchangeClient,
  getPublicKey,
  peekActionType,
  pubkeyToOwner,
  signAndEncode,
  type TraderAction,
} from "./index.js";

const ownerKey = new Uint8Array(32).fill(7);
const action = {
  type: "RequestFundedWithdrawal",
  data: {
    owner: pubkeyToOwner(getPublicKey(ownerKey)),
    amount: 50_000_000n,
    destination: new Uint8Array(32).fill(2),
    observation: {
      chainId: new Uint8Array(32).fill(3),
      solanaGenesisHash: new Uint8Array(32).fill(4),
      deploymentId: new Uint8Array(32).fill(5),
      finalizedBlockhash: new Uint8Array(32).fill(6),
      clockDigest: new Uint8Array(32).fill(7),
      finalizedSlot: 2n ** 53n + 1n,
      unixTimestamp: 1_798_000_000n,
      registryEpoch: 4n,
    },
    shares: [9, 10, 11].map((byte) => ({
      signer: new Uint8Array(32).fill(byte),
      signature: new Uint8Array(64).fill(byte + 10),
    })),
  },
} satisfies TraderAction;

describe("funded withdrawal", () => {
  it("signs and submits the canonical debit through the gateway", async () => {
    let sent: Uint8Array | undefined;
    const client = new ExchangeClient({
      gatewayUrl: "http://gateway",
      chainId: "funded-withdrawal-test",
      httpTransport: async (url, init) => {
        expect(url).toBe("http://gateway/exchange");
        expect(init?.method).toBe("POST");
        const body = JSON.parse(String(init?.body)) as { action: string };
        sent = new Uint8Array(Buffer.from(body.action, "base64"));
        return Response.json({ status: "ok", code: 0, height: 42 });
      },
    });
    client.setPrivateKey(ownerKey);

    expect(await client.submitTx(action)).toMatchObject({
      code: 0,
      outcome: "ok",
    });
    expect(sent).toBeDefined();
    if (!sent) throw new Error("SDK did not submit a transaction");
    expect(peekActionType(sent)).toBe(0x3d);
    const decoded = decodeTx(sent);
    expect(decoded.action).toEqual(action);
    expect(sent).toEqual(
      signAndEncode(client.getChainId()!, action, decoded.seq, ownerKey),
    );
  });

  it("refuses a share list that cannot be encoded by Wire", () => {
    expect(() =>
      encodePayloadBytes({
        ...action,
        data: {
          ...action.data,
          shares: [...action.data.shares, ...action.data.shares.slice(0, 2)],
        },
      }),
    ).toThrow();
  });
});
