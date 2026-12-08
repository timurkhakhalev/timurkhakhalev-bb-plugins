import { execFile } from "node:child_process";
import { access } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { experimental_defineHostEntry } from "@get-bb/plugin-sdk/host";
import { hostContract, type UsageResult } from "./contracts.ts";
import { classifyFailureText, parseAgyUsageOutput } from "./usage.ts";

const execFileAsync = promisify(execFile);
const USAGE_TIMEOUT_MS = 25_000;

async function isExecutable(filePath: string): Promise<boolean> {
  try {
    await access(filePath);
    return true;
  } catch {
    return false;
  }
}

async function resolveAgyCommand(): Promise<string> {
  const candidates = [
    path.join(homedir(), ".local", "bin", "agy"),
    path.join(homedir(), ".gemini", "antigravity-cli", "bin", "agy"),
    "/opt/homebrew/bin/agy",
    "/usr/local/bin/agy",
  ];

  for (const candidate of candidates) {
    if (await isExecutable(candidate)) return candidate;
  }
  return "agy";
}

function isEnoent(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code?: unknown }).code === "ENOENT"
  );
}

async function readAgyUsage(signal?: AbortSignal): Promise<UsageResult> {
  const command = await resolveAgyCommand();

  try {
    const { stdout, stderr } = await execFileAsync(
      command,
      ["-p", "/usage", "--output-format", "json"],
      {
        timeout: USAGE_TIMEOUT_MS,
        maxBuffer: 1024 * 1024,
        encoding: "utf8",
        signal,
      },
    );
    return parseAgyUsageOutput(stdout, stderr);
  } catch (error) {
    if (isEnoent(error)) {
      return {
        status: "not_installed",
        plan: null,
        accountEmail: null,
        planLabel: null,
      };
    }

    const stdout =
      typeof error === "object" && error !== null && "stdout" in error && typeof error.stdout === "string"
        ? error.stdout
        : "";
    const stderr =
      typeof error === "object" && error !== null && "stderr" in error && typeof error.stderr === "string"
        ? error.stderr
        : "";

    if (stdout.trim()) {
      return parseAgyUsageOutput(stdout, stderr);
    }

    const combined = `${stderr}\n${error instanceof Error ? error.message : String(error)}`;
    const classified = classifyFailureText(combined);
    if (classified) return classified;

    return {
      status: "error",
      plan: null,
      accountEmail: null,
      planLabel: null,
      message: error instanceof Error ? error.message : "Failed to collect Antigravity usage.",
    };
  }
}

export default experimental_defineHostEntry({
  contract: hostContract,
  handlers: {
    readAgyUsage: async (_input, context) => readAgyUsage(context.signal),
  },
});
