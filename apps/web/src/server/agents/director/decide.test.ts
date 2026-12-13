import { describe, expect, it } from 'vitest';
import { planContext, renderDirectorPrompt, type DirectorSnapshot } from './decide';

const concept = (slug: string, name: string, status: DirectorSnapshot['concepts'][number]['status']) => ({
  slug,
  id: `c-${slug}`,
  name,
  status,
  mastery: 0.3,
  attempts: 4,
  correct: 2,
  streak: 0,
  due: false,
  pool: 6,
  mistakes: [],
  misconceptionIds: [],
});
const snapshot = (over: Partial<DirectorSnapshot> = {}): DirectorSnapshot => ({
  trigger: 'session_started',
  event: 'session started',
  course: 'DSA',
  goal: null,
  session: 'just started (0 min)',
  dailyGoalMinutes: 20,
  affect: { state: 'flow', confidence: 0.6, evidence: [] },
  calibration: 'well calibrated',
  engine: { kind: 'practice', conceptSlug: 'arrays', targetSuccess: 0.75, baseTarget: 0.75, reasons: [] },
  currentPlan: null,
  concepts: [concept('arrays', 'Arrays', 'mastered'), concept('bfs', 'Breadth-first search', 'learning'), concept('sorting', 'Sorting', 'available')],
  memory: [{ source: 'teacher', note: 'Back after illness; go gently.' }],
  ...over,
});

describe('the Director with a teacher’s focus (Step 55)', () => {
  it('turns the snapshot’s focus into a plan constraint', () => {
    const ctx = planContext(snapshot({ teacher: { focus: ['bfs'], allowed: ['arrays'], deadline: '2026-12-20' } }));
    expect(ctx.teacherFocus).toEqual({ names: ['"Breadth-first search"'], allowed: new Set(['bfs', 'arrays']), open: true });
    expect(planContext(snapshot()).teacherFocus).toBeNull();
  });

  it('tells the model about the focus and fences the teacher’s note', () => {
    const prompt = renderDirectorPrompt(snapshot({ teacher: { focus: ['bfs'], allowed: ['arrays'], deadline: '2026-12-20' } }));
    expect(prompt).toContain("Teacher's focus (set by the learner's teacher; plans must keep to it): bfs, by 2026-12-20.");
    expect(prompt).toMatch(/- \[teacher\] <teacher-note-[0-9a-f]+>\nBack after illness; go gently\.\n<\/teacher-note-[0-9a-f]+>/);
    expect(renderDirectorPrompt(snapshot())).not.toContain("Teacher's focus");
  });
});
