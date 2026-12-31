// Which release is running (docs/RELEASING.md). The image sets APP_VERSION
// and GIT_SHA when it is built; anywhere else it is "dev".
export function buildInfo(): { version: string; commit: string | null } {
  return { version: process.env.APP_VERSION || 'dev', commit: process.env.GIT_SHA?.slice(0, 12) || null };
}
