// Error text made safe to store and group (Phase J observability). Pure, no
// database, so unit tests load it directly.

import { createHash } from 'node:crypto';

// Errors can carry what a learner typed, an email address, a key from a failed
// provider call or a link token. Before an error is stored, `scrub` replaces
// those; `fingerprint` then groups repeats of the same error, ignoring ids,
// numbers, quoted values and line numbers, which change from one occurrence
// (or one build) to the next.

const RULES: Array<[RegExp, string]> = [
  [/postgres(?:ql)?:\/\/\S+/gi, '[database-url]'],
  [/\b[\w.+-]+@[\w-]+(?:\.[\w-]+)+\b/g, '[email]'],
  [/\b(bearer|basic)\s+[\w.~+/=-]+/gi, '$1 [redacted]'],
  [/\b(?:sk-ant-|sk-|gsk_|re_|tvly-|ghp_|github_pat_)[\w-]{8,}/g, '[key]'],
  [/([?&;]\s*(?:token|key|secret|code|password|signature|sig)=)[^&\s"']+/gi, '$1[redacted]'],
  [/\b(password|secret|token|api[_-]?key)(["']?\s*[:=]\s*["']?)[^\s"',;&}]+/gi, '$1$2[redacted]'],
  [/\b[A-Za-z0-9_-]{32,}\b/g, '[token]'],
];

export const MESSAGE_MAX = 500;
export const STACK_MAX = 4000;

/** Remove emails, keys, tokens and database URLs, and cap the length. */
export function scrub(text: string, max = MESSAGE_MAX): string {
  let out = text;
  for (const [re, to] of RULES) out = out.replace(re, to);
  return out.length > max ? `${out.slice(0, max - 1)}…` : out;
}

const UUID = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi;
const UUID_SEGMENT = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The message with the parts that vary between occurrences replaced. */
export function normaliseMessage(message: string): string {
  return message
    .replace(UUID, '<id>')
    .replace(/(["'`])(?:(?!\1).){0,200}\1/g, '<s>')
    .replace(/\b0x[0-9a-f]+\b/gi, '<n>')
    .replace(/\d+(\.\d+)?/g, '<n>')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * The first frame of the stack that is the app's own code, as a function name
 * (or, for an anonymous function, the file name without hashes), so the same
 * error groups together across builds.
 */
export function topFrame(stack: string | null | undefined): string {
  for (const line of (stack ?? '').split('\n')) {
    const m = /^\s*at\s+(?:(.+?)\s+\()?(.+?)(?::\d+)?(?::\d+)?\)?\s*$/.exec(line);
    if (!m) continue;
    const [, fn, file] = m;
    if (/node_modules|node:|\(native\)|<anonymous>$/.test(file ?? '') || /^node:/.test(fn ?? '')) continue;
    if (fn && fn !== '<anonymous>') return fn.replace(/^async\s+/, '');
    const base = (file ?? '').split(/[\\/]/).pop() ?? '';
    return base.replace(/[.-]?[0-9a-f]{6,}/gi, '').replace(/\?.*$/, '');
  }
  return '';
}

/** A page or API path with ids and tokens replaced: `/api/sessions/:id/answer`. Query strings are dropped. */
export function normaliseRoute(path: string | null | undefined): string | null {
  if (!path) return null;
  const clean = path.split(/[?#]/)[0]!;
  return (
    clean
      .split('/')
      .map((seg) => (UUID_SEGMENT.test(seg) || /^\d+$/.test(seg) || /^[A-Za-z0-9_-]{20,}$/.test(seg) ? ':id' : seg))
      .join('/')
      .slice(0, 200) || '/'
  );
}

/** Errors with the same source, name, message shape and top frame share a fingerprint. */
export function fingerprint(e: { source: string; name: string; message: string; stack?: string | null }): string {
  return createHash('sha256')
    .update([e.source, e.name, normaliseMessage(e.message), topFrame(e.stack)].join('|'))
    .digest('hex')
    .slice(0, 16);
}
