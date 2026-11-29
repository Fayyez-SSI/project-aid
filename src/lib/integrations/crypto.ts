import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { config } from "@/lib/config";

/**
 * Envelope for integration secrets at rest: AES-256-GCM with a server-held key.
 * The additional authenticated data binds a ciphertext to its row (connection id and
 * owner), so a ciphertext copied into another row, or edited, fails to decrypt.
 *
 * Format: v1.<iv>.<tag>.<ciphertext>, each part base64url.
 */

const VERSION = "v1";
const DEV_KEY = Buffer.alloc(32, "project-aid-development-only-key");

export class CredentialKeyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CredentialKeyError";
  }
}

/** Accepts a 32-byte key as base64, base64url or hex. */
export function parseKey(raw: string): Buffer {
  const trimmed = raw.trim();
  const candidates = [/^[0-9a-f]{64}$/i.test(trimmed) ? Buffer.from(trimmed, "hex") : null, Buffer.from(trimmed, "base64")];
  const key = candidates.find((candidate) => candidate && candidate.length === 32);
  if (!key) throw new CredentialKeyError("CREDENTIALS_ENCRYPTION_KEY must be 32 random bytes, base64 encoded (for example `openssl rand -base64 32`).");
  return key;
}

/** The configured key. A fixed development key is used outside production only. */
export function credentialsKey(): Buffer {
  const raw = config.credentialsKey;
  if (raw) return parseKey(raw);
  if (config.isProduction) throw new CredentialKeyError("Saving credentials is disabled: set CREDENTIALS_ENCRYPTION_KEY on the server.");
  return DEV_KEY;
}

export function encryptSecrets(secrets: Record<string, string>, aad: string, key: Buffer = credentialsKey()): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(Buffer.from(aad, "utf8"));
  const body = Buffer.concat([cipher.update(JSON.stringify(secrets), "utf8"), cipher.final()]);
  return [VERSION, iv.toString("base64url"), cipher.getAuthTag().toString("base64url"), body.toString("base64url")].join(".");
}

/** Throws when the payload was tampered with, belongs to another row, or uses another key. */
export function decryptSecrets(payload: string, aad: string, key: Buffer = credentialsKey()): Record<string, string> {
  const [version, iv, tag, body] = payload.split(".");
  if (version !== VERSION || !iv || !tag || !body) throw new Error("Unrecognised credential format");
  const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(iv, "base64url"));
  decipher.setAAD(Buffer.from(aad, "utf8"));
  decipher.setAuthTag(Buffer.from(tag, "base64url"));
  const text = Buffer.concat([decipher.update(Buffer.from(body, "base64url")), decipher.final()]).toString("utf8");
  const parsed = JSON.parse(text) as unknown;
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("Unrecognised credential payload");
  return Object.fromEntries(Object.entries(parsed as Record<string, unknown>).filter((entry): entry is [string, string] => typeof entry[1] === "string"));
}

export function aadFor(connectionId: string, ownerKey: string): string {
  return `${connectionId}:${ownerKey}`;
}

/** Safe to show: "ends in 1a2b" for tokens, the host for URLs. */
export function hintFor(value: string): string {
  const trimmed = value.trim();
  if (/^https?:\/\//i.test(trimmed)) {
    try {
      return `URL on ${new URL(trimmed).hostname}`;
    } catch {
      return "saved";
    }
  }
  return trimmed.length >= 12 ? `ends in ${trimmed.slice(-4)}` : "saved";
}
