'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';

/** Picks the concept to write a question for (Step 53). */
export function ConceptPicker({ concepts }: { concepts: Array<{ id: string; label: string }> }) {
  const router = useRouter();
  const [id, setId] = useState(concepts[0]?.id ?? '');
  return (
    <div className="flex flex-wrap items-end gap-2">
      <label className="space-y-1 text-sm">
        <span className="block">Concept</span>
        <select className="input" value={id} onChange={(e) => setId(e.target.value)}>
          {concepts.map((c) => (
            <option key={c.id} value={c.id}>
              {c.label}
            </option>
          ))}
        </select>
      </label>
      <button className="btn btn-primary" onClick={() => router.push(`/teach/review/new?concept=${id}`)}>
        Write a question
      </button>
    </div>
  );
}
