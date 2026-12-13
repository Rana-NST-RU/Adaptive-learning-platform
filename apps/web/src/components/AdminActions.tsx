'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { api } from '@/lib/api';

// Admin console actions (Step 56): re-queue a failed job, change a feature flag.

function useAction() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async (url: string, payload: unknown, method?: string) => {
    setBusy(true);
    setError(null);
    try {
      await api(url, payload, method);
      router.refresh();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const note = error && (
    <span className="text-sm" role="status" style={{ color: 'var(--bad)' }}>
      {error}
    </span>
  );
  return { busy, run, note };
}

export function RequeueButton({ jobId, kind }: { jobId: string; kind: string }) {
  const { busy, run, note } = useAction();
  return (
    <span className="flex items-center gap-2">
      <button className="btn btn-ghost text-sm" disabled={busy} aria-label={`Re-queue ${kind} job`} onClick={() => run(`/api/admin/jobs/${jobId}`, {})}>
        {busy ? 'Queueing…' : 'Re-queue'}
      </button>
      {note}
    </span>
  );
}

export function FlagSelect({ flag, label, value, options }: { flag: string; label: string; value: string; options: readonly string[] }) {
  const { busy, run, note } = useAction();
  return (
    <span className="flex items-center gap-2">
      <select
        className="input"
        aria-label={label}
        value={value}
        disabled={busy}
        onChange={(e) => {
          if (window.confirm(`Set ${label} to “${e.target.value}”?`)) void run('/api/admin/flags', { key: flag, value: e.target.value }, 'PUT');
        }}
      >
        {options.map((o) => (
          <option key={o} value={o}>
            {o}
          </option>
        ))}
      </select>
      {note}
    </span>
  );
}
