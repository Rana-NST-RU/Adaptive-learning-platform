import Link from 'next/link';
import { ConfirmEmail } from '@/components/AccountForms';

// The link from the confirmation email. Confirming needs a click, so mail scanners that open links don't confirm it.
export default async function VerifyEmailPage({ searchParams }: { searchParams: Promise<{ token?: string }> }) {
  const { token } = await searchParams;
  if (!token)
    return (
      <main className="mx-auto max-w-sm px-6 py-16 text-sm">
        This page needs the link from your email.{' '}
        <Link className="underline" href="/learn">
          Back to learning
        </Link>
        .
      </main>
    );
  return <ConfirmEmail token={token} />;
}
