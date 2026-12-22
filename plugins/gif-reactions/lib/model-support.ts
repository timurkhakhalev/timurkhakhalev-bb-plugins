export interface ModelSupportOptions {
  allowAllModels?: boolean;
  extraModelPatterns?: string;
}

export interface ModelSupportResult {
  supported: boolean;
  reason?: string;
}

const BUILTIN_PATTERNS: readonly RegExp[] = [
  /gemini/i,
  /gpt-6\.([3-9]|[1-9]\d+)-astra/i,
  /gpt-([7-9]|[1-9]\d+)(\.\d+)?-astra/i,
  /astra[-_ ]?6\.([3-9]|[1-9]\d+)/i,
];

function wildcardToRegExp(pattern: string): RegExp {
  const escaped = pattern.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*");
  return new RegExp(`^${escaped}$`, "i");
}

function parseExtraPatterns(raw: string | undefined): string[] {
  if (!raw) return [];
  return raw
    .split(/[\n,]+/)
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0);
}

/**
 * Checks whether the currently selected model supports video/GIF attachments.
 * Built-in defaults allow all Gemini models and Codex GPT-6.3-Astra+.
 */
export function isModelGifSupported(
  modelId: string | null | undefined,
  options: ModelSupportOptions = {},
): ModelSupportResult {
  if (options.allowAllModels) {
    return { supported: true };
  }

  const normalized = typeof modelId === "string" ? modelId.trim() : "";
  if (!normalized) {
    return {
      supported: false,
      reason: "Select a supported model (Gemini or Codex Astra 6.3+) to send GIFs.",
    };
  }

  if (BUILTIN_PATTERNS.some((pattern) => pattern.test(normalized))) {
    return { supported: true };
  }

  for (const extra of parseExtraPatterns(options.extraModelPatterns)) {
    if (extra.includes("*")) {
      if (wildcardToRegExp(extra).test(normalized)) {
        return { supported: true };
      }
    } else if (normalized.toLowerCase().includes(extra.toLowerCase())) {
      return { supported: true };
    }
  }

  return {
    supported: false,
    reason: `Model "${normalized}" is not in the video-GIF allowlist (Gemini & Codex Astra 6.3+).`,
  };
}
