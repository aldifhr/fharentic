import { z } from "zod";

/**
 * Runtime validation at the API boundary (zod): the UI only trusts payloads
 * that actually have the shape it renders, instead of casting blindly.
 */
export const WorkspaceListSchema = z.object({
  workspaces: z.array(z.string()),
  current: z.string(),
});

export const ProviderSchema = z.object({
  id: z.string(),
  kind: z.enum(["simulated", "custom", "cli"]),
  name: z.string(),
  baseUrl: z.string(),
  model: z.string(),
  command: z.string(),
  apiKeySet: z.boolean(),
  installed: z.boolean().nullable(),
  builtin: z.boolean(),
});

export const ProvidersResponseSchema = z.object({
  providers: z.array(ProviderSchema),
  activeProviderId: z.string(),
});

export const ModelsResponseSchema = z.object({ models: z.array(z.string()) });

export const SettingsSchema = z.object({
  name: z.string(),
  email: z.string(),
  workspace: z.string(),
  role: z.string(),
  workspaces: z.array(z.string()).optional(),
});
