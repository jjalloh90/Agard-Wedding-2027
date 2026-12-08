import express from "express";
import { createServer as createViteServer } from "vite";
import path from "path";
import fs from "fs";
import crypto from "crypto";
import { fileURLToPath } from "url";
import { Resend } from "resend";
import nodemailer, { type Transporter } from "nodemailer";
import dotenv from "dotenv";

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

let resend: Resend | null = null;
let gmailTransporter: Transporter | null = null;
let gmailTransporterKey = "";

function getResend() {
  if (!resend) {
    const apiKey = process.env.RESEND_API_KEY;
    if (!apiKey) {
      throw new Error("RESEND_API_KEY environment variable is required");
    }
    resend = new Resend(apiKey);
  }
  return resend;
}

const DEFAULT_FROM_EMAIL = "Jenneba & Troy <onboarding@resend.dev>";

function getEmailConfig(): {
  provider: "gmail" | "resend" | "none";
  configured: boolean;
  fromEmail: string;
  replyTo: string;
  isTestSender: boolean;
} {
  const resendKey = (process.env.RESEND_API_KEY || "").trim();
  const resendFrom = (process.env.RESEND_FROM_EMAIL || "").trim();
  const hasVerifiedResendDomain =
    Boolean(resendKey) && Boolean(resendFrom) && !resendFrom.includes("onboarding@resend.dev");

  // 1. Prefer verified custom-domain Resend (SPF/DKIM/DMARC = best inbox placement)
  if (hasVerifiedResendDomain) {
    return {
      provider: "resend",
      configured: true,
      fromEmail: resendFrom,
      replyTo: "tjagard90@gmail.com",
      isTestSender: false,
    };
  }

  // 2. Next, use Gmail SMTP if configured
  const gmailUser = (process.env.GMAIL_USER || "").trim();
  const gmailPass = (process.env.GMAIL_APP_PASSWORD || "").replace(/\s+/g, "");

  if (gmailUser && gmailPass) {
    const senderName = (process.env.GMAIL_FROM_NAME || "Jenneba & Troy").trim();
    return {
      provider: "gmail",
      configured: true,
      fromEmail: `${senderName} <${gmailUser}>`,
      replyTo: gmailUser,
      isTestSender: false,
    };
  }

  // 3. Fallback to Resend test sender if only RESEND_API_KEY is set
  if (resendKey) {
    const fromEmail = resendFrom || DEFAULT_FROM_EMAIL;
    return {
      provider: "resend",
      configured: true,
      fromEmail,
      replyTo: "tjagard90@gmail.com",
      isTestSender: fromEmail.includes("onboarding@resend.dev"),
    };
  }

  return {
    provider: "none",
    configured: false,
    fromEmail: "",
    replyTo: "tjagard90@gmail.com",
    isTestSender: false,
  };
}

function getGmailTransporter(): Transporter {
  const gmailUser = (process.env.GMAIL_USER || "").trim();
  const gmailPass = (process.env.GMAIL_APP_PASSWORD || "").replace(/\s+/g, "");
  const key = `${gmailUser}:${gmailPass.length}`;

  if (!gmailTransporter || gmailTransporterKey !== key) {
    gmailTransporter = nodemailer.createTransport({
      service: "gmail",
      pool: true,
      maxConnections: 3,
      maxMessages: 100,
      auth: {
        user: gmailUser,
        pass: gmailPass,
      },
    });
    gmailTransporterKey = key;
  }

  return gmailTransporter;
}

async function sendWeddingEmail(params: {
  to: string;
  subject: string;
  html: string;
  text?: string;
  replyTo?: string;
  flyerBuffer?: Buffer | null;
}): Promise<{ ok: boolean; error?: string }> {
  const config = getEmailConfig();

  if (!config.configured) {
    return {
      ok: false,
      error: "Email is not configured. Set GMAIL_USER and GMAIL_APP_PASSWORD (or RESEND_API_KEY) in Environment Variables.",
    };
  }

  if (config.provider === "gmail") {
    try {
      const transporter = getGmailTransporter();
      await transporter.sendMail({
        from: config.fromEmail,
        to: params.to,
        replyTo: params.replyTo || config.replyTo,
        subject: params.subject,
        html: params.html,
        text: params.text,
        attachments: params.flyerBuffer
          ? [
              {
                filename: "save-the-date-flyer.jpg",
                content: params.flyerBuffer,
                contentType: "image/jpeg",
                cid: "save-the-date-flyer",
                contentDisposition: "inline",
              },
            ]
          : undefined,
      });
      return { ok: true };
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : "Gmail failed to send message.";
      return { ok: false, error: message };
    }
  }

  try {
    const resendClient = getResend();
    const response = await resendClient.emails.send({
      from: config.fromEmail,
      to: params.to,
      replyTo: params.replyTo || config.replyTo,
      subject: params.subject,
      html: params.html,
      text: params.text,
      attachments: params.flyerBuffer
        ? [
            {
              content: params.flyerBuffer,
              filename: "save-the-date-flyer.jpg",
              contentType: "image/jpeg",
              contentId: "save-the-date-flyer",
            },
          ]
        : undefined,
    });

    if (response.error) {
      return {
        ok: false,
        error: response.error.message || "Email provider rejected the message.",
      };
    }

    return { ok: true };
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Failed to send email.";
    return { ok: false, error: message };
  }
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function getAdminPasscode(): string {
  return process.env.SAVE_THE_DATE_PASSCODE || "jennebatroy2027";
}

const FLYER_RELATIVE_PATH = path.join("public", "assets", "aistudio", "IMG_1284_cd807af0.JPG");

function getSaveTheDateFlyerBuffer(): Buffer | null {
  const flyerPath = path.join(process.cwd(), FLYER_RELATIVE_PATH);
  if (fs.existsSync(flyerPath)) {
    return fs.readFileSync(flyerPath);
  }
  return null;
}

type AvailabilityStatus = "yes" | "maybe" | "no";

interface PartyMemberAvailability {
  name: string;
  status: AvailabilityStatus;
}

interface AvailabilityRecord {
  id: string;
  name: string;
  email: string;
  status: AvailabilityStatus;
  partySize: number;
  availableCount: number;
  maybeCount: number;
  noCount: number;
  partyMembers?: PartyMemberAvailability[];
  note: string;
  createdAt: string;
  updatedAt: string;
}

function inferPartySizeFromName(name: string): number {
  const trimmed = name.trim();
  if (!trimmed) return 1;
  const parts = trimmed
    .split(/\s*&\s*|\s+and\s+|\s*\+\s*/i)
    .map((p) => p.trim())
    .filter(Boolean);
  return Math.max(1, Math.min(12, parts.length));
}

function normalizeAvailabilityRecord(raw: Partial<AvailabilityRecord>): AvailabilityRecord {
  const status: AvailabilityStatus =
    raw.status === "yes" || raw.status === "maybe" || raw.status === "no" ? raw.status : "yes";
  const members = Array.isArray(raw.partyMembers)
    ? raw.partyMembers
        .filter(
          (m): m is PartyMemberAvailability =>
            Boolean(m) &&
            typeof m.name === "string" &&
            (m.status === "yes" || m.status === "maybe" || m.status === "no")
        )
        .map((m) => ({ name: m.name.trim(), status: m.status }))
    : undefined;

  if (members && members.length > 0) {
    const availableCount = members.filter((m) => m.status === "yes").length;
    const maybeCount = members.filter((m) => m.status === "maybe").length;
    const noCount = members.filter((m) => m.status === "no").length;
    const derivedStatus: AvailabilityStatus =
      availableCount > 0 ? "yes" : maybeCount > 0 ? "maybe" : "no";

    return {
      id: String(raw.id || `${Date.now()}`),
      name: String(raw.name || members.map((m) => m.name).join(" & ")),
      email: String(raw.email || ""),
      status: derivedStatus,
      partySize: members.length,
      availableCount,
      maybeCount,
      noCount,
      partyMembers: members,
      note: String(raw.note || ""),
      createdAt: String(raw.createdAt || new Date().toISOString()),
      updatedAt: String(raw.updatedAt || new Date().toISOString()),
    };
  }

  const partySize =
    typeof raw.partySize === "number" && Number.isFinite(raw.partySize)
      ? Math.max(1, Math.min(12, Math.round(raw.partySize)))
      : 1;
  const availableCount =
    typeof raw.availableCount === "number" ? raw.availableCount : status === "yes" ? partySize : 0;
  const maybeCount =
    typeof raw.maybeCount === "number" ? raw.maybeCount : status === "maybe" ? partySize : 0;
  const noCount =
    typeof raw.noCount === "number" ? raw.noCount : status === "no" ? partySize : 0;

  return {
    id: String(raw.id || `${Date.now()}`),
    name: String(raw.name || "Guest"),
    email: String(raw.email || ""),
    status,
    partySize,
    availableCount,
    maybeCount,
    noCount,
    note: String(raw.note || ""),
    createdAt: String(raw.createdAt || new Date().toISOString()),
    updatedAt: String(raw.updatedAt || new Date().toISOString()),
  };
}

function resolveDataDir(): string {
  if (process.env.DATA_DIR && process.env.DATA_DIR.trim()) {
    return process.env.DATA_DIR.trim();
  }
  if (fs.existsSync("/var/data")) {
    return "/var/data";
  }
  return path.join(process.cwd(), "data");
}

const DATA_DIR = resolveDataDir();
const AVAILABILITY_FILE = path.join(DATA_DIR, "availability-responses.json");
const INVITED_PARTIES_FILE = path.join(DATA_DIR, "invited-parties.json");
const TEXT_REMINDERS_FILE = path.join(DATA_DIR, "text-reminders.json");

interface SavedTextGuest {
  id: string;
  name: string;
  phone: string;
  email: string;
  partySize: number;
}

interface TextRemindersStore {
  guests: SavedTextGuest[];
  sentIds: string[];
  template: string;
  updatedAt: string;
}

function isValidAdminPasscode(input: unknown): boolean {
  if (typeof input !== "string") return false;
  const a = Buffer.from(input.trim().toLowerCase(), "utf8");
  const b = Buffer.from(getAdminPasscode().toLowerCase(), "utf8");
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function readTextRemindersStore(): TextRemindersStore {
  try {
    if (!fs.existsSync(TEXT_REMINDERS_FILE)) {
      return { guests: [], sentIds: [], template: "", updatedAt: "" };
    }
    const raw = fs.readFileSync(TEXT_REMINDERS_FILE, "utf8");
    const parsed = JSON.parse(raw);
    return {
      guests: Array.isArray(parsed?.guests) ? parsed.guests : [],
      sentIds: Array.isArray(parsed?.sentIds) ? parsed.sentIds : [],
      template: typeof parsed?.template === "string" ? parsed.template : "",
      updatedAt: typeof parsed?.updatedAt === "string" ? parsed.updatedAt : "",
    };
  } catch (err) {
    console.error("Failed to read text reminders store:", err);
    return { guests: [], sentIds: [], template: "", updatedAt: "" };
  }
}

function writeTextRemindersStore(store: TextRemindersStore): void {
  const dir = path.dirname(TEXT_REMINDERS_FILE);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  const tmpFile = `${TEXT_REMINDERS_FILE}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpFile, JSON.stringify(store, null, 2), "utf8");
  fs.renameSync(tmpFile, TEXT_REMINDERS_FILE);
}

interface InvitedPartyRecord {
  name: string;
  partySize: number;
  updatedAt: string;
}

function readInvitedParties(): Record<string, InvitedPartyRecord> {
  try {
    if (!fs.existsSync(INVITED_PARTIES_FILE)) {
      return {};
    }
    const raw = fs.readFileSync(INVITED_PARTIES_FILE, "utf8");
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch (err) {
    console.error("Failed to read invited parties:", err);
    return {};
  }
}

function saveInvitedParties(entries: Array<{ email: string; name: string; partySize: number }>): void {
  try {
    const dir = path.dirname(INVITED_PARTIES_FILE);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    const existing = readInvitedParties();
    const now = new Date().toISOString();
    for (const entry of entries) {
      const key = entry.email.trim().toLowerCase();
      if (!key) continue;
      existing[key] = {
        name: entry.name.trim(),
        partySize: Math.max(1, Math.min(12, Math.round(entry.partySize || 1))),
        updatedAt: now,
      };
    }
    fs.writeFileSync(INVITED_PARTIES_FILE, JSON.stringify(existing, null, 2), "utf8");
  } catch (err) {
    console.error("Failed to save invited parties:", err);
  }
}

function readAvailabilityResponses(): AvailabilityRecord[] {
  try {
    if (!fs.existsSync(AVAILABILITY_FILE)) {
      return [];
    }
    const raw = fs.readFileSync(AVAILABILITY_FILE, "utf8");
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch (err) {
    console.error("Failed to read availability responses:", err);
    return [];
  }
}

function writeAvailabilityResponses(records: AvailabilityRecord[]): void {
  const dir = path.dirname(AVAILABILITY_FILE);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  fs.writeFileSync(AVAILABILITY_FILE, JSON.stringify(records, null, 2), "utf8");
}

function buildSaveTheDateHtml({
  guestName,
  guestEmail,
  partySize,
  message,
  websiteUrl,
  hasFlyer,
  availabilityDeadline,
}: {
  guestName?: string;
  guestEmail?: string;
  partySize?: number;
  message: string;
  websiteUrl: string;
  hasFlyer: boolean;
  availabilityDeadline?: string;
}): string {
  const cleanName = guestName?.trim() || "";
  const cleanEmail = guestEmail?.trim() || "";
  const resolvedPartySize =
    typeof partySize === "number" && Number.isFinite(partySize) && partySize >= 1
      ? Math.min(12, Math.round(partySize))
      : inferPartySizeFromName(cleanName);
  const isMultiPersonParty =
    resolvedPartySize > 1 || /\b(family|household|guests)\b/i.test(cleanName);
  const safeName = cleanName ? escapeHtml(cleanName) : "";
  const greeting = safeName ? `Dear ${safeName},` : "Dear Guest,";
  const safeMessage = escapeHtml(message).replace(/\n/g, "<br />");
  const cleanDeadline =
    availabilityDeadline === undefined ? "January 31, 2027" : availabilityDeadline.trim();
  const safeDeadline = cleanDeadline ? escapeHtml(cleanDeadline) : "";
  const normalizedBaseUrl = /^https?:\/\//i.test(websiteUrl.trim())
    ? websiteUrl.trim().replace(/\/+$/, "")
    : "https://agardwedding2027.com";
  const safeUrl = escapeHtml(normalizedBaseUrl);

  const buildSurveyUrl = (choice: AvailabilityStatus): string => {
    const params = new URLSearchParams({ response: choice });
    if (cleanName) params.set("name", cleanName);
    if (cleanEmail) params.set("email", cleanEmail);
    params.set("party", String(resolvedPartySize));
    params.set("deadline", cleanDeadline);
    return escapeHtml(`${normalizedBaseUrl}/availability?${params.toString()}`);
  };

  return `<!DOCTYPE html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <meta name="x-apple-disable-message-reformatting" />
    <title>Save the Date: Jenneba &amp; Troy</title>
    <style>
      body, table, td, a {
        -webkit-text-size-adjust: 100%;
        -ms-text-size-adjust: 100%;
      }
      table, td {
        border-collapse: collapse !important;
      }
      img {
        -ms-interpolation-mode: bicubic;
        border: 0;
        height: auto;
        line-height: 100%;
        outline: none;
        text-decoration: none;
      }
      @media only screen and (max-width: 600px) {
        .email-outer {
          padding: 12px 8px !important;
        }
        .email-card {
          padding: 24px 16px !important;
          border-width: 2px !important;
        }
        .header-block {
          padding-bottom: 18px !important;
          margin-bottom: 20px !important;
        }
        .hero-title {
          font-size: 28px !important;
          line-height: 1.15 !important;
        }
        .script-subtitle {
          font-size: 28px !important;
          line-height: 1.25 !important;
        }
        .greeting-text {
          font-size: 19px !important;
        }
        .body-copy {
          font-size: 17px !important;
          line-height: 1.7 !important;
        }
        .flyer-img {
          width: 100% !important;
          max-width: 480px !important;
          height: auto !important;
        }
        .date-box {
          padding: 18px 14px !important;
          margin-bottom: 22px !important;
        }
        .date-location {
          font-size: 18px !important;
        }
        .survey-box {
          padding: 20px 14px !important;
        }
        .cta-btn {
          display: block !important;
          width: 100% !important;
          box-sizing: border-box !important;
          padding: 16px 18px !important;
          font-size: 13px !important;
          letter-spacing: 2px !important;
        }
      }
    </style>
  </head>
  <body style="margin: 0; padding: 0; background-color: #FAFAFA; font-family: 'Georgia', serif; color: #1A1A1A;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color: #FAFAFA; width: 100%;">
      <tr>
        <td align="center" class="email-outer" style="padding: 28px 12px;">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width: 600px; width: 100%; background-color: #FFFFFF; border: 3px solid #000000;">
            <tr>
              <td class="email-card" style="padding: 36px 28px;">
                <!-- Header -->
                <div class="header-block" style="text-align: center; border-bottom: 2px solid #E7D4B5; padding-bottom: 22px; margin-bottom: 24px;">
                  <p style="margin: 0 0 8px 0; font-family: Arial, sans-serif; font-size: 11px; font-weight: 700; letter-spacing: 4px; text-transform: uppercase; color: #600010;">
                    Save The Date
                  </p>
                  <h1 class="hero-title" style="margin: 0; font-family: 'Georgia', serif; font-size: 36px; line-height: 1.15; font-weight: 400; letter-spacing: 1px; color: #000000; text-transform: uppercase;">
                    Jenneba &amp; Troy
                  </h1>
                  <p class="script-subtitle" style="margin: 8px 0 0 0; font-family: 'Great Vibes', 'Snell Roundhand', 'Apple Chancery', 'Brush Script MT', 'Segoe Script', Georgia, serif; font-size: 32px; line-height: 1.25; font-weight: 400; color: #600010;">
                    are getting married
                  </p>
                </div>

                <!-- Personalized Greeting & Message -->
                <div style="text-align: left; margin-bottom: 24px;">
                  <p class="greeting-text" style="font-family: 'Georgia', serif; font-size: 18px; font-style: italic; margin: 0 0 12px 0; color: #000000;">
                    ${greeting}
                  </p>
                  <p class="body-copy" style="font-family: 'Georgia', serif; font-size: 17px; font-style: italic; line-height: 1.7; color: #1A1A1A; margin: 0;">
                    ${safeMessage}
                  </p>
                </div>

                <!-- Centered Flyer -->
                ${
                  hasFlyer
                    ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width: 100%; margin: 0 0 24px 0;">
                        <tr>
                          <td align="center" style="padding: 0; text-align: center;">
                            <img
                              src="cid:save-the-date-flyer"
                              alt="Save the Date - Jenneba &amp; Troy | 09.11.27 | Leesburg, Virginia"
                              width="480"
                              class="flyer-img"
                              style="display: block; width: 100%; max-width: 480px; height: auto; margin: 0 auto; border: 1px solid #E7D4B5; box-sizing: border-box;"
                            />
                          </td>
                        </tr>
                      </table>`
                    : ""
                }

                <!-- Date & Location Banner -->
                <div class="date-box" style="background-color: #600010; color: #FFFFFF; padding: 22px 18px; text-align: center; margin-bottom: 24px;">
                  <p style="margin: 0 0 6px 0; font-family: Arial, sans-serif; font-size: 11px; font-weight: 700; letter-spacing: 3px; text-transform: uppercase; color: #E7D4B5;">
                    Saturday, September 11, 2027
                  </p>
                  <p class="date-location" style="margin: 0; font-family: 'Georgia', serif; font-size: 20px; letter-spacing: 1px; color: #FFFFFF;">
                    Leesburg, Virginia
                  </p>
                </div>

                <!-- Quick Availability Survey -->
                <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width: 100%; background-color: #FAF8F5; border: 1px solid #E7D4B5; margin: 0 0 26px 0;">
                  <tr>
                    <td class="survey-box" align="center" style="padding: 24px 20px; text-align: center;">
                      <p style="margin: 0 0 6px 0; font-family: Arial, sans-serif; font-size: 11px; font-weight: 700; letter-spacing: 3px; text-transform: uppercase; color: #8A6B2F;">
                        Quick Availability Check
                      </p>
                      <h2 style="margin: 0 0 8px 0; font-family: 'Georgia', serif; font-size: 21px; line-height: 1.3; font-weight: 400; color: #111111;">
                        Are you available on Saturday, September 11, 2027?
                      </h2>
                      ${
                        safeDeadline
                          ? `<p style="margin: 0 0 10px 0; font-family: Arial, sans-serif; font-size: 13px; font-weight: 700; letter-spacing: 1px; text-transform: uppercase; color: #600010;">
                              Please respond by ${safeDeadline}
                            </p>`
                          : ""
                      }
                      <p style="margin: 0 0 18px 0; font-family: Arial, sans-serif; font-size: 14px; line-height: 1.5; color: #444444;">
                        ${
                          resolvedPartySize > 1
                            ? `We have reserved ${resolvedPartySize} seats for your party. Tap an option below to confirm availability for each invited guest (formal invitation &amp; RSVP to follow):`
                            : "Tap an option below so we can get an early headcount for your seat (formal invitation &amp; RSVP to follow):"
                        }
                      </p>

                      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width: 360px; width: 100%; margin: 0 auto;">
                        <tr>
                          <td align="center" style="padding: 0 0 10px 0;">
                            <a
                              href="${buildSurveyUrl("yes")}"
                              style="display: block; width: 100%; box-sizing: border-box; background-color: #600010; color: #FFFFFF; text-decoration: none; font-family: Arial, sans-serif; font-size: 13px; font-weight: 700; letter-spacing: 2px; text-transform: uppercase; padding: 14px 16px; border: 2px solid #600010; text-align: center;"
                            >
                              ${isMultiPersonParty ? "Yes, Count Us In" : "Yes, Count Me In"}
                            </a>
                          </td>
                        </tr>
                        <tr>
                          <td align="center" style="padding: 0 0 10px 0;">
                            <a
                              href="${buildSurveyUrl("maybe")}"
                              style="display: block; width: 100%; box-sizing: border-box; background-color: #FFFFFF; color: #111111; text-decoration: none; font-family: Arial, sans-serif; font-size: 13px; font-weight: 700; letter-spacing: 2px; text-transform: uppercase; padding: 14px 16px; border: 1.5px solid #111111; text-align: center;"
                            >
                              Not Sure Yet
                            </a>
                          </td>
                        </tr>
                        <tr>
                          <td align="center" style="padding: 0;">
                            <a
                              href="${buildSurveyUrl("no")}"
                              style="display: block; width: 100%; box-sizing: border-box; background-color: #FFFFFF; color: #600010; text-decoration: none; font-family: Arial, sans-serif; font-size: 13px; font-weight: 700; letter-spacing: 2px; text-transform: uppercase; padding: 14px 16px; border: 1.5px solid #8A6B2F; text-align: center;"
                            >
                              Unable to Attend
                            </a>
                          </td>
                        </tr>
                      </table>
                    </td>
                  </tr>
                </table>

                <!-- Mobile-Friendly Full-Width CTA -->
                <div style="text-align: center; margin: 24px 0 22px 0;">
                  <a
                    href="${safeUrl}"
                    class="cta-btn"
                    style="display: inline-block; background-color: #000000; color: #FFFFFF; text-decoration: none; font-family: Arial, sans-serif; font-size: 13px; font-weight: 700; letter-spacing: 2.5px; text-transform: uppercase; padding: 16px 32px; border: 2px solid #000000; text-align: center;"
                  >
                    Visit Wedding Website
                  </a>
                </div>

                <!-- Footer -->
                <div style="border-top: 1px solid #E7D4B5; padding-top: 18px; margin-top: 24px; text-align: center;">
                  <p style="margin: 0; font-family: Arial, sans-serif; font-size: 11px; letter-spacing: 2.5px; text-transform: uppercase; color: #600010; line-height: 1.5;">
                    Formal Invitation to Follow &bull; #CaughtOffAgard
                  </p>
                </div>
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`;
}

async function startServer() {
  const app = express();
  const PORT = Number(process.env.PORT) || 3000;

  app.use(express.json({ limit: "2mb" }));

  // Verify Save the Date admin passcode & return email configuration status
  app.post("/api/save-the-dates/verify", (req, res) => {
    const { passcode } = req.body ?? {};
    if (typeof passcode !== "string" || passcode.trim().toLowerCase() !== getAdminPasscode().toLowerCase()) {
      return res.status(401).json({ success: false, message: "Incorrect clearance key." });
    }

    const emailConfig = getEmailConfig();

    return res.status(200).json({
      success: true,
      emailProvider: emailConfig.provider,
      emailConfigured: emailConfig.configured,
      fromEmail: emailConfig.fromEmail,
      isTestSender: emailConfig.isTestSender,
    });
  });

  // Fetch recorded availability survey responses for couple
  app.post("/api/save-the-dates/responses", (req, res) => {
    const { passcode } = req.body ?? {};
    if (typeof passcode !== "string" || passcode.trim().toLowerCase() !== getAdminPasscode().toLowerCase()) {
      return res.status(401).json({ success: false, message: "Unauthorized: Invalid clearance key." });
    }

    const responses = readAvailabilityResponses()
      .map((r) => normalizeAvailabilityRecord(r))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));

    const counts = {
      yes: responses.filter((r) => r.status === "yes").length,
      maybe: responses.filter((r) => r.status === "maybe").length,
      no: responses.filter((r) => r.status === "no").length,
      total: responses.length,
      guestsYes: responses.reduce((sum, r) => sum + r.availableCount, 0),
      guestsMaybe: responses.reduce((sum, r) => sum + r.maybeCount, 0),
      guestsNo: responses.reduce((sum, r) => sum + r.noCount, 0),
      guestsTotal: responses.reduce((sum, r) => sum + r.partySize, 0),
    };

    return res.status(200).json({ success: true, responses, counts });
  });

  // Couple-only endpoint to manually add or restore a guest availability response
  app.post("/api/save-the-dates/responses/add", (req, res) => {
    const { passcode, name, email, status, partySize, note } = req.body ?? {};
    if (typeof passcode !== "string" || passcode.trim().toLowerCase() !== getAdminPasscode().toLowerCase()) {
      return res.status(401).json({ success: false, message: "Unauthorized: Invalid clearance key." });
    }

    const cleanName = typeof name === "string" ? name.trim().slice(0, 160) : "";
    const cleanEmail = typeof email === "string" ? email.trim().slice(0, 160) : "";
    const cleanNote = typeof note === "string" ? note.trim().slice(0, 500) : "";
    const resolvedStatus: AvailabilityStatus =
      status === "yes" || status === "maybe" || status === "no" ? status : "yes";

    if (!cleanName) {
      return res.status(400).json({ success: false, message: "Please enter a guest or party name." });
    }

    const resolvedPartySize =
      typeof partySize === "number" && Number.isFinite(partySize)
        ? Math.max(1, Math.min(12, Math.round(partySize)))
        : inferPartySizeFromName(cleanName);

    const now = new Date().toISOString();
    const records = readAvailabilityResponses().map((r) => normalizeAvailabilityRecord(r));
    const existingIdx = cleanEmail
      ? records.findIndex((r) => r.email && r.email.toLowerCase() === cleanEmail.toLowerCase())
      : -1;

    const newRecord: AvailabilityRecord = {
      id: existingIdx !== -1 ? records[existingIdx].id : `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      name: cleanName,
      email: cleanEmail,
      status: resolvedStatus,
      partySize: resolvedPartySize,
      availableCount: resolvedStatus === "yes" ? resolvedPartySize : 0,
      maybeCount: resolvedStatus === "maybe" ? resolvedPartySize : 0,
      noCount: resolvedStatus === "no" ? resolvedPartySize : 0,
      note: cleanNote,
      createdAt: existingIdx !== -1 ? records[existingIdx].createdAt : now,
      updatedAt: now,
    };

    if (existingIdx !== -1) {
      records[existingIdx] = newRecord;
    } else {
      records.push(newRecord);
    }

    try {
      writeAvailabilityResponses(records);
      return res.status(200).json({ success: true, record: newRecord });
    } catch (err) {
      console.error("Failed to save manual availability response:", err);
      return res.status(500).json({ success: false, message: "Unable to save response right now." });
    }
  });

  // Couple-only endpoint to remove a response row (e.g., test entry or duplicate)
  app.post("/api/save-the-dates/responses/delete", (req, res) => {
    const { passcode, id } = req.body ?? {};
    if (typeof passcode !== "string" || passcode.trim().toLowerCase() !== getAdminPasscode().toLowerCase()) {
      return res.status(401).json({ success: false, message: "Unauthorized: Invalid clearance key." });
    }
    if (typeof id !== "string" || !id.trim()) {
      return res.status(400).json({ success: false, message: "Missing response ID." });
    }

    const records = readAvailabilityResponses().filter((r) => r.id !== id);
    try {
      writeAvailabilityResponses(records);
      return res.status(200).json({ success: true });
    } catch (err) {
      console.error("Failed to delete availability response:", err);
      return res.status(500).json({ success: false, message: "Unable to delete response right now." });
    }
  });

  // Couple-only endpoint to load synced Text Message Reminders list (MacBook <-> iPhone)
  app.post("/api/save-the-dates/text-reminders/load", (req, res) => {
    const { passcode } = req.body ?? {};
    if (!isValidAdminPasscode(passcode)) {
      return res.status(401).json({ success: false, message: "Unauthorized: Invalid clearance key." });
    }
    const store = readTextRemindersStore();
    return res.status(200).json({
      success: true,
      guests: store.guests,
      sentIds: store.sentIds,
      template: store.template,
      updatedAt: store.updatedAt,
    });
  });

  // Couple-only endpoint to save synced Text Message Reminders list (persisted to DATA_DIR)
  app.post("/api/save-the-dates/text-reminders/save", (req, res) => {
    const { passcode, guests, sentIds, template } = req.body ?? {};
    if (!isValidAdminPasscode(passcode)) {
      return res.status(401).json({ success: false, message: "Unauthorized: Invalid clearance key." });
    }
    if (!Array.isArray(guests)) {
      return res.status(400).json({ success: false, message: "Invalid guest list." });
    }

    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    const seenPhones = new Set<string>();
    const cleanGuests: SavedTextGuest[] = [];

    for (const raw of guests.slice(0, 1000)) {
      if (!raw || typeof raw !== "object") continue;
      const rawPhone = typeof raw.phone === "string" ? raw.phone.trim().slice(0, 32) : "";
      const digits = rawPhone.replace(/\D/g, "");
      if (digits.length < 7 || digits.length > 15) continue;
      if (seenPhones.has(digits)) continue;
      seenPhones.add(digits);

      const cleanId =
        typeof raw.id === "string" && raw.id.trim()
          ? raw.id.trim().slice(0, 80)
          : `${digits}-${cleanGuests.length}`;
      const cleanName = typeof raw.name === "string" ? raw.name.trim().slice(0, 140) : "";
      const rawEmail = typeof raw.email === "string" ? raw.email.trim().slice(0, 160) : "";
      const cleanEmail = rawEmail && emailRegex.test(rawEmail) ? rawEmail : "";
      const rawSeats = Number(raw.partySize);
      const cleanPartySize =
        Number.isFinite(rawSeats) && rawSeats >= 1 ? Math.min(12, Math.round(rawSeats)) : 1;

      cleanGuests.push({
        id: cleanId,
        name: cleanName,
        phone: rawPhone.startsWith("+") ? `+${digits}` : `+${digits}`,
        email: cleanEmail,
        partySize: cleanPartySize,
      });
    }

    const validGuestIds = new Set(cleanGuests.map((g) => g.id));
    const cleanSentIds: string[] = Array.isArray(sentIds)
      ? Array.from(
          new Set(
            sentIds
              .filter((id: unknown): id is string => typeof id === "string" && validGuestIds.has(id))
              .slice(0, 1000)
          )
        )
      : [];

    const cleanTemplate =
      typeof template === "string" ? template.slice(0, 2000) : "";

    const updatedAt = new Date().toISOString();
    try {
      writeTextRemindersStore({
        guests: cleanGuests,
        sentIds: cleanSentIds,
        template: cleanTemplate,
        updatedAt,
      });

      const invitedEntries = cleanGuests
        .filter((g) => g.email)
        .map((g) => ({ email: g.email, name: g.name, partySize: g.partySize }));
      if (invitedEntries.length > 0) {
        saveInvitedParties(invitedEntries);
      }

      return res.status(200).json({
        success: true,
        guestCount: cleanGuests.length,
        updatedAt,
      });
    } catch (err) {
      console.error("Failed to save text reminders store:", err);
      return res.status(500).json({ success: false, message: "Unable to save text list right now." });
    }
  });

  // Lookup reserved party size for an invited email (used to enforce seat limits on /availability)
  app.get("/api/availability/party", (req, res) => {
    const rawEmail = typeof req.query.email === "string" ? req.query.email.trim().toLowerCase() : "";
    if (!rawEmail) {
      return res.status(200).json({ found: false });
    }
    const invited = readInvitedParties()[rawEmail];
    if (!invited) {
      return res.status(200).json({ found: false });
    }
    return res.status(200).json({
      found: true,
      partySize: invited.partySize,
      name: invited.name,
    });
  });

  // Public endpoint for guest quick availability submission (strictly capped to invited seat count)
  app.post("/api/availability", async (req, res) => {
    const { name, email, status, note, partySize, allowedPartySize, partyMembers } = req.body ?? {};

    const cleanEmail = typeof email === "string" ? email.trim().slice(0, 160) : "";
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (cleanEmail && !emailRegex.test(cleanEmail)) {
      return res.status(400).json({ success: false, message: "Please enter a valid email address." });
    }

    const cleanNote = typeof note === "string" ? note.trim().slice(0, 500) : "";

    // Enforce server-recorded invited party size when available, otherwise link's allowedPartySize
    const invitedParty = cleanEmail ? readInvitedParties()[cleanEmail.toLowerCase()] : undefined;
    const maxAllowedSeats = invitedParty
      ? invitedParty.partySize
      : typeof allowedPartySize === "number" && Number.isFinite(allowedPartySize) && allowedPartySize >= 1
      ? Math.min(12, Math.round(allowedPartySize))
      : undefined;

    let normalizedMembers: PartyMemberAvailability[] | undefined;
    if (Array.isArray(partyMembers) && partyMembers.length > 0) {
      if (maxAllowedSeats !== undefined && partyMembers.length > maxAllowedSeats) {
        return res.status(400).json({
          success: false,
          message: `Your invitation is reserved for ${maxAllowedSeats} ${
            maxAllowedSeats === 1 ? "guest" : "guests"
          }. Due to venue capacity, we are unable to accommodate additional plus-ones.`,
        });
      }
      normalizedMembers = [];
      for (const rawMember of partyMembers.slice(0, maxAllowedSeats ?? 12)) {
        const mName = typeof rawMember?.name === "string" ? rawMember.name.trim().slice(0, 100) : "";
        const mStatus = rawMember?.status;
        if (!mName) {
          return res.status(400).json({
            success: false,
            message: "Please enter a name for each invited guest in your party.",
          });
        }
        if (mStatus !== "yes" && mStatus !== "maybe" && mStatus !== "no") {
          return res.status(400).json({
            success: false,
            message: "Please select an availability option for each invited guest in your party.",
          });
        }
        normalizedMembers.push({ name: mName, status: mStatus });
      }
    }

    let cleanName = typeof name === "string" ? name.trim().slice(0, 160) : "";
    let resolvedStatus: AvailabilityStatus;
    let resolvedPartySize: number;
    let availableCount: number;
    let maybeCount: number;
    let noCount: number;

    if (normalizedMembers && normalizedMembers.length > 0) {
      if (!cleanName) {
        cleanName = normalizedMembers.map((m) => m.name).join(" & ").slice(0, 160);
      }
      resolvedPartySize = normalizedMembers.length;
      availableCount = normalizedMembers.filter((m) => m.status === "yes").length;
      maybeCount = normalizedMembers.filter((m) => m.status === "maybe").length;
      noCount = normalizedMembers.filter((m) => m.status === "no").length;
      resolvedStatus = availableCount > 0 ? "yes" : maybeCount > 0 ? "maybe" : "no";
    } else {
      if (status !== "yes" && status !== "maybe" && status !== "no") {
        return res.status(400).json({ success: false, message: "Please select your availability." });
      }
      if (!cleanName) {
        return res.status(400).json({ success: false, message: "Please enter your full name." });
      }
      resolvedStatus = status;
      resolvedPartySize =
        typeof partySize === "number" && Number.isFinite(partySize)
          ? Math.max(1, Math.min(12, Math.round(partySize)))
          : 1;
      availableCount = resolvedStatus === "yes" ? resolvedPartySize : 0;
      maybeCount = resolvedStatus === "maybe" ? resolvedPartySize : 0;
      noCount = resolvedStatus === "no" ? resolvedPartySize : 0;
    }

    const now = new Date().toISOString();
    const records = readAvailabilityResponses().map((r) => normalizeAvailabilityRecord(r));
    let savedRecord: AvailabilityRecord;

    const existingIdx = cleanEmail
      ? records.findIndex((r) => r.email && r.email.toLowerCase() === cleanEmail.toLowerCase())
      : -1;

    if (existingIdx !== -1) {
      savedRecord = {
        ...records[existingIdx],
        name: cleanName,
        email: cleanEmail,
        status: resolvedStatus,
        partySize: resolvedPartySize,
        availableCount,
        maybeCount,
        noCount,
        partyMembers: normalizedMembers,
        note: cleanNote,
        updatedAt: now,
      };
      records[existingIdx] = savedRecord;
    } else {
      savedRecord = {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        name: cleanName,
        email: cleanEmail,
        status: resolvedStatus,
        partySize: resolvedPartySize,
        availableCount,
        maybeCount,
        noCount,
        partyMembers: normalizedMembers,
        note: cleanNote,
        createdAt: now,
        updatedAt: now,
      };
      records.push(savedRecord);
    }

    try {
      writeAvailabilityResponses(records);
    } catch (err) {
      console.error("Error writing availability responses:", err);
      return res.status(500).json({ success: false, message: "Unable to save your response right now." });
    }

    // Optional non-blocking notification email to couple
    if (getEmailConfig().configured) {
      const notifyEmail = process.env.NOTIFY_EMAIL || process.env.GMAIL_USER || "tjagard90@gmail.com";
      const statusLabels: Record<AvailabilityStatus, string> = {
        yes: "Yes, Available (Sept 11, 2027)",
        maybe: "Not Sure Yet",
        no: "Unable to Attend",
      };
      const membersHtml =
        normalizedMembers && normalizedMembers.length > 0
          ? `<p><strong>Party Breakdown (${resolvedPartySize} ${resolvedPartySize === 1 ? "person" : "people"}):</strong></p>
             <ul style="margin: 4px 0 12px 0; padding-left: 20px;">
               ${normalizedMembers
                 .map(
                   (m) =>
                     `<li>${escapeHtml(m.name)} &mdash; <strong>${escapeHtml(statusLabels[m.status])}</strong></li>`
                 )
                 .join("")}
             </ul>`
          : `<p><strong>Response:</strong> ${escapeHtml(statusLabels[resolvedStatus])} (${resolvedPartySize} ${resolvedPartySize === 1 ? "guest" : "guests"})</p>`;

      try {
        await sendWeddingEmail({
          to: notifyEmail,
          subject: `Availability Check: ${cleanName} (${availableCount}/${resolvedPartySize} Available)`,
          html: `<div style="font-family: Arial, sans-serif; color: #111; line-height: 1.6;">
            <h2 style="font-family: Georgia, serif; color: #600010;">Save the Date Availability Update</h2>
            <p><strong>Party:</strong> ${escapeHtml(cleanName)}</p>
            ${cleanEmail ? `<p><strong>Email:</strong> ${escapeHtml(cleanEmail)}</p>` : ""}
            ${membersHtml}
            ${cleanNote ? `<p><strong>Note:</strong> ${escapeHtml(cleanNote)}</p>` : ""}
          </div>`,
        });
      } catch (notifyErr) {
        console.warn("Non-blocking availability notification skipped:", notifyErr);
      }
    }

    return res.status(200).json({
      success: true,
      record: savedRecord,
    });
  });

  // Send Save the Date emails in bulk or as a single test
  app.post("/api/save-the-dates/send", async (req, res) => {
    const { passcode, recipients, subject, message, websiteUrl, availabilityDeadline } = req.body ?? {};

    if (typeof passcode !== "string" || passcode.trim().toLowerCase() !== getAdminPasscode().toLowerCase()) {
      return res.status(401).json({ success: false, message: "Unauthorized: Invalid clearance key." });
    }

    const emailConfig = getEmailConfig();
    if (!emailConfig.configured) {
      return res.status(400).json({
        success: false,
        message: "Email sending is not configured yet. Add GMAIL_USER and GMAIL_APP_PASSWORD (or RESEND_API_KEY) in your Environment Variables.",
      });
    }

    if (!Array.isArray(recipients) || recipients.length === 0) {
      return res.status(400).json({ success: false, message: "Please provide at least one recipient." });
    }

    if (recipients.length > 500) {
      return res.status(400).json({ success: false, message: "Please send in batches of 500 or fewer recipients." });
    }

    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    const cleanSubject = typeof subject === "string" && subject.trim()
      ? subject.trim()
      : "Save the Date: Jenneba & Troy | September 11, 2027";
    const cleanMessage = typeof message === "string" && message.trim()
      ? message.trim()
      : 'We\u2019re saying "I do"! We couldn\u2019t be more excited to invite you to celebrate our love story as we tie the knot on September 11, 2027, in Leesburg, Virginia. Save the date, bring your dancing shoes, and visit our wedding website for travel and hotel details. Formal invitation to follow!';
    const cleanWebsiteUrl = typeof websiteUrl === "string" && websiteUrl.trim()
      ? websiteUrl.trim()
      : process.env.APP_URL || "https://agardwedding2027.com";
    const cleanDeadline =
      typeof availabilityDeadline === "string"
        ? availabilityDeadline.trim().slice(0, 80)
        : "January 31, 2027";

    const flyerBuffer = getSaveTheDateFlyerBuffer();

    const results: Array<{ email: string; name: string; status: "sent" | "failed"; error?: string }> = [];

    // Guarantee strictly one email sent per unique email address, combining names & party size if shared
    const dedupedRecipients: Array<{ email: string; name: string; partySize: number }> = [];
    const seenEmailIndex = new Map<string, number>();

    for (const rawItem of recipients) {
      const item = rawItem ?? {};
      const email = typeof item.email === "string" ? item.email.trim() : "";
      const name = typeof item.name === "string" ? item.name.trim() : "";
      const explicitPartySize =
        typeof item.partySize === "number" && Number.isFinite(item.partySize) && item.partySize >= 1
          ? Math.min(12, Math.round(item.partySize))
          : inferPartySizeFromName(name);

      if (!emailRegex.test(email)) {
        results.push({ email: email || "(empty)", name, status: "failed", error: "Invalid email address" });
        continue;
      }

      const key = email.toLowerCase();
      const existingIdx = seenEmailIndex.get(key);
      if (existingIdx !== undefined) {
        const existingName = dedupedRecipients[existingIdx].name;
        if (name && existingName) {
          const existingParts = existingName
            .split(/\s*&\s*|\s+and\s+/i)
            .map((p) => p.trim().toLowerCase());
          if (!existingParts.includes(name.toLowerCase())) {
            dedupedRecipients[existingIdx].name = `${existingName} & ${name}`;
            dedupedRecipients[existingIdx].partySize = Math.min(
              12,
              dedupedRecipients[existingIdx].partySize + explicitPartySize
            );
          }
        } else if (name && !existingName) {
          dedupedRecipients[existingIdx].name = name;
          dedupedRecipients[existingIdx].partySize = Math.max(
            dedupedRecipients[existingIdx].partySize,
            explicitPartySize
          );
        }
      } else {
        seenEmailIndex.set(key, dedupedRecipients.length);
        dedupedRecipients.push({ email, name, partySize: explicitPartySize });
      }
    }

    // Save invited seat count per email so /availability can enforce party limits server-side
    saveInvitedParties(dedupedRecipients);

    for (let i = 0; i < dedupedRecipients.length; i++) {
      const { email, name, partySize } = dedupedRecipients[i];

      const cleanSiteUrl = /^https?:\/\//i.test(cleanWebsiteUrl.trim())
        ? cleanWebsiteUrl.trim().replace(/\/+$/, "")
        : "https://agardwedding2027.com";
      const availabilityParams = new URLSearchParams({ response: "yes" });
      if (name) availabilityParams.set("name", name);
      if (email) availabilityParams.set("email", email);
      availabilityParams.set("party", String(partySize));
      if (cleanDeadline) availabilityParams.set("deadline", cleanDeadline);
      const plainTextBody = [
        "SAVE THE DATE",
        "Jenneba & Troy are getting married!",
        "",
        name ? `Dear ${name},` : "Dear Guest,",
        "",
        cleanMessage,
        "",
        "Saturday, September 11, 2027",
        "Leesburg, Virginia",
        "",
        cleanDeadline
          ? `Quick Availability Check (please respond by ${cleanDeadline}):`
          : "Quick Availability Check:",
        `${cleanSiteUrl}/availability?${availabilityParams.toString()}`,
        "",
        `Wedding Website: ${cleanSiteUrl}`,
        "",
        "With love,",
        "Jenneba & Troy",
        "#CaughtOffAgard",
      ].join("\n");

      const sendOutcome = await sendWeddingEmail({
        to: email,
        replyTo: emailConfig.replyTo,
        subject: cleanSubject,
        text: plainTextBody,
        html: buildSaveTheDateHtml({
          guestName: name,
          guestEmail: email,
          partySize,
          message: cleanMessage,
          websiteUrl: cleanWebsiteUrl,
          hasFlyer: Boolean(flyerBuffer),
          availabilityDeadline: cleanDeadline,
        }),
        flyerBuffer,
      });

      if (sendOutcome.ok) {
        results.push({ email, name, status: "sent" });
      } else {
        results.push({
          email,
          name,
          status: "failed",
          error: sendOutcome.error,
        });
      }

      // Pace sends gently to stay well within Gmail / Resend rate limits
      if (i < dedupedRecipients.length - 1) {
        await new Promise((resolve) => setTimeout(resolve, emailConfig.provider === "gmail" ? 350 : 250));
      }
    }

    const sentCount = results.filter((r) => r.status === "sent").length;
    const failedCount = results.length - sentCount;

    return res.status(200).json({
      success: sentCount > 0,
      sentCount,
      failedCount,
      results,
    });
  });

  // API Route for RSVP
  app.post("/api/rsvp", async (req, res) => {
    const { name, email, attending, guests, dietary, songRequest, note } = req.body;

    try {
      // 1. Send confirmation email if attending
      if (attending === 'yes' && email && getEmailConfig().configured) {
        await sendWeddingEmail({
          to: email,
          replyTo: getEmailConfig().replyTo,
          subject: "RSVP Confirmation: Jenneba & Troy's Wedding",
          html: `<!DOCTYPE html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>RSVP Confirmation</title>
    <style>
      @media only screen and (max-width: 600px) {
        .rsvp-outer { padding: 12px 8px !important; }
        .rsvp-card { padding: 24px 16px !important; }
      }
    </style>
  </head>
  <body style="margin: 0; padding: 0; background-color: #FAFAFA; font-family: 'Georgia', serif; color: #600010;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color: #FAFAFA; width: 100%;">
      <tr>
        <td align="center" class="rsvp-outer" style="padding: 28px 12px;">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width: 600px; width: 100%; background-color: #FFFFFF; border: 2px solid #000000;">
            <tr>
              <td class="rsvp-card" style="padding: 36px 28px;">
                <h1 style="text-align: center; color: #600010; margin: 0 0 12px 0; font-size: 28px;">RSVP Confirmed!</h1>
                <p style="font-size: 18px; text-align: center; font-style: italic; margin: 0 0 16px 0;">Hi ${escapeHtml(String(name || "Guest"))},</p>
                <p style="font-family: Arial, sans-serif; font-size: 16px; line-height: 1.65; color: #222222; margin: 0 0 24px 0;">
                  We are so excited to celebrate with you! This email confirms your RSVP for our wedding on <strong>September 11, 2027</strong>.
                </p>

                <div style="background-color: #FDFBF7; padding: 20px; margin: 0 0 24px 0; border: 1px solid #E7D4B5; font-family: Arial, sans-serif; font-size: 15px; line-height: 1.6; color: #1A1A1A;">
                  <h2 style="font-family: 'Georgia', serif; color: #600010; font-size: 20px; margin: 0 0 12px 0;">Wedding Details</h2>
                  <p style="margin: 0 0 6px 0;"><strong>Date:</strong> Saturday, September 11, 2027</p>
                  <p style="margin: 0 0 6px 0;"><strong>Ceremony Time:</strong> 3:30 PM</p>
                  <p style="margin: 0 0 6px 0;"><strong>Venue:</strong> White's Ferry Manor</p>
                  <p style="margin: 0;"><strong>Address:</strong> 123 Riverside Drive, Leesburg, VA 20176</p>
                </div>

                <p style="font-family: Arial, sans-serif; font-size: 16px; line-height: 1.6; color: #1A1A1A; margin: 0 0 8px 0;"><strong>Your RSVP Details:</strong></p>
                <ul style="font-family: Arial, sans-serif; font-size: 15px; line-height: 1.7; color: #222222; padding-left: 20px; margin: 0 0 24px 0;">
                  <li>Attending: Yes</li>
                  <li>Number of Guests: ${escapeHtml(String(guests ?? 1))}</li>
                  ${dietary ? `<li>Dietary Restrictions: ${escapeHtml(String(dietary))}</li>` : ""}
                  ${songRequest ? `<li>Song Request: ${escapeHtml(String(songRequest))}</li>` : ""}
                </ul>

                <p style="font-size: 16px; line-height: 1.6; text-align: center; margin: 28px 0 0 0;">
                  We can't wait to see you there!<br />
                  <span style="font-size: 24px; color: #600010;">J &amp; T</span>
                </p>

                <hr style="border: 0; border-top: 1px solid #E7D4B5; margin: 24px 0;" />
                <p style="font-family: Arial, sans-serif; font-size: 11px; color: #600010; text-align: center; text-transform: uppercase; letter-spacing: 2px; margin: 0;">#CaughtOffAgard</p>
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`,
        });
      }

      res.status(200).json({ success: true, message: "RSVP received and email sent." });
    } catch (error) {
      console.error("Error processing RSVP:", error);
      res.status(500).json({ success: false, message: "Failed to process RSVP." });
    }
  });

  // Vite middleware for development
  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), "dist");
    app.use(express.static(distPath));
    app.get("*", (req, res) => {
      res.sendFile(path.join(distPath, "index.html"));
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running on http://localhost:${PORT}`);
  });
}

startServer();
