'use client';
import { useRouter } from 'next/navigation';
import { useState, type ReactNode } from 'react';
import { api } from '@/lib/api';

// Class (cohort) controls (Step 51): the teacher's create, confirm, remove and
// close buttons, and the learner's join and leave.

const errorText = (e: unknown) => (e as Error).message;

function Message({ msg }: { msg: { ok: boolean; text: string } | null }) {
  if (!msg) return null;
  return (
    <p className="text-sm" style={{ color: msg.ok ? 'var(--good)' : 'var(--bad)' }}>
      {msg.text}
    </p>
  );
}

/** Runs an action, refreshes the page, and shows an error inline. */
function ActionButton({
  label,
  busyLabel,
  ariaLabel,
  confirmText,
  className = 'btn btn-ghost text-sm',
  run,
}: {
  label: string;
  busyLabel: string;
  ariaLabel?: string;
  confirmText?: string;
  className?: string;
  run: () => Promise<unknown>;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <span className="flex items-center gap-2">
      <button
        className={className}
        disabled={busy}
        aria-label={ariaLabel ?? label}
        onClick={async () => {
          if (confirmText && !window.confirm(confirmText)) return;
          setBusy(true);
          setError(null);
          try {
            await run();
            router.refresh();
          } catch (e) {
            setError(errorText(e));
          } finally {
            setBusy(false);
          }
        }}
      >
        {busy ? busyLabel : label}
      </button>
      {error && <Message msg={{ ok: false, text: error }} />}
    </span>
  );
}

export function CreateCohortForm({ courses }: { courses: Array<{ id: string; title: string }> }) {
  const router = useRouter();
  const [name, setName] = useState('');
  const [courseId, setCourseId] = useState(courses[0]?.id ?? '');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  if (!courses.length) return <p className="muted text-sm">No course is ready to teach yet.</p>;
  return (
    <form
      className="flex flex-wrap items-end gap-2"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setMsg(null);
        try {
          const c = await api<{ joinCode: string }>('/api/teach/cohorts', { name, courseId });
          setMsg({ ok: true, text: `Class opened. Its join code is ${c.joinCode}.` });
          setName('');
          router.refresh();
        } catch (err) {
          setMsg({ ok: false, text: errorText(err) });
        } finally {
          setBusy(false);
        }
      }}
    >
      <label className="space-y-1 text-sm">
        <span className="block">Class name</span>
        <input className="input" required maxLength={80} value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Year 9 Maths, set 2" />
      </label>
      <label className="space-y-1 text-sm">
        <span className="block">Course</span>
        <select className="input" value={courseId} onChange={(e) => setCourseId(e.target.value)}>
          {courses.map((c) => (
            <option key={c.id} value={c.id}>
              {c.title}
            </option>
          ))}
        </select>
      </label>
      <button className="btn btn-primary" disabled={busy}>
        {busy ? 'Opening…' : 'Open class'}
      </button>
      <div className="w-full">
        <Message msg={msg} />
      </div>
    </form>
  );
}

export function MemberActions({ cohortId, userId, name, status }: { cohortId: string; userId: string; name: string; status: 'pending' | 'active' }) {
  const url = `/api/teach/cohorts/${cohortId}/members/${userId}`;
  return (
    <span className="flex items-center gap-2">
      {status === 'pending' && (
        <ActionButton label="Confirm" busyLabel="Confirming…" ariaLabel={`Confirm ${name}`} className="btn btn-primary text-sm" run={() => api(url, {})} />
      )}
      <ActionButton
        label={status === 'pending' ? 'Decline' : 'Remove'}
        busyLabel="Removing…"
        ariaLabel={`${status === 'pending' ? 'Decline' : 'Remove'} ${name}`}
        confirmText={status === 'active' ? `Remove ${name} from this class?` : undefined}
        run={() => api(url, undefined, 'DELETE')}
      />
    </span>
  );
}

export function CloseCohortButton({ cohortId }: { cohortId: string }) {
  return (
    <ActionButton
      label="Close class"
      busyLabel="Closing…"
      confirmText="Close this class? Every learner leaves it, and approvals it gave to under-16s end."
      run={() => api(`/api/teach/cohorts/${cohortId}`, undefined, 'DELETE')}
    />
  );
}

/** Joining needs the code and ticking that the learner has read what the teacher will see. */
export function JoinClassForm({ teacherCanSee, teacherCannotSee, footer }: { teacherCanSee: string[]; teacherCannotSee: string[]; footer?: ReactNode }) {
  const router = useRouter();
  const [code, setCode] = useState('');
  const [agreed, setAgreed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  return (
    <form
      className="space-y-3"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setMsg(null);
        try {
          const r = await api<{ name: string; status: 'pending' | 'active' }>('/api/cohorts/join', { code, agreed });
          setMsg({
            ok: true,
            text: r.status === 'active' ? `You’re in ${r.name}.` : `You asked to join ${r.name}. Your teacher needs to confirm you.`,
          });
          setCode('');
          setAgreed(false);
          router.refresh();
        } catch (err) {
          setMsg({ ok: false, text: errorText(err) });
        } finally {
          setBusy(false);
        }
      }}
    >
      <label className="block space-y-1 text-sm">
        <span>Class code from your teacher</span>
        <input className="input" required value={code} onChange={(e) => setCode(e.target.value)} placeholder="ABCD-EFGH" autoComplete="off" />
      </label>
      <div className="space-y-1 text-sm">
        <p>Your teacher will see:</p>
        <ul className="ml-5 list-disc">
          {teacherCanSee.map((t) => (
            <li key={t}>{t}</li>
          ))}
        </ul>
        <p>They won’t see {teacherCannotSee.join(', ')}.</p>
      </div>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} />
        <span>I understand what my teacher will see</span>
      </label>
      <button className="btn btn-primary" disabled={busy || !agreed}>
        {busy ? 'Joining…' : 'Join class'}
      </button>
      <Message msg={msg} />
      {footer}
    </form>
  );
}

export function LeaveClassButton({ cohortId, name, warn }: { cohortId: string; name: string; warn: boolean }) {
  return (
    <ActionButton
      label="Leave"
      busyLabel="Leaving…"
      ariaLabel={`Leave ${name}`}
      confirmText={
        warn
          ? `Leave ${name}? Your school approved your account through this class. Unless a parent or another class approves it, your account will pause, and it will be deleted after 30 days.`
          : `Leave ${name}?`
      }
      run={() => api(`/api/cohorts/${cohortId}`, undefined, 'DELETE')}
    />
  );
}
