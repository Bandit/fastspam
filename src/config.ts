import { TIERS, type Env, type QuestionStyle, type Tier } from "./types.ts";
import type { Thresholds } from "./ai/classifier.ts";
import { DEFAULT_MODEL } from "./ai/models.ts";
import { DEFAULT_TRUSTED_AUTHSERV_IDS } from "./lib/headers.ts";

export type NotifierKind = "fastmail" | "postmark" | "cloudflare";

export interface Config {
  dryRun: boolean;
  notifier: NotifierKind;
  timezone: string;
  emailFrom: string;
  emailTo: string[];
  postmarkStream: string;

  jmapSessionUrl: string;
  /** Placeholders: {id} {threadId} {mailboxId} {mailboxName} {accountId}. Empty = no links. Defaults to FASTMAIL_URL + the message path. */
  linkTemplate: string;
  spamMailbox: string;
  sentMailbox: string;
  rescueMailbox: string;
  /** Where the Fastmail notifier files digests, reports and alerts. Empty = the Inbox. */
  digestMailbox: string;

  /** When the digest goes out: weekdays (0 = Sunday) at DIGEST_HOUR, in TIMEZONE. */
  digestDays: number[];
  digestHour: number;
  /** Spam messages reviewed per slice of work. */
  spamSlice: number;
  /** Sent messages indexed per slice of work. */
  sentPage: number;
  /** Slices of work per run (1 fits the Workers Free CPU limit). */
  maxSlicesPerRun: number;
  /** How far back the first pass through Spam starts; null = all of it. */
  backlogDays: number | null;
  previewChars: number;
  spamHeaders: string[];
  spamScoreSkipAbove: number | null;
  /**
   * The score at which Fastmail moves mail to Spam (Standard 5, Aggressive 4,
   * or your Custom value). Spam scoring lower got there by your action or your
   * rules: it is never reported, and its senders are learned. 0 = off.
   */
  spamFilterThreshold: number;
  /** Learn the senders of mail you moved to Spam yourself (needs spamFilterThreshold). */
  learnSpamSenders: boolean;
  /** Never report Spam you've read and left there. Off by default: some apps mark mail read on preview. */
  spamSkipRead: boolean;
  /** Authentication-Results from these authserv-ids (and subdomains) are trusted. */
  trustedAuthservIds: string[];

  trustedSenders: string[];
  spamSenders: string[];

  aiModel: string;
  aiGatewayId: string;
  batchSize: number;
  maxModelCallsPerRun: number;
  /** Override of the model's context window used by the batch token guard. */
  modelContextTokens: number | null;
  spamReviewThreshold: number;
  /** SPAM_REVIEW_THRESHOLD, with per-tier overrides from TIER_THRESHOLDS. */
  thresholds: Thresholds;
  /** Tiers that appear in the digest. */
  reportTiers: Tier[];
  questionStyle: QuestionStyle;
  /** Drop DMARC failures when the sender's own domain publishes quarantine/reject. */
  honourDmarcPolicy: boolean;

  rescueBasis: "deterministic" | "all";
  maxRescuesPerDigest: number;

  /**
   * Folders checked for spam the filter let through.
   * Empty = off. Ids, names or paths; "." works as well as "/" between levels.
   */
  incomingMailboxes: string[];
  /** Leave out incoming mail you've already read: you've judged it yourself. */
  incomingSkipRead: boolean;
  /** Flag an incoming message when the model puts P(spam) at or above this. */
  incomingThreshold: number;
  /** At most one incoming report per this many minutes, and only when something was found. */
  incomingReportMinutes: number;
  /** Move flagged incoming mail here (needs FASTMAIL_WRITE_TOKEN). Empty = report only. */
  quarantineMailbox: string;
  /** Model finds are moved only at or above this P(spam); facts always are. */
  quarantineThreshold: number;
  /**
   * Model finds at or above this P(spam) are moved to Spam instead of
   * QUARANTINE_MAILBOX. null = off: model finds are only ever quarantined.
   */
  moveToSpamThreshold: number | null;
  /** Most messages quarantined (or moved to Spam) per day (UTC). */
  maxQuarantinePerDay: number;

  correspondentMax: number;
  sendWhenEmpty: boolean;
  /** Subrequests this run may make (Workers Free allows 50 per invocation). */
  subrequestBudget: number;
}

export function list(v: unknown): string[] {
  if (typeof v !== "string") return [];
  return v
    .split(/[,\n]/)
    .map((s) => s.trim())
    .filter(Boolean);
}

export function num(v: unknown, fallback: number): number {
  if (typeof v !== "string" || v.trim() === "") return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function optionalNum(v: unknown): number | null {
  if (typeof v !== "string" || v.trim() === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

export function bool(v: unknown, fallback = false): boolean {
  if (typeof v !== "string" || v.trim() === "") return fallback;
  return ["1", "true", "yes", "on"].includes(v.trim().toLowerCase());
}

function str(v: unknown, fallback = ""): string {
  return typeof v === "string" && v.trim() ? v.trim() : fallback;
}

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

const WEEKDAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];

/** "mon", "mon,thu", "daily" → weekday numbers (0 = Sunday). Unknown names are ignored; nothing valid → Monday. */
export function digestDays(v: unknown): number[] {
  const parts = list(typeof v === "string" ? v.toLowerCase() : "mon");
  if (parts.includes("daily")) return [0, 1, 2, 3, 4, 5, 6];
  const days = [...new Set(parts.map((p) => WEEKDAYS.indexOf(p.slice(0, 3))).filter((d) => d >= 0))].sort();
  return days.length ? days : [1];
}

/**
 * Only the score is used. Fastmail also sets X-Spam-hits (the rules that fired),
 * but nothing reads it, and fetching it was about a quarter of the Spam fetch.
 */
export const DEFAULT_SPAM_HEADERS = ["X-Spam-score"];
export const DEFAULT_FASTMAIL_URL = "https://app.fastmail.com";
const LINK_PATH = "/mail/{mailboxName}/{threadId}.{id}";
export const DEFAULT_LINK_TEMPLATE = DEFAULT_FASTMAIL_URL + LINK_PATH;

/**
 * FASTMAIL_URL: the web app links open in, e.g. https://app.beta.fastmail.com
 * for Fastmail's beta. The scheme is optional; only http(s) is accepted.
 */
export function fastmailUrl(v: unknown): string {
  const raw = str(v, DEFAULT_FASTMAIL_URL);
  let url: URL;
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`);
  } catch {
    throw new Error(`FASTMAIL_URL "${raw}" is not a URL; use something like https://app.fastmail.com`);
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") throw new Error(`FASTMAIL_URL must be an http(s) address, not "${raw}"`);
  return `${url.origin}${url.pathname}`.replace(/\/+$/, "");
}

/** "promotional:0.8, important:0.5" → per-tier overrides. Unknown tiers and bad numbers are ignored. */
export function tierThresholds(v: unknown, fallback: number): Thresholds {
  const out: Partial<Record<Tier, number>> & { default: number } = { default: fallback };
  for (const part of list(v)) {
    const [k, n] = part.split(":").map((s) => s.trim());
    const value = Number(n);
    if ((TIERS as readonly string[]).includes(k ?? "") && n !== undefined && n !== "" && Number.isFinite(value)) out[k as Tier] = clamp(value, 0, 1);
  }
  return out;
}

export function loadConfig(env: Env): Config {
  const spamReviewThreshold = clamp(num(env.SPAM_REVIEW_THRESHOLD, 0.6), 0, 1);
  const tiers = list(env.REPORT_TIERS).filter((t): t is Tier => (TIERS as readonly string[]).includes(t));
  const notifier = str(env.NOTIFIER, "fastmail");
  return {
    dryRun: bool(env.DRY_RUN),
    notifier: notifier === "postmark" || notifier === "cloudflare" ? notifier : "fastmail",
    timezone: str(env.TIMEZONE, "UTC"),
    // "unused" is what the deploy button tells people to enter for values they don't need.
    emailFrom: str(env.EMAIL_FROM) === "unused" ? "" : str(env.EMAIL_FROM),
    emailTo: list(env.EMAIL_TO).filter((a) => a !== "unused"),
    postmarkStream: str(env.POSTMARK_MESSAGE_STREAM, "outbound"),

    jmapSessionUrl: str(env.JMAP_SESSION_URL, "https://api.fastmail.com/jmap/session"),
    // An explicit FASTMAIL_LINK_TEMPLATE wins; otherwise the default path on FASTMAIL_URL.
    linkTemplate: env.FASTMAIL_LINK_TEMPLATE === undefined ? fastmailUrl(env.FASTMAIL_URL) + LINK_PATH : String(env.FASTMAIL_LINK_TEMPLATE).trim(),
    spamMailbox: str(env.SPAM_MAILBOX),
    sentMailbox: str(env.SENT_MAILBOX),
    rescueMailbox: str(env.RESCUE_MAILBOX),
    digestMailbox: str(env.DIGEST_MAILBOX),

    digestDays: digestDays(env.DIGEST_DAYS),
    digestHour: clamp(Math.floor(num(env.DIGEST_HOUR, 20)), 0, 23),
    spamSlice: clamp(Math.floor(num(env.SPAM_SLICE, 40)), 1, 1000),
    sentPage: clamp(Math.floor(num(env.SENT_PAGE, 200)), 10, 5000),
    maxSlicesPerRun: clamp(Math.floor(num(env.MAX_SLICES_PER_RUN, 1)), 1, 1000),
    backlogDays: optionalNum(env.BACKLOG_DAYS) === null ? null : clamp(optionalNum(env.BACKLOG_DAYS)!, 1, 3650),
    previewChars: clamp(Math.floor(num(env.PREVIEW_CHARS, 200)), 0, 256),
    spamHeaders: env.SPAM_HEADERS === undefined ? DEFAULT_SPAM_HEADERS : list(env.SPAM_HEADERS),
    spamScoreSkipAbove: optionalNum(env.SPAM_SCORE_SKIP_ABOVE),
    spamFilterThreshold: clamp(num(env.SPAM_FILTER_THRESHOLD, 5), 0, 1000),
    learnSpamSenders: bool(env.LEARN_SPAM_SENDERS, true),
    spamSkipRead: bool(env.SPAM_SKIP_READ),
    trustedAuthservIds: env.TRUSTED_AUTHSERV_IDS === undefined ? DEFAULT_TRUSTED_AUTHSERV_IDS : list(env.TRUSTED_AUTHSERV_IDS),

    trustedSenders: list(env.TRUSTED_SENDERS),
    spamSenders: list(env.SPAM_SENDERS),

    aiModel: str(env.AI_MODEL, DEFAULT_MODEL),
    aiGatewayId: str(env.AI_GATEWAY_ID),
    batchSize: clamp(Math.floor(num(env.BATCH_SIZE, 16)), 1, 1000),
    maxModelCallsPerRun: clamp(Math.floor(num(env.MAX_MODEL_CALLS_PER_RUN, 16)), 0, 1000),
    modelContextTokens: optionalNum(env.MODEL_CONTEXT_TOKENS),
    spamReviewThreshold,
    thresholds: tierThresholds(env.TIER_THRESHOLDS, spamReviewThreshold),
    reportTiers: tiers.length ? tiers : [...TIERS],
    questionStyle: str(env.QUESTION_STYLE) === "yesno" ? "yesno" : "categories",
    honourDmarcPolicy: bool(env.HONOUR_DMARC_POLICY, true),

    rescueBasis: str(env.RESCUE_BASIS) === "all" ? "all" : "deterministic",
    maxRescuesPerDigest: clamp(Math.floor(num(env.MAX_RESCUES_PER_DIGEST, 20)), 0, 500),

    incomingMailboxes: list(env.INCOMING_MAILBOXES),
    incomingSkipRead: bool(env.INCOMING_SKIP_READ),
    incomingThreshold: clamp(num(env.INCOMING_THRESHOLD, 0.7), 0.5, 1),
    incomingReportMinutes: clamp(Math.floor(num(env.INCOMING_REPORT_MINUTES, 60)), 15, 10_080),
    quarantineMailbox: str(env.QUARANTINE_MAILBOX),
    quarantineThreshold: clamp(num(env.QUARANTINE_THRESHOLD, 0.9), 0.5, 1),
    moveToSpamThreshold: optionalNum(env.MOVE_TO_SPAM_THRESHOLD) === null ? null : clamp(optionalNum(env.MOVE_TO_SPAM_THRESHOLD)!, 0.5, 1),
    maxQuarantinePerDay: clamp(Math.floor(num(env.MAX_QUARANTINE_PER_DAY, 20)), 0, 1000),

    correspondentMax: clamp(Math.floor(num(env.CORRESPONDENT_MAX, 5000)), 100, 100_000),
    sendWhenEmpty: bool(env.SEND_WHEN_EMPTY, true),
    subrequestBudget: clamp(Math.floor(num(env.SUBREQUEST_BUDGET, 45)), 10, 10_000),
  };
}
