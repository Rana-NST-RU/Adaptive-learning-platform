import path from 'node:path';
import { config as loadEnv } from 'dotenv';
import type { NextConfig } from 'next';

// Next.js reads apps/web/.env*. Also read the repo-root .env as a fallback, so
// keys kept at the monorepo root (GROQ_API_KEY, VOYAGE_API_KEY, TAVILY_API_KEY…)
// work too. Values already set (apps/web/.env.local, the shell) win.
loadEnv({ path: path.resolve(import.meta.dirname, '../../.env'), quiet: true });

const config: NextConfig = {
  // The engine is a workspace package compiled to ESM in packages/engine/dist.
  transpilePackages: ['@alp/engine'],
};

export default config;
