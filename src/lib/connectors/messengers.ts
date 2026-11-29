import { config } from "@/lib/config";
import type { MessageChannel } from "@/lib/types";
import type { Messenger, OutboundMessage, SendResult } from "./types";
import { errorDetail, requestJson } from "./http";

function stubbed(channel: MessageChannel, detail: string): SendResult {
  return { channel, status: "stubbed", detail };
}

function failed(channel: MessageChannel, err: unknown): SendResult {
  return { channel, status: "failed", detail: errorDetail(err) };
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/** Slack mrkdwn only needs these three characters escaped. */
function escapeSlack(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

export const inAppMessenger: Messenger = {
  channel: "in_app",
  label: "In-app inbox",
  isConfigured: () => true,
  async send() {
    return { channel: "in_app", status: "sent" };
  },
};

/** A short notice for a chat channel. */
export interface ChatCard {
  subject: string;
  /** Who and what it is about, shown under the subject. */
  context: string;
  body: string;
  replyUrl?: string;
}

export async function postTeamsCard(url: string, card: ChatCard): Promise<SendResult> {
  const payload = {
    type: "message",
    attachments: [
      {
        contentType: "application/vnd.microsoft.card.adaptive",
        content: {
          $schema: "http://adaptivecards.io/schemas/adaptive-card.json",
          type: "AdaptiveCard",
          version: "1.4",
          body: [
            { type: "TextBlock", text: card.subject, weight: "Bolder", size: "Medium", wrap: true },
            { type: "TextBlock", text: card.context, isSubtle: true, wrap: true },
            { type: "TextBlock", text: card.body, wrap: true },
          ],
          actions: card.replyUrl ? [{ type: "Action.OpenUrl", title: "Answer", url: card.replyUrl }] : [],
        },
      },
    ],
  };
  try {
    await requestJson(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) }).catch((err: unknown) => {
      // Webhooks often answer with plain text ("1"), which is not JSON; that is still success.
      if (err instanceof Error && err.message === "response was not valid JSON") return {};
      throw err;
    });
    return { channel: "teams", status: "sent" };
  } catch (err) {
    return failed("teams", err);
  }
}

export async function postSlackCard(url: string, card: ChatCard): Promise<SendResult> {
  const blocks: unknown[] = [
    { type: "header", text: { type: "plain_text", text: card.subject.slice(0, 150) } },
    { type: "section", text: { type: "mrkdwn", text: escapeSlack(`*${card.context}*\n${card.body}`).slice(0, 2900) } },
  ];
  if (card.replyUrl) {
    blocks.push({ type: "actions", elements: [{ type: "button", text: { type: "plain_text", text: "Answer" }, url: card.replyUrl, style: "primary" }] });
  }
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text: card.subject, blocks }),
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) return { channel: "slack", status: "failed", detail: `HTTP ${res.status} from Slack webhook` };
    return { channel: "slack", status: "sent" };
  } catch (err) {
    return failed("slack", err);
  }
}

export const teamsMessenger: Messenger = {
  channel: "teams",
  label: "Microsoft Teams",
  isConfigured: () => Boolean(config.teamsWebhookUrl),
  async send(message: OutboundMessage) {
    const url = message.webhookUrl ?? config.teamsWebhookUrl;
    if (!url) return stubbed("teams", "No Teams webhook: choose a Teams connection in the project's notification settings (or set TEAMS_WEBHOOK_URL).");
    return postTeamsCard(url, { subject: message.subject, context: `For ${message.to.name} - ${message.project.name}`, body: message.body, replyUrl: message.replyUrl });
  },
};

export const slackMessenger: Messenger = {
  channel: "slack",
  label: "Slack",
  isConfigured: () => Boolean(config.slackWebhookUrl),
  async send(message: OutboundMessage) {
    const url = message.webhookUrl ?? config.slackWebhookUrl;
    if (!url) return stubbed("slack", "No Slack webhook: choose a Slack connection in the project's notification settings (or set SLACK_WEBHOOK_URL).");
    return postSlackCard(url, { subject: message.subject, context: `${message.to.name} (${message.project.name})`, body: message.body, replyUrl: message.replyUrl });
  },
};

// --- email -------------------------------------------------------------------------

export interface SystemEmail {
  to: string;
  subject: string;
  text: string;
  html?: string;
}

type Transport = { sendMail(mail: Record<string, unknown>): Promise<unknown> };
let transport: { signature: string; transport: Transport } | undefined;

async function smtpTransport(smtp: NonNullable<typeof config.smtp>): Promise<Transport> {
  const signature = `${smtp.host}:${smtp.port}:${smtp.secure}:${smtp.user ?? ""}:${smtp.password?.length ?? 0}`;
  if (transport?.signature === signature) return transport.transport;
  const nodemailer = await import("nodemailer");
  const created = nodemailer.createTransport({
    host: smtp.host,
    port: smtp.port,
    secure: smtp.secure,
    auth: smtp.user ? { user: smtp.user, pass: smtp.password ?? "" } : undefined,
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 20_000,
  });
  transport = { signature, transport: created };
  return created;
}

/** Test helper. */
export function resetEmailTransport(): void {
  transport = undefined;
}

/** SMTP errors can echo the login; keep only the reason. */
function smtpDetail(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err);
  const user = config.smtp?.user;
  const cleaned = (user ? raw.split(user).join("[user]") : raw).replace(/\s+/g, " ").slice(0, 200);
  if (/535|Username and Password not accepted|Invalid login/i.test(raw)) return "The mail server rejected the login. For Gmail, use an app password (Google Account > Security > App passwords), not your normal password.";
  return cleaned;
}

/** Sends email as the platform (SMTP first, then Resend). Never throws. */
export async function sendSystemEmail(mail: SystemEmail): Promise<SendResult> {
  const smtp = config.smtp;
  if (smtp) {
    try {
      const sender = await smtpTransport(smtp);
      await sender.sendMail({ from: config.emailFrom, to: mail.to, subject: mail.subject, text: mail.text, html: mail.html });
      return { channel: "email", status: "sent" };
    } catch (err) {
      return { channel: "email", status: "failed", detail: smtpDetail(err) };
    }
  }
  const key = config.resendApiKey;
  if (key) {
    try {
      await requestJson("https://api.resend.com/emails", {
        method: "POST",
        headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
        body: JSON.stringify({ from: config.emailFrom, to: [mail.to], subject: mail.subject, text: mail.text, html: mail.html }),
      });
      return { channel: "email", status: "sent" };
    } catch (err) {
      return failed("email", err);
    }
  }
  return stubbed("email", "Email is not set up. Set SMTP_HOST, SMTP_USER and SMTP_PASSWORD (or RESEND_API_KEY) on the server.");
}

export const emailMessenger: Messenger = {
  channel: "email",
  label: "Email",
  isConfigured: () => config.emailConfigured,
  async send(message: OutboundMessage) {
    if (!message.to.email) return { channel: "email", status: "failed", detail: `${message.to.name} has no email address.` };
    const text = message.replyUrl ? `${message.body}\n\nAnswer here: ${message.replyUrl}` : message.body;
    const html =
      `<p>Hi ${escapeHtml(message.to.name)},</p>` +
      `<div style="white-space:pre-wrap">${escapeHtml(message.body)}</div>` +
      (message.replyUrl ? `<p><a href="${escapeHtml(message.replyUrl)}">Answer this question</a></p>` : "") +
      `<p style="color:#666;font-size:12px">${escapeHtml(message.project.name)} - sent by Project Aid</p>`;
    return sendSystemEmail({ to: message.to.email, subject: message.subject, text, html });
  },
};
