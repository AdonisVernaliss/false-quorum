import { z } from "zod";

const environmentSchema = z
  .object({
    NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
    PORT: z.coerce.number().int().min(1).max(65_535).default(3000),
    DATABASE_URL: z.string().min(1),
    SESSION_SECRET: z.string().min(32),
    PUBLIC_APP_URL: z.url(),
    ALLOWED_ORIGINS: z.string().min(1),
  })
  .transform((environment) => ({
    nodeEnv: environment.NODE_ENV,
    port: environment.PORT,
    databaseUrl: environment.DATABASE_URL,
    sessionSecret: environment.SESSION_SECRET,
    publicAppUrl: environment.PUBLIC_APP_URL,
    allowedOrigins: environment.ALLOWED_ORIGINS.split(",").map((origin) =>
      z.url().parse(origin.trim()),
    ),
  }));

export type ServerConfig = z.infer<typeof environmentSchema>;

export function loadConfig(environment: NodeJS.ProcessEnv = process.env): ServerConfig {
  return environmentSchema.parse(environment);
}
