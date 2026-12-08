import assert from "node:assert/strict";
import test from "node:test";
import { parseAgyUsageOutput } from "./usage.ts";

test("parses agy /usage JSON, orders 5h before 7d, and drops epoch reset times", () => {
  const sample = JSON.stringify({
    status: "SUCCESS",
    command: {
      name: "usage",
      data: {
        groups: [
          {
            name: "Gemini Models",
            buckets: [
              {
                id: "gemini-weekly",
                name: "Weekly Limit Remaining",
                window: "weekly",
                remaining_fraction: 0.5285,
                reset_time: "2026-12-13T13:00:28Z",
              },
              {
                id: "gemini-5h",
                name: "Five Hour Limit Remaining",
                window: "5h",
                remaining_fraction: 0.4403,
                reset_time: "2026-12-08T17:45:42Z",
              },
            ],
          },
          {
            name: "Claude and GPT models",
            buckets: [
              {
                id: "3p-weekly",
                name: "Weekly Limit Remaining",
                window: "weekly",
                remaining_fraction: 1,
                reset_time: "1970-01-01T00:00:00Z",
              },
              {
                id: "3p-5h",
                name: "Five Hour Limit Remaining",
                window: "5h",
                remaining_fraction: 1,
                reset_time: "1970-01-01T00:00:00Z",
              },
            ],
          },
        ],
      },
    },
  });

  const result = parseAgyUsageOutput(sample);
  assert.equal(result.status, "ok");
  assert.deepEqual(
    result.windows.map((w) => ({
      label: w.label,
      usedPercent: w.usedPercent,
      resetsAt: w.resetsAt,
    })),
    [
      { label: "Gemini 5h", usedPercent: 56, resetsAt: "2026-12-08T17:45:42.000Z" },
      { label: "Gemini 7d", usedPercent: 47, resetsAt: "2026-12-13T13:00:28.000Z" },
      { label: "Claude/GPT 5h", usedPercent: 0, resetsAt: null },
      { label: "Claude/GPT 7d", usedPercent: 0, resetsAt: null },
    ],
  );
});

test("classifies unauthenticated and expired outputs", () => {
  const unauth = parseAgyUsageOutput("", "Error: not logged in. Run `agy` to authenticate.");
  assert.equal(unauth.status, "unauthenticated");

  const expired = parseAgyUsageOutput("", "oauth2: invalid_grant token expired");
  assert.equal(expired.status, "expired");
});
