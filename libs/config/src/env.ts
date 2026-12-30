import { z } from 'zod';

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  DATABASE_URL: z.string().url().optional(),
  KEYCLOAK_URL: z.string().url().optional(),
  KEYCLOAK_REALM: z.string().optional(),
  KEYCLOAK_CLIENT_ID: z.string().optional(),
  KEYCLOAK_CLIENT_SECRET: z.string().optional(),
  SESSION_SECRET: z.string().min(32).optional(),
  BFF_PUBLIC_URL: z.string().url().optional(),
  WEB_URL: z.string().url().optional(),
  // URL absoluta OU caminho relativo (`/bff`) quando servido via proxy reverso same-origin.
  NEXT_PUBLIC_BFF_URL: z
    .union([z.string().url(), z.string().startsWith('/')])
    .optional(),
  AI_ROUTER_URL: z.string().url().optional(),
  AI_ROUTER_API_KEY: z.string().optional(),
  PLUGGY_CLIENT_ID: z.string().optional(),
  PLUGGY_CLIENT_SECRET: z.string().optional(),
  PLUGGY_WEBHOOK_SECRET: z.string().optional(),
  PLUGGY_API_BASE_URL: z.string().url().optional(),
  /** 32 bytes em base64 (`openssl rand -base64 32`): chave AES-256-GCM do Client Secret Pluggy por usuário. */
  PLUGGY_CREDENTIALS_KEY: z.string().optional(),
  BANKING_MS_KEYCLOAK_CLIENT_ID: z.string().optional(),
  BANKING_MS_KEYCLOAK_CLIENT_SECRET: z.string().optional(),
  TRANSACTIONS_MS_URL: z.string().url().optional(),
});

export type Env = z.infer<typeof envSchema>;

export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const normalized = Object.fromEntries(
    Object.entries(source).filter(([, value]) => value !== ''),
  );
  const result = envSchema.safeParse(normalized);
  if (!result.success) {
    const issues = result.error.issues
      .map((issue) => `${issue.path.join('.')}: ${issue.message}`)
      .join('; ');
    throw new Error(`Invalid environment variables: ${issues}`);
  }
  return result.data;
}
