// Judge for eval:architect (docs/EVALS.md §6): reference-syllabus coverage,
// prerequisite edges and concept granularity, in one structured call.
// First-pass: not yet calibrated on educator labels.

import { z } from 'zod';
import { structured, type RunContext } from '../../../apps/web/src/server/agents/llm';
import type { Curriculum } from '../../../apps/web/src/server/agents/architect/rules';

export const ArchitectVerdict = z.object({
  coverage: z
    .array(
      z.object({
        topic: z.string(),
        coveredBy: z.string().nullable().describe('slug of the concept that teaches it, or null'),
      }),
    )
    .describe('One entry per reference topic, in the given order'),
  edges: z
    .array(
      z.object({
        concept: z.string().describe('slug of the concept that lists the prerequisite'),
        prerequisite: z.string().describe('slug of the prerequisite'),
        verdict: z.enum(['needed', 'helpful', 'unnecessary', 'backwards']),
      }),
    )
    .describe('One entry per listed edge'),
  granularity: z
    .array(
      z.object({
        slug: z.string(),
        verdict: z.enum(['ok', 'too_big', 'too_small']),
      }),
    )
    .describe('One entry per concept'),
});
export type ArchitectVerdict = z.infer<typeof ArchitectVerdict>;

export const ARCHITECT_JUDGE_SYSTEM = `You review a course outline written for an adaptive learning platform. Be strict, literal and consistent.

1. Coverage. For each reference topic, give the slug of the concept that teaches it (the concept's name, summary or objectives clearly include it), or null if no concept does. A topic folded into a broader concept counts as covered; a passing mention in another concept's objective does not.
2. Prerequisite edges. For each edge "concept needs prerequisite":
   - "needed": the concept cannot be understood without the prerequisite;
   - "helpful": a sensible order, but the concept could be learned first;
   - "unnecessary": unrelated, or only loosely related;
   - "backwards": the prerequisite actually depends on the concept.
3. Granularity. For each concept: "ok" if it is one idea a learner can practise with multiple-choice questions in about 15–30 minutes; "too_big" if it bundles several such ideas; "too_small" if it is a trivial fact that doesn't stand alone.`;

export function architectJudgePrompt(goal: string, reference: string[], c: Curriculum): string {
  const concepts = c.concepts
    .map((x) => `- ${x.slug}: ${x.name}. ${x.summary}\n  objectives: ${x.objectives.join('; ')}\n  prerequisites: ${x.prerequisites.join(', ') || 'none'}`)
    .join('\n');
  const edges = c.concepts.flatMap((x) => x.prerequisites.map((p) => `- ${x.slug} needs ${p}`));
  return [
    `Learner goal: ${goal}`,
    `Reference topics (${reference.length}):\n${reference.map((t) => `- ${t}`).join('\n')}`,
    `Course "${c.title}" (${c.concepts.length} concepts):\n${concepts}`,
    `Edges (${edges.length}):\n${edges.join('\n') || 'none'}`,
  ].join('\n\n');
}

export function judgeCurriculum(run: RunContext, goal: string, reference: string[], c: Curriculum): Promise<ArchitectVerdict> {
  return structured(run, {
    system: ARCHITECT_JUDGE_SYSTEM,
    prompt: architectJudgePrompt(goal, reference, c),
    schema: ArchitectVerdict,
    effort: 'medium',
    maxTokens: 4_000,
  });
}
