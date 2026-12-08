import { z } from "zod";
import type { UsageResult, UsageWindow } from "./contracts.ts";

const bucketSchema = z
  .object({
    id: z.string().optional(),
    name: z.string().default(""),
    window: z.string().optional(),
    remaining_fraction: z.number().optional(),
    remaining_amount: z.number().optional(),
    reset_time: z.string().nullable().optional(),
    disabled: z.boolean().optional(),
  })
  .passthrough();

const groupSchema = z
  .object({
    name: z.string().default(""),
    buckets: z.array(bucketSchema).default([]),
  })
  .passthrough();

const agyUsageOutputSchema = z
  .object({
    status: z.string().optional(),
    response: z.string().optional(),
    error: z.string().optional(),
    command: z
      .object({
        name: z.string().optional(),
        data: z
          .object({
            groups: z.array(groupSchema).optional(),
          })
          .passthrough()
          .optional(),
      })
      .passthrough()
      .optional(),
  })
  .passthrough();

type AgyBucket = z.infer<typeof bucketSchema>;

function normalizeSpaces(value: string): string {
  return value.trim().replace(/\s+/gu, " ");
}

function stripTrailingWord(value: string, word: string): string {
  const re = new RegExp(`\\s+${word}$`, "iu");
  return value.replace(re, "").trim();
}

export function shortenGroupName(name: string): string {
  const clean = normalizeSpaces(name);
  const lower = clean.toLowerCase();
  if (lower === "gemini models") return "Gemini";
  if (lower === "claude and gpt models") return "Claude/GPT";
  if (lower === "gemini 4 argon") return "Argon";
  return stripTrailingWord(clean, "models") || clean;
}

export function formatWindowSuffix(bucket: Pick<AgyBucket, "window" | "name">): string {
  const window = bucket.window?.trim().toLowerCase();
  const name = normalizeSpaces(bucket.name ?? "");
  const lowerName = name.toLowerCase();

  if (window === "5h" || window === "five-hour" || lowerName.startsWith("five hour")) {
    return "5h";
  }
  if (window === "weekly" || lowerName.includes("weekly")) {
    return "7d";
  }
  if (window === "daily" || lowerName.includes("daily")) {
    return "1d";
  }
  if (window) return window;

  const trimmed = stripTrailingWord(stripTrailingWord(name, "remaining"), "limit");
  return trimmed.toLowerCase() === "limit" ? "" : trimmed;
}

function normalizeResetTime(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const ms = Date.parse(trimmed);
  if (!Number.isFinite(ms) || ms <= 0) return null;
  return new Date(ms).toISOString();
}

function orderBuckets(buckets: AgyBucket[]): AgyBucket[] {
  const visible = buckets.filter(
    (b) => !b.disabled && (b.remaining_fraction !== undefined || b.remaining_amount === undefined),
  );
  const rank = (b: AgyBucket): number => {
    const suffix = formatWindowSuffix(b);
    if (suffix === "5h") return 0;
    if (suffix === "1d") return 1;
    if (suffix === "7d") return 2;
    return 3;
  };
  return [...visible].sort((a, b) => rank(a) - rank(b));
}

function extractJsonObject(stdout: string): unknown | null {
  const trimmed = stdout.trim();
  if (!trimmed) return null;
  try {
    return JSON.parse(trimmed);
  } catch {
    // Some CLI invocations print status lines before the JSON object.
    const start = trimmed.indexOf("{");
    const end = trimmed.lastIndexOf("}");
    if (start === -1 || end <= start) return null;
    try {
      return JSON.parse(trimmed.slice(start, end + 1));
    } catch {
      return null;
    }
  }
}

export function classifyFailureText(text: string): UsageResult | null {
  const lower = text.toLowerCase();
  if (lower.includes("gemini_api_key") || lower.includes("no account quota")) {
    return {
      status: "error",
      plan: null,
      accountEmail: null,
      planLabel: "GEMINI_API_KEY",
      message: "GEMINI_API_KEY sign-in has no Antigravity subscription quota.",
    };
  }
  if (
    lower.includes("token expired") ||
    lower.includes("session expired") ||
    lower.includes("invalid_grant") ||
    lower.includes("reauthenticate")
  ) {
    return {
      status: "expired",
      plan: null,
      accountEmail: null,
      planLabel: null,
    };
  }
  if (
    lower.includes("not logged in") ||
    lower.includes("not signed in") ||
    lower.includes("not authenticated") ||
    lower.includes("unauthenticated") ||
    lower.includes("login required") ||
    lower.includes("run `agy`")
  ) {
    return {
      status: "unauthenticated",
      plan: null,
      accountEmail: null,
      planLabel: null,
    };
  }
  return null;
}

export function parseAgyUsageOutput(stdout: string, stderr = ""): UsageResult {
  const raw = extractJsonObject(stdout);
  if (raw !== null) {
    const parsed = agyUsageOutputSchema.safeParse(raw);
    if (parsed.success) {
      const data = parsed.data;
      const groups = data.command?.data?.groups;

      if (groups && groups.length > 0) {
        const windows: UsageWindow[] = [];
        for (const group of groups) {
          const groupLabel = shortenGroupName(group.name);
          const ordered = orderBuckets(group.buckets);
          for (const bucket of ordered) {
            const suffix = formatWindowSuffix(bucket);
            const label = [groupLabel, suffix].filter(Boolean).join(" ") || "Quota";
            const remaining =
              typeof bucket.remaining_fraction === "number" &&
              Number.isFinite(bucket.remaining_fraction)
                ? bucket.remaining_fraction
                : 1;
            const usedPercent = Math.max(0, Math.min(100, Math.round((1 - remaining) * 100)));
            windows.push({
              kind: "custom",
              id: `${windows.length}:${bucket.id ?? label}`,
              label,
              usedPercent,
              resetsAt: normalizeResetTime(bucket.reset_time),
              model: null,
              cost: null,
            });
          }
        }

        if (windows.length > 0) {
          return {
            status: "ok",
            plan: null,
            accountEmail: null,
            planLabel: null,
            windows,
          };
        }
      }

      const combined = [data.error, data.response, stderr].filter(Boolean).join("\n");
      const classified = classifyFailureText(combined);
      if (classified) return classified;

      if (data.status && data.status.toUpperCase() !== "SUCCESS") {
        return {
          status: "error",
          plan: null,
          accountEmail: null,
          planLabel: null,
          message: data.error || data.response || `agy /usage returned status ${data.status}.`,
        };
      }

      return {
        status: "error",
        plan: null,
        accountEmail: null,
        planLabel: null,
        message: "Antigravity returned no quota windows.",
      };
    }
  }

  const combined = `${stdout}\n${stderr}`.trim();
  const classified = classifyFailureText(combined);
  if (classified) return classified;

  return {
    status: "error",
    plan: null,
    accountEmail: null,
    planLabel: null,
    message: combined
      ? `Unexpected agy /usage output: ${combined.slice(0, 200)}`
      : "agy /usage returned empty output.",
  };
}
