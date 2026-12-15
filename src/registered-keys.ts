import type { RegisteredKey } from "./codec.js";
import type { KeyScheme, RegisteredPublicKey } from "./types.js";
import { getWasm } from "./wasm-loader.js";

/**
 * Keys registered on chain sign version 3 envelopes, which name the key's
 * address instead of carrying the key. Both schemes derive the key from a
 * 32-byte seed in the Rust core, so these helpers need `await ready()` first.
 */

/** Generate a registered key with a fresh random seed from the platform's
 *  cryptographic random source. */
export function generateRegisteredKey(scheme: KeyScheme): RegisteredKey {
  const seed = new Uint8Array(32);
  globalThis.crypto.getRandomValues(seed);
  return { scheme, seed };
}

/** The public key `key` derives. */
export function registeredPublicKey(key: RegisteredKey): RegisteredPublicKey {
  return {
    scheme: key.scheme,
    bytes: getWasm().registered_public_key(key.scheme, key.seed),
  };
}

/** The 20-byte account address of a registered public key:
 *  `scheme || keccak256(scheme || key)[..19]`. */
export function registeredAddress(key: RegisteredPublicKey): Uint8Array {
  return getWasm().registered_address(key.scheme, key.bytes);
}
