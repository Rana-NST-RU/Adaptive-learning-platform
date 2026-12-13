import Link from 'next/link';
import { parentConsentView } from '@/server/privacy/consent';
import { NOTICE } from '@/server/privacy/notice';
import { ParentDecision } from '@/components/PrivacyActions';

export const metadata = { title: 'Approve a learning account' };

// A parent's page from the approval email (Step 50). No sign-in: the link's token identifies the request.
export default async function ParentConsentPage({ searchParams }: { searchParams: Promise<{ token?: string }> }) {
  const token = (await searchParams).token ?? '';
  const view = await parentConsentView(token);
  if (!view) {
    return (
      <main className="mx-auto max-w-lg space-y-4 px-6 py-8">
        <h1 className="text-2xl font-bold">This link isn’t valid</h1>
        <p>Check that you copied the whole link from the email.</p>
      </main>
    );
  }
  return (
    <main className="mx-auto max-w-lg space-y-6 px-6 py-8">
      <h1 className="text-2xl font-bold">Approve {view.child}’s learning account</h1>
      <p>{view.child} signed up for an adaptive learning app and asked you to approve it. Here is what it does with their data:</p>
      {NOTICE.slice(0, 3).map((s) => (
        <section key={s.title} className="space-y-1">
          <h2 className="font-semibold">{s.title}</h2>
          <ul className="list-disc space-y-1 pl-5 text-sm">
            {s.points.map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ul>
        </section>
      ))}
      <p className="text-sm">
        <Link href="/privacy" className="underline">
          The full notice
        </Link>
        . You can withdraw your approval at any time from this same link.
      </p>
      <section className="card p-5">
        <ParentDecision token={token} status={view.status} expired={view.expired} />
      </section>
    </main>
  );
}
