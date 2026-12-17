import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

/**
 * Field-level encryption for the few values that must never sit in plain text (SSN, the client
 * signing-code reference, EVV coordinates, payroll OAuth tokens, authenticator secrets).
 * AES-256-GCM with a key from DATA_ENCRYPTION_KEY (64 hex characters).
 *
 * Rotation (docs/hipaa-dr-runbook.md): set the new key as DATA_ENCRYPTION_KEY and the old one as
 * DATA_ENCRYPTION_KEY_PREVIOUS. New writes use the new key; reads try the new key, then the old.
 * `npm run db:rekey -- --apply` then re-encrypts every stored value under the new key, after which
 * the previous key is removed.
 */
function parseKey(name: "DATA_ENCRYPTION_KEY" | "DATA_ENCRYPTION_KEY_PREVIOUS", required: boolean): Buffer | null {
  // Trimmed and unquoted because a key pasted into a hosting dashboard usually arrives with a
  // trailing newline or a pair of quotes attached, and a key that is right but untrimmed looks
  // exactly like a key that is missing. The length is named in the error for the same reason:
  // "got 65 characters" tells you it is the newline, without printing the key itself.
  const raw = process.env[name]?.trim().replace(/^["']|["']$/g, "");
  if (!raw) {
    if (required) throw new Error(`${name} is not set. See .env.example.`);
    return null;
  }
  if (!/^[0-9a-f]{64}$/i.test(raw)) {
    throw new Error(`${name} must be 64 hex characters; got ${raw.length} character${raw.length === 1 ? "" : "s"}. See .env.example.`);
  }
  return Buffer.from(raw, "hex");
}

function key(): Buffer {
  return parseKey("DATA_ENCRYPTION_KEY", true)!;
}

function previousKey(): Buffer | null {
  return parseKey("DATA_ENCRYPTION_KEY_PREVIOUS", false);
}

function decryptWith(k: Buffer, stored: string): string {
  if (!stored.startsWith("v1:")) throw new Error("Unknown ciphertext format");
  const buf = Buffer.from(stored.slice(3), "base64");
  const iv = buf.subarray(0, 12), tag = buf.subarray(12, 28), enc = buf.subarray(28);
  const decipher = createDecipheriv("aes-256-gcm", k, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(enc), decipher.final()]).toString("utf8");
}

export function encryptField(plain: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key(), iv);
  const enc = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return `v1:${Buffer.concat([iv, cipher.getAuthTag(), enc]).toString("base64")}`;
}

export function decryptField(stored: string): string {
  try {
    return decryptWith(key(), stored);
  } catch (e) {
    const prev = previousKey();
    if (!prev) throw e;
    return decryptWith(prev, stored);
  }
}

/**
 * For the re-encryption pass: the value re-encrypted under the current key when it was written
 * under the previous one, `null` when it is already current. Throws when neither key opens it.
 */
export function rekeyField(stored: string): string | null {
  try {
    decryptWith(key(), stored);
    return null;
  } catch {
    const prev = previousKey();
    if (!prev) throw new Error("A stored value does not open with DATA_ENCRYPTION_KEY and no DATA_ENCRYPTION_KEY_PREVIOUS is set.");
    return encryptField(decryptWith(prev, stored));
  }
}

export function formatSsn(digits: string): string {
  return `${digits.slice(0, 3)}-${digits.slice(3, 5)}-${digits.slice(5)}`;
}

/**
 * Whole-file encryption for uploads that must never sit in plain bytes (onboarding ID cards).
 * Layout: "EVVENC1" magic, 12-byte IV, 16-byte tag, ciphertext. `getFile` recognises the magic and
 * decrypts transparently, so a reader never needs to know which files were sealed.
 */
const FILE_MAGIC = Buffer.from("EVVENC1", "ascii");

export function isSealedBytes(bytes: Uint8Array): boolean {
  return bytes.byteLength > FILE_MAGIC.length + 28 && Buffer.from(bytes.subarray(0, FILE_MAGIC.length)).equals(FILE_MAGIC);
}

export function sealBytes(plain: Uint8Array): Uint8Array {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key(), iv);
  const enc = Buffer.concat([cipher.update(plain), cipher.final()]);
  return new Uint8Array(Buffer.concat([FILE_MAGIC, iv, cipher.getAuthTag(), enc]));
}

function openWith(k: Buffer, sealed: Uint8Array): Uint8Array {
  const buf = Buffer.from(sealed);
  const o = FILE_MAGIC.length;
  const iv = buf.subarray(o, o + 12), tag = buf.subarray(o + 12, o + 28), enc = buf.subarray(o + 28);
  const decipher = createDecipheriv("aes-256-gcm", k, iv);
  decipher.setAuthTag(tag);
  return new Uint8Array(Buffer.concat([decipher.update(enc), decipher.final()]));
}

export function openBytes(sealed: Uint8Array): Uint8Array {
  try {
    return openWith(key(), sealed);
  } catch (e) {
    const prev = previousKey();
    if (!prev) throw e;
    return openWith(prev, sealed);
  }
}
