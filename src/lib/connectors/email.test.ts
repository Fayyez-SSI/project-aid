import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetEmailTransport, sendSystemEmail } from "./messengers";

const { sendMail, createTransport } = vi.hoisted(() => {
  const sendMail = vi.fn();
  return { sendMail, createTransport: vi.fn(() => ({ sendMail })) };
});
vi.mock("nodemailer", () => ({ default: { createTransport }, createTransport }));

beforeEach(() => {
  resetEmailTransport();
  sendMail.mockReset();
  createTransport.mockClear();
  vi.stubEnv("SMTP_HOST", "smtp.gmail.com");
  vi.stubEnv("SMTP_PORT", "");
  vi.stubEnv("SMTP_SECURE", "");
  vi.stubEnv("SMTP_USER", "aid.bot@gmail.com");
  vi.stubEnv("SMTP_PASSWORD", "abcd efgh ijkl mnop");
  vi.stubEnv("EMAIL_FROM", "");
  vi.stubEnv("RESEND_API_KEY", "re_should_not_be_used");
});

afterEach(() => vi.unstubAllEnvs());

const mail = { to: "pd@example.com", subject: "Hello", text: "Body" };

describe("SMTP email", () => {
  it("sends through Gmail over TLS from the SMTP account", async () => {
    sendMail.mockResolvedValue({ messageId: "1" });
    expect(await sendSystemEmail(mail)).toEqual({ channel: "email", status: "sent" });
    expect(createTransport).toHaveBeenCalledWith(expect.objectContaining({ host: "smtp.gmail.com", port: 465, secure: true, auth: { user: "aid.bot@gmail.com", pass: "abcdefghijklmnop" } }));
    expect(sendMail).toHaveBeenCalledWith(expect.objectContaining({ from: "Project Aid <aid.bot@gmail.com>", to: "pd@example.com", subject: "Hello" }));
    await sendSystemEmail(mail);
    expect(createTransport).toHaveBeenCalledTimes(1);
  });

  it("explains a rejected Gmail login and never echoes the account", async () => {
    sendMail.mockRejectedValue(new Error("Invalid login: 535-5.7.8 Username and Password not accepted for aid.bot@gmail.com"));
    const result = await sendSystemEmail(mail);
    expect(result).toMatchObject({ status: "failed", detail: expect.stringMatching(/app password/) });
    expect(JSON.stringify(result)).not.toContain("aid.bot@gmail.com");
  });

  it("redacts the account from other errors", async () => {
    sendMail.mockRejectedValue(new Error("Greeting never received from aid.bot@gmail.com"));
    const result = await sendSystemEmail(mail);
    expect(result.detail).toContain("[user]");
    expect(result.detail).not.toContain("aid.bot@gmail.com");
  });

  it("is a stub, not an error, when nothing is configured", async () => {
    vi.stubEnv("SMTP_HOST", "");
    vi.stubEnv("RESEND_API_KEY", "");
    const result = await sendSystemEmail(mail);
    expect(result.status).toBe("stubbed");
    expect(createTransport).not.toHaveBeenCalled();
  });
});
