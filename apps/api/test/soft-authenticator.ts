import { createHash, generateKeyPairSync, randomBytes, sign, type KeyObject } from "node:crypto";

/**
 * Test-only software WebAuthn authenticator (no extra package): an ES256 (P-256) key that answers registration
 * ("none" attestation) and sign-in requests the way a browser + platform authenticator would, so the staff passkey
 * routes can be tested end to end. Options and answers use the JSON shape of @simplewebauthn (base64url fields).
 */

const b64url = (b: Buffer | Uint8Array) => Buffer.from(b).toString("base64url");

// Minimal CBOR encoder: unsigned/negative integers, byte strings, text strings and maps are all WebAuthn needs here.
type Cbor = number | string | Uint8Array | Map<Cbor, Cbor>;
function head(major: number, n: number): Buffer {
  if (n < 24) return Buffer.from([(major << 5) | n]);
  if (n < 0x100) return Buffer.from([(major << 5) | 24, n]);
  if (n < 0x10000) return Buffer.from([(major << 5) | 25, n >> 8, n & 0xff]);
  const b = Buffer.alloc(5);
  b[0] = (major << 5) | 26;
  b.writeUInt32BE(n, 1);
  return b;
}
function cbor(v: Cbor): Buffer {
  if (typeof v === "number") return v >= 0 ? head(0, v) : head(1, -1 - v);
  if (typeof v === "string") {
    const t = Buffer.from(v, "utf8");
    return Buffer.concat([head(3, t.length), t]);
  }
  if (v instanceof Uint8Array) return Buffer.concat([head(2, v.length), Buffer.from(v)]);
  const parts: Buffer[] = [head(5, v.size)];
  for (const [k, val] of v) parts.push(cbor(k), cbor(val));
  return Buffer.concat(parts);
}

export interface AnswerOptions {
  /** Origin the browser reports (default: the admin site). */
  origin?: string;
  /** Leave the "user verified" flag off (as if no fingerprint / PIN was asked). */
  noUserVerification?: boolean;
  /** Override the sign counter sent (e.g. to replay an old one). */
  counter?: number;
}

export class SoftAuthenticator {
  readonly credentialId = randomBytes(16);
  private readonly privateKey: KeyObject;
  private readonly cosePublicKey: Buffer;
  counter = 0;

  constructor(
    readonly rpID = "localhost",
    readonly origin = "http://localhost:3002",
  ) {
    const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
    this.privateKey = privateKey;
    const jwk = publicKey.export({ format: "jwk" });
    this.cosePublicKey = cbor(
      new Map<Cbor, Cbor>([
        [1, 2], // kty: EC2
        [3, -7], // alg: ES256
        [-1, 1], // crv: P-256
        [-2, Buffer.from(jwk.x!, "base64url")],
        [-3, Buffer.from(jwk.y!, "base64url")],
      ]),
    );
  }

  get id() {
    return b64url(this.credentialId);
  }

  private authData(flags: number, counter: number, attested?: Buffer) {
    const c = Buffer.alloc(4);
    c.writeUInt32BE(counter);
    return Buffer.concat([
      createHash("sha256").update(this.rpID).digest(),
      Buffer.from([flags]),
      c,
      ...(attested ? [attested] : []),
    ]);
  }

  /** Answer to navigator.credentials.create() options. */
  register(options: { challenge: string }, o: AnswerOptions = {}) {
    const clientDataJSON = Buffer.from(
      JSON.stringify({ type: "webauthn.create", challenge: options.challenge, origin: o.origin ?? this.origin, crossOrigin: false }),
    );
    const len = Buffer.alloc(2);
    len.writeUInt16BE(this.credentialId.length);
    const attested = Buffer.concat([Buffer.alloc(16), len, this.credentialId, this.cosePublicKey]);
    // UP (0x01) + UV (0x04) + AT (0x40)
    const authData = this.authData(0x41 | (o.noUserVerification ? 0 : 0x04), this.counter, attested);
    const attestationObject = cbor(
      new Map<Cbor, Cbor>([
        ["fmt", "none"],
        ["attStmt", new Map()],
        ["authData", authData],
      ]),
    );
    return {
      id: this.id,
      rawId: this.id,
      type: "public-key",
      response: {
        clientDataJSON: b64url(clientDataJSON),
        attestationObject: b64url(attestationObject),
        transports: ["internal"],
      },
      clientExtensionResults: {},
    };
  }

  /** Answer to navigator.credentials.get() options (signs with this key, whatever credential the options list). */
  assert(options: { challenge: string }, o: AnswerOptions = {}) {
    this.counter += 1;
    const clientDataJSON = Buffer.from(
      JSON.stringify({ type: "webauthn.get", challenge: options.challenge, origin: o.origin ?? this.origin, crossOrigin: false }),
    );
    const authData = this.authData(0x01 | (o.noUserVerification ? 0 : 0x04), o.counter ?? this.counter);
    const signature = sign(
      "sha256",
      Buffer.concat([authData, createHash("sha256").update(clientDataJSON).digest()]),
      this.privateKey,
    );
    return {
      id: this.id,
      rawId: this.id,
      type: "public-key",
      response: {
        clientDataJSON: b64url(clientDataJSON),
        authenticatorData: b64url(authData),
        signature: b64url(signature),
      },
      clientExtensionResults: {},
    };
  }

  /** The COSE public key, base64url (for planting a row directly in a table). */
  get publicKeyB64url() {
    return b64url(this.cosePublicKey);
  }
}
