// Registered keys sign version 3 envelopes: `RegisterKey` (0x39) and every
// action after it, for every scheme.

import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import {
  decodeTx,
  encodePayloadBytes,
  encodeRegisteredTx,
  registeredSigningMessage,
  signAndEncode,
  signAndEncodeRegistered,
} from "./codec.js";
import { ExchangeClient, type TxResult } from "./client.js";
import { bytesToHex, hexToBytes, UNBOUND_CHAIN_ID } from "./crypto.js";
import { ACTION_TAG_BY_KIND } from "./governance-query.js";
import {
  generateRegisteredKey,
  registeredAddress,
  registeredPublicKey,
} from "./registered-keys.js";
import { KeyScheme, type Action } from "./types.js";
import { agentAddress, pubkeyToOwner } from "./crypto.js";
import { inspect } from "node:util";

/** proof-wire's frozen `vectors/registered_envelope_ed25519.hex`, copied byte
 *  for byte: Ed25519 key `0x42` × 32 signs a `RevokeAgent` (owner `0x11` × 20,
 *  agent `0x22` × 32) on the unbound chain at seq 1,780,000,000,000. */
const FROZEN_V3 = readFileSync(
  new URL(
    "../crates/spec/golden-vectors/registered_envelope_ed25519.hex",
    import.meta.url,
  ),
  "utf8",
).trim();

/** proof-wire's frozen `vectors/register_key_ed25519.hex`, copied byte for
 *  byte: the Ed25519 key of seed `0x42` × 32 registers itself on the unbound
 *  chain at seq 1,780,000,000,000. */
const FROZEN_REGISTER_KEY = readFileSync(
  new URL(
    "../crates/spec/golden-vectors/register_key_ed25519.hex",
    import.meta.url,
  ),
  "utf8",
).trim();

const REVOKE: Action = {
  type: "RevokeAgent",
  data: {
    owner: new Uint8Array(20).fill(0x11),
    agentPubkey: new Uint8Array(32).fill(0x22),
  },
};

const SIGNATURE_LENGTH = {
  [KeyScheme.Ed25519]: 64,
  [KeyScheme.MlDsa65]: 3309,
  [KeyScheme.FnDsa512]: 666,
};

describe("version 3 envelopes", () => {
  it("reproduce the engine's frozen Ed25519 vector", () => {
    const key = {
      scheme: KeyScheme.Ed25519,
      seed: new Uint8Array(32).fill(0x42),
    };
    const seq = 1_780_000_000_000n;
    const wire = signAndEncodeRegistered(UNBOUND_CHAIN_ID, REVOKE, seq, key);
    expect(bytesToHex(wire)).toBe(FROZEN_V3);

    const decoded = decodeTx(hexToBytes(FROZEN_V3));
    if (decoded.version !== 3) throw new Error("expected a version 3 envelope");
    expect(decoded.action).toEqual(REVOKE);
    expect(decoded.seq).toBe(seq);
    expect(decoded.address).toEqual(
      registeredAddress(registeredPublicKey(key)),
    );
    expect(
      encodeRegisteredTx(REVOKE, seq, decoded.address, decoded.signature),
    ).toEqual(wire);
  });

  it("reproduce the engine's frozen RegisterKey vector", () => {
    const key = {
      scheme: KeyScheme.Ed25519,
      seed: new Uint8Array(32).fill(0x42),
    };
    const action: Action = {
      type: "RegisterKey",
      data: { key: registeredPublicKey(key) },
    };
    const seq = 1_780_000_000_000n;
    const wire = signAndEncodeRegistered(UNBOUND_CHAIN_ID, action, seq, key);
    expect(bytesToHex(wire)).toBe(FROZEN_REGISTER_KEY);
    expect(decodeTx(hexToBytes(FROZEN_REGISTER_KEY)).action).toEqual(action);
  });

  it.each([KeyScheme.Ed25519, KeyScheme.MlDsa65, KeyScheme.FnDsa512])(
    "register a scheme %i key signed by that key",
    (scheme) => {
      const key = generateRegisteredKey(scheme);
      const publicKey = registeredPublicKey(key);
      const action: Action = { type: "RegisterKey", data: { key: publicKey } };
      const wire = signAndEncodeRegistered(UNBOUND_CHAIN_ID, action, 7n, key);
      const decoded = decodeTx(wire);
      if (decoded.version !== 3) throw new Error("expected version 3");
      expect(decoded.action).toEqual(action);
      expect(decoded.address).toEqual(registeredAddress(publicKey));
      expect(decoded.address[0]).toBe(scheme);
      expect(decoded.signature.length).toBe(SIGNATURE_LENGTH[scheme]);
    },
  );

  it("sign ML-DSA-65 deterministically from the seed", () => {
    const key = { scheme: KeyScheme.MlDsa65, seed: new Uint8Array(32).fill(1) };
    expect(registeredPublicKey(key).bytes.length).toBe(1952);
    expect(signAndEncodeRegistered(UNBOUND_CHAIN_ID, REVOKE, 1n, key)).toEqual(
      signAndEncodeRegistered(UNBOUND_CHAIN_ID, REVOKE, 1n, key),
    );
  });

  it("derive the Rust core's FN-DSA-512 account and never repeat a signature", () => {
    const key = {
      scheme: KeyScheme.FnDsa512,
      seed: new Uint8Array(32).fill(1),
    };
    expect(bytesToHex(registeredAddress(registeredPublicKey(key)))).toBe(
      "03a88413ed0f8d18af06456bae90dc507de8de79",
    );
    expect(
      signAndEncodeRegistered(UNBOUND_CHAIN_ID, REVOKE, 1n, key),
    ).not.toEqual(signAndEncodeRegistered(UNBOUND_CHAIN_ID, REVOKE, 1n, key));
  });

  it("refuse a signature of the wrong length for the address scheme", () => {
    const key = { scheme: KeyScheme.MlDsa65, seed: new Uint8Array(32).fill(2) };
    const address = registeredAddress(registeredPublicKey(key));
    expect(() =>
      encodeRegisteredTx(REVOKE, 1n, address, new Uint8Array(64)),
    ).toThrow(/signature/);
    const wire = encodeRegisteredTx(REVOKE, 1n, address, new Uint8Array(3309));
    // Swap the scheme byte to Ed25519: the 3,309-byte signature no longer fits.
    const hex = bytesToHex(wire).replace(
      bytesToHex(address),
      "01" + bytesToHex(address).slice(2),
    );
    expect(() => decodeTx(hexToBytes(hex))).toThrow();
  });

  it("sign the bytes an external signer is handed", () => {
    const key = {
      scheme: KeyScheme.Ed25519,
      seed: new Uint8Array(32).fill(0x42),
    };
    const address = registeredAddress(registeredPublicKey(key));
    const msg = registeredSigningMessage(UNBOUND_CHAIN_ID, REVOKE, 9n, address);
    const prefix = new TextEncoder().encode("ProofExchange-v4");
    expect(msg.slice(0, 16)).toEqual(prefix);
    expect(msg.slice(48, 50)).toEqual(Uint8Array.of(3, 0x0d));
    expect(msg.slice(58, 78)).toEqual(address);
  });
});

describe("registeredSigningMessage", () => {
  it("refuses an operator receipt registry below the signature floor", () => {
    // Signing in process and signing outside it refuse the same payloads.
    const action: Action = {
      type: "ProposeAdminAction",
      data: {
        proposer: new Uint8Array(20),
        registryVersion: 2n,
        action: {
          kind: "SetOperatorReceiptRegistry",
          value: {
            deploymentId: new Uint8Array(32).fill(0xcd),
            epoch: 2n,
            threshold: 1,
            operatorKeys: [1, 2, 3].map((b) => new Uint8Array(32).fill(b)),
          },
        },
      },
    };
    const key = { scheme: KeyScheme.MlDsa65, seed: new Uint8Array(32).fill(3) };
    const address = registeredAddress(registeredPublicKey(key));
    const floor = /threshold 1 is outside 2..=3/;
    expect(() =>
      signAndEncodeRegistered(UNBOUND_CHAIN_ID, action, 1n, key),
    ).toThrow(floor);
    expect(() =>
      registeredSigningMessage(UNBOUND_CHAIN_ID, action, 1n, address),
    ).toThrow(floor);
  });
});

describe("submitRegisteredTx", () => {
  it("signs the action and key as they were when it was called", async () => {
    const client = new ExchangeClient({ gatewayUrl: "http://g", chainId: "c" });
    const submit = vi
      .spyOn(client, "submitSignedTx")
      .mockResolvedValue({} as TxResult);
    const key = { scheme: KeyScheme.Ed25519, seed: new Uint8Array(32).fill(8) };
    const address = registeredAddress(registeredPublicKey(key));
    const action = structuredClone(REVOKE);

    const pending = client.submitRegisteredTx(action, key);
    // The call is still resolving its chain id here.
    if (action.type === "RevokeAgent") action.data.agentPubkey.fill(0x33);
    key.seed.fill(9);
    await pending;

    const decoded = decodeTx(submit.mock.calls[0]![0]);
    if (decoded.version !== 3) throw new Error("expected a version 3 envelope");
    expect(decoded.action).toEqual(REVOKE);
    expect(decoded.address).toEqual(address);
  });
});

describe("RegisterKey in a version 2 envelope", () => {
  const key = { scheme: KeyScheme.Ed25519, seed: new Uint8Array(32).fill(6) };
  const action: Action = {
    type: "RegisterKey",
    data: { key: registeredPublicKey(key) },
  };

  it("is refused by signAndEncode", () => {
    expect(() =>
      signAndEncode(UNBOUND_CHAIN_ID, action, 1n, new Uint8Array(32).fill(6)),
    ).toThrow(/version 3/);
  });

  it("is refused by the client's signer", async () => {
    const client = new ExchangeClient({
      gatewayUrl: "http://g",
      chainId: "c",
    });
    client.setPrivateKey(new Uint8Array(32).fill(6));
    await expect(client.signTx(action)).rejects.toThrow(/submitRegisteredTx/);
  });
});

describe("SetValidators", () => {
  it("encodes the engine's frozen inner action under tag 0x26", () => {
    const address = new Uint8Array(20).fill(0xab);
    address[0] = 0x02;
    const payload = encodePayloadBytes({
      type: "ProposeAdminAction",
      data: {
        proposer: new Uint8Array(20).fill(0xa1),
        registryVersion: 1n,
        action: {
          kind: "SetValidators",
          value: { validators: [{ address, power: 100n }] },
        },
      },
    });
    // exchange-wire `set_validators_wire_vector_frozen`: {"SetValidators":
    // [[[address, 100]]]}, the address a 20-element array.
    const inner =
      "81ad" +
      bytesToHex(new TextEncoder().encode("SetValidators")) +
      "919192dc001402" +
      "ccab".repeat(19) +
      "64";
    expect(bytesToHex(payload)).toBe(
      "93dc0014" + "cca1".repeat(20) + "01" + inner,
    );
    expect(ACTION_TAG_BY_KIND.SetValidators).toBe(0x26);

    const decoded = decodeTx(
      signAndEncodeRegistered(
        UNBOUND_CHAIN_ID,
        {
          type: "ProposeAdminAction",
          data: {
            proposer: new Uint8Array(20).fill(0xa1),
            registryVersion: 1n,
            action: {
              kind: "SetValidators",
              value: { validators: [{ address, power: 100n }] },
            },
          },
        },
        1n,
        { scheme: KeyScheme.Ed25519, seed: new Uint8Array(32).fill(3) },
      ),
    );
    expect(decoded.action).toEqual({
      type: "ProposeAdminAction",
      data: {
        proposer: new Uint8Array(20).fill(0xa1),
        registryVersion: 1n,
        action: {
          kind: "SetValidators",
          value: { validators: [{ address, power: 100n }] },
        },
      },
    });
  });
});

describe("a client signing with a registered key", () => {
  const key = { scheme: KeyScheme.MlDsa65, seed: new Uint8Array(32).fill(9) };
  const publicKey = registeredPublicKey(key);
  const address = registeredAddress(publicKey);
  const newClient = () => {
    const client = new ExchangeClient({
      gatewayUrl: "http://g",
      chainId: "c",
    });
    client.setPrivateKey(new Uint8Array(32).fill(6));
    client.setRegisteredKey(key);
    return client;
  };

  it("signs every action, its own registration included, from its address", async () => {
    const client = newClient();
    expect(client.getAddress()).toEqual(address);
    expect(client.getPrivateKey()).toBeNull();
    const register: Action = { type: "RegisterKey", data: { key: publicKey } };
    for (const action of [register, REVOKE]) {
      const decoded = decodeTx(await client.signTx(action));
      if (decoded.version !== 3) throw new Error("expected version 3");
      expect(decoded.address).toEqual(address);
      expect(decoded.action).toEqual(action);
    }
  });

  it("names an agent by its registered address", async () => {
    const action: Action = {
      type: "ApproveAgent",
      data: { owner: address, agentPubkey: new Uint8Array(20).fill(2) },
    };
    expect(decodeTx(await newClient().signTx(action)).action).toEqual(action);
  });

  it("authenticates its account stream by address", async () => {
    const auth = await newClient().accountAuth();
    expect(auth.signer).toBe(bytesToHex(address));
    expect(auth.public_key).toBeUndefined();
    expect(hexToBytes(auth.signature)).toHaveLength(3309);
  });

  it("gives way to a later signer", async () => {
    const client = newClient();
    client.setPrivateKey(new Uint8Array(32).fill(6));
    expect(decodeTx(await client.signTx(REVOKE)).version).toBe(2);
    expect((await client.accountAuth()).public_key).toBeDefined();
  });
});

describe("the client's own account feed", () => {
  it("subscribes with the registered key's signature", async () => {
    const key = { scheme: KeyScheme.MlDsa65, seed: new Uint8Array(32).fill(9) };
    const client = new ExchangeClient({ gatewayUrl: "http://g", chainId: "c" });
    client.setRegisteredKey(key);
    const feed = client.feed();
    const subscribe = vi
      .spyOn(feed, "subscribeAccount")
      .mockReturnValue(() => {});
    client.subscribeAccount(() => {}, { recover: false });
    const auth = await subscribe.mock.calls[0]![2]!(client.getAddressHex()!);
    expect(auth).toMatchObject({ signer: client.getAddressHex() });
    client.disconnect();
  });
});

describe("the client's copy of a registered key", () => {
  const client = () =>
    new ExchangeClient({ gatewayUrl: "http://g", chainId: "c" });

  it("does not change when the caller clears a Buffer seed", async () => {
    const seed = Buffer.alloc(32, 9);
    const c = client();
    c.setRegisteredKey({ scheme: KeyScheme.MlDsa65, seed });
    seed.fill(0);
    const decoded = decodeTx(await c.signTx(REVOKE));
    if (decoded.version !== 3) throw new Error("expected version 3");
    expect(bytesToHex(decoded.address)).toBe(
      c.getAddressHex()!.replace(/^0x/, ""),
    );
  });

  it("is not printed with the client", () => {
    const c = client();
    c.setRegisteredKey({
      scheme: KeyScheme.MlDsa65,
      seed: new Uint8Array(32).fill(0xa7),
    });
    expect(inspect(c, { depth: 5 })).not.toContain("167, 167");
  });
});

describe("agent addresses", () => {
  it("derive from an Ed25519 key and are a registered key's own", () => {
    const key = new Uint8Array(32).fill(5);
    const address = new Uint8Array(20).fill(2);
    expect(agentAddress(key)).toEqual(pubkeyToOwner(key));
    expect(agentAddress(address)).toEqual(address);
    expect(() => pubkeyToOwner(address)).toThrow(/32 bytes/);
    expect(() => agentAddress(new Uint8Array(31))).toThrow(/32 bytes/);
  });
});
