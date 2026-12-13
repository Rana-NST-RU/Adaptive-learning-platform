import Link from 'next/link';
import { ResetPasswordForm } from '@/components/AccountForms';

export default async function ResetPasswordPage({ searchParams }: { searchParams: Promise<{ token?: string }> }) {
  const { token } = await searchParams;
  if (!token)
    return (
      <main className="mx-auto max-w-sm px-6 py-16 text-sm">
        This page needs the link from your email.{' '}
        <Link className="underline" href="/forgot-password">
          Ask for a new one
        </Link>
        .
      </main>
    );
  return <ResetPasswordForm token={token} />;
}
