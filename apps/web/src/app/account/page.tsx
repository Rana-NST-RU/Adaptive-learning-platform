import Link from 'next/link';
import { redirect } from 'next/navigation';
import { eq } from 'drizzle-orm';
import { currentSessionId, getUser } from '@/server/auth';
import { liveSessions } from '@/server/accounts';
import { ChangeNameForm, ChangePasswordForm, ResendVerification, SignOutOthersButton } from '@/components/AccountForms';
import { db, schema } from '@/server/db';
import { DeleteAccountForm, DeleteNoteButton } from '@/components/PrivacyActions';

// "Your data" (Step 50): the assistants' notes, a download of everything, and account deletion.
// Open to accounts waiting for consent too.
export default async function AccountPage() {
  const user = await getUser();
  if (!user) redirect('/login');
  const profile = await db.query.learnerProfiles.findFirst({ where: eq(schema.learnerProfiles.userId, user.id) });
  const notes = [...(profile?.memory ?? [])].reverse();
  const sessions = await liveSessions(user.id, await currentSessionId());

  return (
    <main className="mx-auto max-w-2xl space-y-6 px-6 py-8">
      <header className="flex items-center justify-between">
        <h1 className="text-2xl font-bold">Your data</h1>
        <Link href={user.consent === 'ok' ? '/learn' : '/consent'} className="btn btn-ghost">
          Back
        </Link>
      </header>

      <section className="card space-y-3 p-5" data-testid="security">
        <h2 className="text-lg font-semibold">Signing in</h2>
        <ChangeNameForm name={user.name} />
        <p className="text-sm">
          {user.email} ·{' '}
          {user.emailVerified ? (
            'confirmed'
          ) : (
            <>
              not confirmed yet <ResendVerification label="Send a confirmation link" />
            </>
          )}
        </p>
        <ChangePasswordForm />
        <h3 className="font-medium">Where you’re signed in</h3>
        <ul className="space-y-1 text-sm" data-testid="sessions">
          {sessions.map((s) => (
            <li key={s.id}>
              {s.userAgent ? s.userAgent.slice(0, 80) : 'Unknown browser'} · last active {s.lastSeenAt.toLocaleDateString('en-GB')}
              {s.current ? ' · this browser' : ''}
            </li>
          ))}
        </ul>
        {sessions.length > 1 && <SignOutOthersButton />}
        <p className="muted text-sm">You stay signed in for up to 30 days, or until 14 days without a visit.</p>
      </section>

      <section className="card space-y-3 p-5">
        <h2 className="text-lg font-semibold">What the assistants remember about you</h2>
        <p className="muted text-sm">Short notes that help the tutor and coach adapt to you. Delete any you don’t want kept.</p>
        {notes.length === 0 ? (
          <p className="muted text-sm">No notes yet.</p>
        ) : (
          <ul className="space-y-2">
            {notes.map((n) => (
              <li key={n.at} className="flex items-start justify-between gap-3" data-testid="memory-note">
                <span>
                  {n.note}
                  <span className="muted block text-xs">
                    {n.source === 'teacher' ? 'From your teacher · ' : ''}
                    {new Date(n.at).toLocaleDateString('en-GB')}
                  </span>
                </span>
                <DeleteNoteButton at={n.at} />
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="card space-y-3 p-5">
        <h2 className="text-lg font-semibold">Download your data</h2>
        <p className="muted text-sm">Everything we hold about you, as a JSON file: answers, progress, tutor chats, notes and settings.</p>
        <a href="/api/me/export" className="btn btn-ghost" download>
          Download
        </a>
      </section>

      <section className="card space-y-3 p-5">
        <h2 className="text-lg font-semibold">Delete your account</h2>
        <p className="muted text-sm">
          Deletes your account, answers, progress, chats and notes for good. A course you built stays only for people already learning it, without your name.
        </p>
        <DeleteAccountForm />
      </section>

      <p className="text-sm">
        <Link href="/privacy" className="underline">
          How we use your data
        </Link>
        {' · '}
        <Link href="/terms" className="underline">
          Terms of service
        </Link>
      </p>
    </main>
  );
}
