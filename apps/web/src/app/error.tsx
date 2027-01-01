'use client';
import { useEffect } from 'react';
import { reportClientError } from '@/components/ErrorReporter';

// Shown when a page fails (Phase J observability). A server error was already
// recorded on the server (it has a digest, shown as the code); a browser-only
// one is reported from here.
export default function PageError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    if (!error.digest) reportClientError(error);
  }, [error]);
  return (
    <main className="mx-auto max-w-xl space-y-4 px-6 py-16 text-center">
      <h1 className="text-2xl font-bold">Something went wrong</h1>
      <p className="muted">It has been recorded. Try again, or go back to your learning.</p>
      {error.digest && <p className="muted text-sm">Code: {error.digest}</p>}
      <div className="flex justify-center gap-2">
        <button className="btn btn-primary" onClick={reset}>
          Try again
        </button>
        <a className="btn btn-ghost" href="/learn">
          Back to learning
        </a>
      </div>
    </main>
  );
}
