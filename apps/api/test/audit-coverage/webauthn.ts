import { createHash, generateKeyPairSync, randomBytes } from "node:crypto";

/**
 * A software passkey for tests: answers navigator.credentials.create() options the way a platform authenticator
 * with user verification would ("none" attestation, ES256 key). Just enough CBOR for the attestation object.
 */

type Cbor = number | string | Uint8Array | Map<number | string, Cbor>;

function head(major: number, n: number): number[] {
  if (n < 24) return [(major << 5) | n];
  if (n < 0x100) return [(major << 5) | 24, n];
  if (n < 0x10000) return [(major << 5) | 25, n >> 8, n & 0xff];
  return [(major << 5) | 26, (n >>> 24) & 0xff, (n >> 16) & 0xff, (n >> 8) & 0xff, n & 0xff];
}

function cbor(v: Cbor): Buffer {
  if (typeof v === "number") return Buffer.from(v >= 0 ? head(0, v) : head(1, -1 - v));
  if (typeof v === "string") {
    const b = Buffer.from(v, "utf8");
    return Buffer.concat([Buffer.from(head(3, b.length)), b]);
  }
  if (v instanceof Uint8Array) return Buffer.concat([Buffer.from(head(2, v.length)), v]);
  return Buffer.concat([Buffer.from(head(5, v.size)), ...[...v].flatMap(([k, x]) => [cbor(k), cbor(x)])]);
}

const b64url = (b: Buffer) => b.toString("base64url");

/** The browser's answer to registration `options` (as passkeyAddStart returns them), from `origin`. */
export function softPasskeyAttestation(options: Record<string, unknown>, origin: string) {
  const rpId = (options.rp as { id: string }).id;
  const challenge = options.challenge as string;
  const { publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const jwk = publicKey.export({ format: "jwk" }) as { x: string; y: string };
  const coseKey = cbor(
    new Map<number, Cbor>([
      [1, 2], // kty: EC2
      [3, -7], // alg: ES256
      [-1, 1], // crv: P-256
      [-2, Buffer.from(jwk.x, "base64url")],
      [-3, Buffer.from(jwk.y, "base64url")],
    ]),
  );
  const credId = randomBytes(32);
  const authData = Buffer.concat([
    createHash("sha256").update(rpId).digest(),
    Buffer.from([0x45]), // user present + user verified + attested credential data
    Buffer.alloc(4), // sign count
    Buffer.alloc(16), // AAGUID
    Buffer.from([credId.length >> 8, credId.length & 0xff]),
    credId,
    coseKey,
  ]);
  const attestationObject = cbor(new Map<string, Cbor>([["fmt", "none"], ["attStmt", new Map()], ["authData", authData]]));
  const clientDataJSON = Buffer.from(JSON.stringify({ type: "webauthn.create", challenge, origin, crossOrigin: false }), "utf8");
  return {
    id: b64url(credId),
    rawId: b64url(credId),
    type: "public-key",
    response: { clientDataJSON: b64url(clientDataJSON), attestationObject: b64url(attestationObject), transports: ["internal"] },
    clientExtensionResults: {},
  };
}
