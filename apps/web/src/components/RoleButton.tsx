'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { api } from '@/lib/api';

/** Moves a user between learner and teacher on the admin page (Step 49). */
export function RoleButton({ userId, name, role }: { userId: string; name: string; role: 'learner' | 'teacher' }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const to = role === 'learner' ? 'teacher' : 'learner';
  return (
    <span className="flex items-center gap-2">
      <button
        className="btn btn-ghost text-sm"
        disabled={busy}
        aria-label={to === 'teacher' ? `Make ${name} a teacher` : `Make ${name} a learner`}
        onClick={async () => {
          setBusy(true);
          setError(null);
          try {
            await api(`/api/admin/users/${userId}/role`, { role: to }, 'PUT');
            router.refresh();
          } catch (e) {
            setError((e as Error).message);
          } finally {
            setBusy(false);
          }
        }}
      >
        {busy ? 'Saving…' : to === 'teacher' ? 'Make teacher' : 'Make learner'}
      </button>
      {error && (
        <span className="text-sm" style={{ color: 'var(--bad)' }}>
          {error}
        </span>
      )}
    </span>
  );
}
