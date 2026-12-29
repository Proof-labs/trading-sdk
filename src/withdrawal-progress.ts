import {
  asReadError,
  boundedGatewayJson,
  decodeFinalizedReadWitness,
  type BoundedReadOptions,
  type FinalizedReadWitness,
} from "./bounded-read.js";
import { withdrawalProgressFromWasm } from "./codec-adapter.js";
import { bytesToHex, chainIdFromString, hexToBytes } from "./crypto.js";
import {
  defaultExchangeHttpTransport,
  type ExchangeHttpTransport,
} from "./http-transport.js";
import {
  canonicalBase64,
  chainPin,
  hexAddress,
  invalidRead,
  readObject,
  U64_MAX,
  type HexAddress,
} from "./read-values.js";
import { getWasm, ready } from "./wasm-loader.js";

export interface WithdrawalProgressSigner {
  owner: string;
  /** Omit for a registered key. */
  legacyPublicKey?: Uint8Array;
  signRaw: (message: Uint8Array) => Uint8Array | Promise<Uint8Array>;
}

export interface WithdrawalProgressSession {
  owner: HexAddress;
  gateway: string;
  token: string;
  /** Gateway's upper bound in seconds; the server can invalidate it earlier. */
  expiresInSeconds: number;
}

export interface WithdrawalProgress {
  withdrawalId: bigint;
  owner: HexAddress;
  requestHeight: bigint;
  netAmount: bigint;
  status: "pending" | "completed" | "failed" | "unknown";
  milestone:
    | "unavailable"
    | "awaiting_admission"
    | "queued"
    | "paid"
    | "refund_pending"
    | "refunded"
    | "unknown";
  requestDeadline: bigint | null;
}

export interface WitnessedWithdrawalProgress {
  progress: WithdrawalProgress | null;
  witness: FinalizedReadWitness;
}

type Options = BoundedReadOptions & { transport?: ExchangeHttpTransport };

const PATH = "/v1/withdrawal-progress";
const SESSION = `${PATH}/session`;
const DOMAIN = new TextEncoder().encode("ProofWithdrawalProgressSession-v1");

function gatewayOrigin(value: string): string {
  const url = new URL(value);
  const loopback = ["127.0.0.1", "[::1]", "localhost"].includes(url.hostname);
  if (
    (url.protocol !== "https:" && !(loopback && url.protocol === "http:")) ||
    url.username ||
    url.password ||
    url.pathname !== "/" ||
    url.search ||
    url.hash
  )
    invalidRead("withdrawalProgress.gateway", "configuration");
  return url.origin;
}

function request(
  url: string,
  options: Options,
  init: Pick<RequestInit, "method" | "body" | "headers">,
  prepare?: () => Promise<void>,
) {
  const transport = options.transport ?? defaultExchangeHttpTransport;
  return boundedGatewayJson(
    url,
    (input, bounded, context) =>
      transport(input, { ...bounded, ...init, credentials: "omit" }, context),
    options,
    { purpose: "account", prepare, maxBytes: 32 * 1024 },
  );
}

function wireHex(value: unknown, length: number): string {
  if (
    typeof value !== "string" ||
    value.length !== length ||
    !/^[a-f0-9]+$/.test(value)
  )
    invalidRead("withdrawalProgress.hex");
  return value;
}

function tokenFor(token: unknown, owner: HexAddress): string {
  if (typeof token !== "string" || !token.startsWith(`${owner}.`))
    invalidRead("withdrawalProgress.token");
  wireHex(token.slice(owner.length + 1), 64);
  return token;
}

/** Request one owner signature. The result may be reused after a reload until
 * Gateway expires or revokes it. Store it only where you keep credentials. */
export async function openWithdrawalProgressSession(
  gateway: string,
  chainId: string | Uint8Array,
  signer: WithdrawalProgressSigner,
  options: Options = {},
): Promise<WithdrawalProgressSession> {
  const origin = gatewayOrigin(gateway);
  const owner = hexAddress(signer.owner);
  const chain = chainPin(
    typeof chainId === "string" ? chainIdFromString(chainId) : chainId,
  );
  const legacyPublicKey =
    signer.legacyPublicKey && bytesToHex(signer.legacyPublicKey);
  if (legacyPublicKey !== undefined) wireHex(legacyPublicKey, 64);
  const answer = readObject(
    await request(`${origin}${PATH}/challenge`, options, {
      method: "POST",
      body: "",
    }),
    "withdrawalProgress.challenge",
  );
  const challenge = wireHex(answer.challenge, 64);
  const message = new Uint8Array([
    ...DOMAIN,
    ...chain,
    ...hexToBytes(owner),
    ...hexToBytes(challenge),
  ]);
  const signature = bytesToHex(await signer.signRaw(message));
  const issued = readObject(
    await request(`${origin}${SESSION}`, options, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ owner, challenge, signature, legacyPublicKey }),
    }),
    "withdrawalProgress.session",
  );
  const { expiresInSeconds } = issued;
  if (
    typeof expiresInSeconds !== "number" ||
    !Number.isSafeInteger(expiresInSeconds) ||
    expiresInSeconds <= 0
  )
    invalidRead("withdrawalProgress.expiry");
  return {
    gateway: origin,
    owner,
    token: tokenFor(issued.token, owner),
    expiresInSeconds,
  };
}

function bearer(session: WithdrawalProgressSession): HeadersInit {
  return {
    Authorization: `Bearer ${tokenFor(session.token, hexAddress(session.owner))}`,
  };
}

export async function revokeWithdrawalProgressSession(
  session: WithdrawalProgressSession,
  options: Options = {},
): Promise<void> {
  await request(`${gatewayOrigin(session.gateway)}${SESSION}`, options, {
    method: "DELETE",
    headers: bearer(session),
  });
}

export async function readWithdrawalProgress(
  session: WithdrawalProgressSession,
  withdrawalId: bigint,
  options: Options = {},
): Promise<WitnessedWithdrawalProgress> {
  if (
    typeof withdrawalId !== "bigint" ||
    withdrawalId < 1n ||
    withdrawalId > U64_MAX
  )
    invalidRead("withdrawalProgress.withdrawalId", "configuration");
  const envelope = readObject(
    await request(
      `${gatewayOrigin(session.gateway)}${PATH}/${withdrawalId}`,
      options,
      { method: "GET", headers: bearer(session) },
      ready,
    ),
    "withdrawalProgress.envelope",
  );
  const witness = decodeFinalizedReadWitness(envelope.witness);
  const bytes = canonicalBase64(envelope.data, "withdrawalProgress.data", 4096);
  const progress = asReadError("withdrawalProgress.msgpack", () => {
    const wasm = getWasm();
    return withdrawalProgressFromWasm(
      wasm.decode_read(wasm.ReadKind.WithdrawalProgress, bytes),
    );
  });
  if (
    progress &&
    (progress.withdrawalId !== withdrawalId ||
      progress.owner !== session.owner ||
      progress.requestHeight === 0n ||
      progress.requestHeight > witness.height)
  )
    invalidRead("withdrawalProgress.payload", "binding");
  return { progress, witness };
}
