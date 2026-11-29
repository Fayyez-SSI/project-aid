import { randomBytes } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { aadFor, credentialsKey, decryptSecrets, encryptSecrets, hintFor, parseKey } from "./crypto";

afterEach(() => vi.unstubAllEnvs());

const key = randomBytes(32);
const secrets = { token: "github_pat_abcdefghijklmnop", webhookSecret: "s3cret" };

describe("credential encryption", () => {
  it("round-trips and never contains the plaintext", () => {
    const payload = encryptSecrets(secrets, aadFor("c1", "u1"), key);
    expect(payload.startsWith("v1.")).toBe(true);
    expect(payload).not.toContain("github_pat");
    expect(decryptSecrets(payload, aadFor("c1", "u1"), key)).toEqual(secrets);
  });

  it("uses a fresh IV every time", () => {
    expect(encryptSecrets(secrets, "a", key)).not.toBe(encryptSecrets(secrets, "a", key));
  });

  it("rejects a ciphertext moved to another row or owner", () => {
    const payload = encryptSecrets(secrets, aadFor("c1", "u1"), key);
    expect(() => decryptSecrets(payload, aadFor("c1", "u2"), key)).toThrow();
    expect(() => decryptSecrets(payload, aadFor("c2", "u1"), key)).toThrow();
  });

  it("rejects tampering and the wrong key", () => {
    const payload = encryptSecrets(secrets, "aad", key);
    const [v, iv, tag, body] = payload.split(".");
    const flipped = Buffer.from(body, "base64url");
    flipped[0] ^= 1;
    expect(() => decryptSecrets([v, iv, tag, flipped.toString("base64url")].join("."), "aad", key)).toThrow();
    expect(() => decryptSecrets(payload, "aad", randomBytes(32))).toThrow();
    expect(() => decryptSecrets("v2.x.y.z", "aad", key)).toThrow(/format/);
  });

  it("accepts base64 or hex keys of 32 bytes only", () => {
    expect(parseKey(key.toString("base64")).equals(key)).toBe(true);
    expect(parseKey(key.toString("hex")).equals(key)).toBe(true);
    expect(() => parseKey("too-short")).toThrow(/32 random bytes/);
  });

  it("refuses to fall back to the development key in production", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("CREDENTIALS_ENCRYPTION_KEY", "");
    expect(() => credentialsKey()).toThrow(/CREDENTIALS_ENCRYPTION_KEY/);
    vi.stubEnv("CREDENTIALS_ENCRYPTION_KEY", key.toString("base64"));
    expect(credentialsKey().equals(key)).toBe(true);
  });

  it("hints reveal only the last characters or the host", () => {
    expect(hintFor("github_pat_abcdefghijklmnop")).toBe("ends in mnop");
    expect(hintFor("https://hooks.slack.com/services/T0/B0/XYZ")).toBe("URL on hooks.slack.com");
    expect(hintFor("short")).toBe("saved");
  });
});
