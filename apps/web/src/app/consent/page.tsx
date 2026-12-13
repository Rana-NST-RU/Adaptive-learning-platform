import Link from 'next/link';
import { redirect } from 'next/navigation';
import { getUser } from '@/server/auth';
import { latestParentRequest } from '@/server/privacy/consent';
import { PENDING_ACCOUNT_DAYS } from '@/server/privacy/age';
import { ConsentRequestForm } from '@/components/PrivacyActions';
import { SignOutButton } from '@/components/DashboardActions';

// Where an under-16 waits for approval (Step 50). Learner pages send them here
// (requireActivePage) until a consent covers them.
export default async function ConsentPage() {
  const user = await getUser();
  if (!user) redirect('/login');
  if (user.consent === 'ok') redirect('/learn');
  const last = user.consent === 'parent' ? await latestParentRequest(user.id) : null;

  return (
    <main className="mx-auto max-w-lg space-y-6 px-6 py-8">
      <h1 className="text-2xl font-bold">One more step, {user.name.split(' ')[0]}</h1>
      {user.consent === 'parent' ? (
        <section className="card space-y-4 p-5">
          <p>Because you’re under 16, a parent or guardian needs to approve your account before you start. We’ll email them a link.</p>
          {last && (
            <p className="muted text-sm" data-testid="last-request">
              {last.status === 'pending'
                ? `We emailed ${last.email}. You can send it again or to someone else.`
                : last.status === 'declined'
                  ? `${last.email} declined. You can ask someone else.`
                  : `${last.email} withdrew their approval.`}
            </p>
          )}
          <ConsentRequestForm />
        </section>
      ) : (
        <section className="card space-y-3 p-5">
          <p>Because you’re under 13, your school approves your account when you join your class with the code your teacher gives you.</p>
          <p className="muted text-sm">Joining a class with a code is coming soon.</p>
        </section>
      )}
      <p className="muted text-sm">
        If nobody approves the account within {PENDING_ACCOUNT_DAYS} days, it’s deleted with everything in it.{' '}
        <Link href="/privacy" className="underline">
          How we use your data
        </Link>{' '}
        ·{' '}
        <Link href="/account" className="underline">
          Your data
        </Link>
      </p>
      <SignOutButton />
    </main>
  );
}
