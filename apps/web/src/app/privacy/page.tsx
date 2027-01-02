import Link from 'next/link';
import { PolicyContact } from '@/components/PolicyContact';
import { NOTICE, NOTICE_VERSION, TEACHER_CAN_SEE, TEACHER_CANNOT_SEE } from '@/server/privacy/notice';

export const metadata = { title: 'How we use your data' };
// The contact comes from the host's settings, so render per request.
export const dynamic = 'force-dynamic';

// The privacy notice (Step 50), public. Its text lives in server/privacy/notice.ts.
export default function PrivacyPage() {
  return (
    <main className="mx-auto max-w-2xl space-y-6 px-6 py-8">
      <header className="space-y-1">
        <h1 className="text-2xl font-bold">How we use your data</h1>
        <p className="muted text-sm">Version {NOTICE_VERSION}</p>
      </header>
      {NOTICE.map((s) => (
        <section key={s.title} className="space-y-2">
          <h2 className="text-lg font-semibold">{s.title}</h2>
          <ul className="list-disc space-y-1 pl-5">
            {s.points.map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ul>
        </section>
      ))}
      <section className="space-y-2">
        <h2 className="text-lg font-semibold">If you join a class</h2>
        <p>Your teacher can see {TEACHER_CAN_SEE.join(', ')}.</p>
        <p>They can’t see {TEACHER_CANNOT_SEE.join(', ')}. You’ll be asked to agree before you join, and you can leave a class at any time.</p>
      </section>
      <PolicyContact />
      <p>
        The rules for using the app are in the{' '}
        <Link href="/terms" className="underline">
          terms of service
        </Link>
        .
      </p>
      <p>
        <Link href="/" className="underline">
          Back
        </Link>
      </p>
    </main>
  );
}
