import Link from 'next/link';
import { PolicyContact } from '@/components/PolicyContact';
import { TERMS, TERMS_VERSION } from '@/server/privacy/terms';

export const metadata = { title: 'Terms of service' };
// The contact comes from the host's settings, so render per request.
export const dynamic = 'force-dynamic';

// The terms of service (Phase J privacy), public. Its text lives in server/privacy/terms.ts.
export default function TermsPage() {
  return (
    <main className="mx-auto max-w-2xl space-y-6 px-6 py-8">
      <header className="space-y-1">
        <h1 className="text-2xl font-bold">Terms of service</h1>
        <p className="muted text-sm">Version {TERMS_VERSION}</p>
      </header>
      {TERMS.map((s) => (
        <section key={s.title} className="space-y-2">
          <h2 className="text-lg font-semibold">{s.title}</h2>
          <ul className="list-disc space-y-1 pl-5">
            {s.points.map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ul>
        </section>
      ))}
      <p>
        How we handle your data is in{' '}
        <Link href="/privacy" className="underline">
          How we use your data
        </Link>
        .
      </p>
      <PolicyContact />
      <p>
        <Link href="/" className="underline">
          Back
        </Link>
      </p>
    </main>
  );
}
