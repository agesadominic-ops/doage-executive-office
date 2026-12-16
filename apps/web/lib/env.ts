import { z } from "zod";

const schema = z.object({
  NEXT_PUBLIC_SUPABASE_URL: z.string().url(),
  NEXT_PUBLIC_SUPABASE_ANON_KEY: z.string().min(20),
  NEXT_PUBLIC_APP_URL: z.string().url().default("http://localhost:3000"),
  NEXT_PUBLIC_AUTH_PROVIDERS: z.string().optional().default(""),
});

export type PublicEnv = z.infer<typeof schema>;

let cached: PublicEnv | null = null;

/** Public configuration. Only NEXT_PUBLIC_ values live here: secrets never reach the browser. */
export function env(): PublicEnv {
  if (cached) return cached;
  const parsed = schema.safeParse({
    NEXT_PUBLIC_SUPABASE_URL: process.env.NEXT_PUBLIC_SUPABASE_URL,
    NEXT_PUBLIC_SUPABASE_ANON_KEY: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
    NEXT_PUBLIC_APP_URL: process.env.NEXT_PUBLIC_APP_URL || undefined,
    NEXT_PUBLIC_AUTH_PROVIDERS: process.env.NEXT_PUBLIC_AUTH_PROVIDERS,
  });
  if (!parsed.success) {
    throw new Error(
      "Missing or invalid configuration: set NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY (see apps/web/.env.example).",
    );
  }
  cached = parsed.data;
  return cached;
}

export function oauthProviders(): Array<"google" | "azure"> {
  return env()
    .NEXT_PUBLIC_AUTH_PROVIDERS.split(",")
    .map((p) => p.trim())
    .filter((p): p is "google" | "azure" => p === "google" || p === "azure");
}
