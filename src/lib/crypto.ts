import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

export type Sealed = { ciphertext: Uint8Array<ArrayBuffer>; iv: Uint8Array<ArrayBuffer>; authTag: Uint8Array<ArrayBuffer>; keyVersion: number };

// ENCRYPTION_KEY is the current key (version ENCRYPTION_KEY_VERSION, default 1).
// Older keys stay readable via ENCRYPTION_KEY_V<n> until re-encrypted.
function keyring(source: NodeJS.ProcessEnv = process.env) {
  const current = Number(source.ENCRYPTION_KEY_VERSION ?? 1);
  const keys = new Map<number, Buffer>();
  const add = (version: number, b64: string | undefined) => {
    if (!b64) return;
    const key = Buffer.from(b64, "base64");
    if (key.length !== 32) throw new Error(`Encryption key v${version} must be 32 bytes (base64).`);
    keys.set(version, key);
  };
  for (const [name, value] of Object.entries(source)) {
    const m = /^ENCRYPTION_KEY_V(\d+)$/.exec(name);
    if (m) add(Number(m[1]), value);
  }
  add(current, source.ENCRYPTION_KEY);
  if (!keys.has(current)) throw new Error("ENCRYPTION_KEY is not set.");
  return { current, keys };
}

const bytes = (b: Buffer) => new Uint8Array(b);

export function encryptSecret(plaintext: string, aad: string, source?: NodeJS.ProcessEnv): Sealed {
  const { current, keys } = keyring(source);
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", keys.get(current)!, iv);
  cipher.setAAD(Buffer.from(aad));
  const ciphertext = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  return { ciphertext: bytes(ciphertext), iv: bytes(iv), authTag: bytes(cipher.getAuthTag()), keyVersion: current };
}

export function decryptSecret(sealed: Sealed, aad: string, source?: NodeJS.ProcessEnv): string {
  const { keys } = keyring(source);
  const key = keys.get(sealed.keyVersion);
  if (!key) throw new Error(`No encryption key for version ${sealed.keyVersion}.`);
  const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(sealed.iv));
  decipher.setAAD(Buffer.from(aad));
  decipher.setAuthTag(Buffer.from(sealed.authTag));
  return Buffer.concat([decipher.update(Buffer.from(sealed.ciphertext)), decipher.final()]).toString("utf8");
}

export const needsReencrypt = (keyVersion: number, source?: NodeJS.ProcessEnv) =>
  keyVersion !== keyring(source).current;

const b64 = (u: Uint8Array) => Buffer.from(u).toString("base64url");
const unb64 = (s: string) => new Uint8Array(Buffer.from(s, "base64url"));

/** Seals a short secret into one string column: `v<version>.<iv>.<tag>.<ciphertext>`. */
export function sealString(plaintext: string, aad: string, source?: NodeJS.ProcessEnv) {
  const s = encryptSecret(plaintext, aad, source);
  return `v${s.keyVersion}.${b64(s.iv)}.${b64(s.authTag)}.${b64(s.ciphertext)}`;
}

export function openString(sealed: string, aad: string, source?: NodeJS.ProcessEnv) {
  const m = /^v(\d+)\.([\w-]+)\.([\w-]+)\.([\w-]*)$/.exec(sealed);
  if (!m) throw new Error("Malformed sealed value.");
  return decryptSecret({ keyVersion: Number(m[1]), iv: unb64(m[2]!), authTag: unb64(m[3]!), ciphertext: unb64(m[4]!) }, aad, source);
}
