'use client';
import { useEffect } from 'react';

// Sends browser errors to /api/errors (Phase J observability): uncaught errors
// and rejected promises, at most 5 per page load and each kind once. Errors
// from browser extensions and the harmless ResizeObserver warning are skipped.

const sent = new Set<string>();
const MAX_PER_PAGE = 5;

export function reportClientError(e: unknown) {
  const err = e instanceof Error ? e : new Error(typeof e === 'string' ? e : 'Unhandled rejection');
  const stack = err.stack ?? '';
  if (/(chrome|moz|safari)-extension:\/\//.test(stack) || /ResizeObserver loop/.test(err.message)) return;
  const key = `${err.name}:${err.message}`;
  if (sent.has(key) || sent.size >= MAX_PER_PAGE) return;
  sent.add(key);
  void fetch('/api/errors', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name: err.name.slice(0, 100), message: err.message.slice(0, 2000), stack: stack.slice(0, 8000), path: window.location.pathname }),
    keepalive: true,
  }).catch(() => {});
}

export function ErrorReporter() {
  useEffect(() => {
    const onError = (ev: ErrorEvent) => reportClientError(ev.error ?? ev.message);
    const onRejection = (ev: PromiseRejectionEvent) => reportClientError(ev.reason);
    window.addEventListener('error', onError);
    window.addEventListener('unhandledrejection', onRejection);
    return () => {
      window.removeEventListener('error', onError);
      window.removeEventListener('unhandledrejection', onRejection);
    };
  }, []);
  return null;
}
