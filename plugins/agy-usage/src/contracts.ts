import { defineRpcContract } from "@get-bb/plugin-sdk";
import { z } from "zod";

export const usagePlanSchema = z.object({
  id: z.string().min(1),
  multiplier: z.number().int().positive().nullable(),
});

export const usageWindowKindSchema = z.enum(["five-hour", "daily", "weekly", "custom"]);

export const usageWindowSchema = z.object({
  kind: usageWindowKindSchema.default("custom"),
  id: z.string().min(1),
  label: z.string().min(1),
  usedPercent: z.number().nonnegative(),
  resetsAt: z.string().nullable(),
  model: z.string().nullable(),
  cost: z
    .object({
      usedUsdCents: z.number().nonnegative(),
      limitUsdCents: z.number().positive(),
    })
    .nullable(),
});

const baseUsageFields = {
  plan: usagePlanSchema.nullable().default(null),
  accountEmail: z.string().nullable(),
  planLabel: z.string().nullable(),
};

export const usageSchema = z.discriminatedUnion("status", [
  z.object({
    status: z.literal("ok"),
    ...baseUsageFields,
    windows: z.array(usageWindowSchema),
  }),
  z.object({
    status: z.literal("not_installed"),
    ...baseUsageFields,
  }),
  z.object({
    status: z.literal("unauthenticated"),
    ...baseUsageFields,
  }),
  z.object({
    status: z.literal("expired"),
    ...baseUsageFields,
  }),
  z.object({
    status: z.literal("error"),
    ...baseUsageFields,
    message: z.string(),
  }),
]);

export type UsageResult = z.infer<typeof usageSchema>;
export type UsageWindow = z.infer<typeof usageWindowSchema>;

export const accountKeySchema = z.string().min(1).nullable().default(null);

export const resourceSchema = z.object({
  accountKey: accountKeySchema,
  id: z.string().min(1),
  providerId: z.string().min(1),
  label: z.string().min(1),
  scope: z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("shared") }),
    z.object({
      kind: z.literal("host"),
      hostId: z.string().min(1),
      hostName: z.string().min(1),
    }),
  ]),
});

export const listResourcesOutputSchema = z.object({
  label: z.string().min(1).optional(),
  resources: z.array(resourceSchema),
});

export const getResourceOutputSchema = z.object({
  accountKey: accountKeySchema,
  observedAt: z.number().int().nonnegative().nullable(),
  usage: usageSchema,
});

export const LIST_RESOURCES_METHOD = "provider-usage.v1.listResources";
export const GET_RESOURCE_METHOD = "provider-usage.v1.getResource";

export const providerUsageV1Contract = defineRpcContract({
  [LIST_RESOURCES_METHOD]: {
    input: z.object({}),
    output: listResourcesOutputSchema,
    experimental_description:
      "Lists connected and offline hosts where the built-in acp-antigravity provider is available.",
  },
  [GET_RESOURCE_METHOD]: {
    input: z.object({
      resourceId: z.string().min(1),
      refresh: z.boolean(),
    }),
    output: getResourceOutputSchema,
    experimental_description:
      "Collects Google Antigravity (agy) quota windows from the target host via `agy -p /usage --output-format json`.",
  },
});

export const hostContract = defineRpcContract({
  readAgyUsage: {
    input: z.object({}).strict(),
    output: usageSchema,
    experimental_retryable: true,
  },
});
