import type { schema } from '../db';

/** What the audit (item_reviews) keeps of a question. */
export const snapshot = (i: typeof schema.items.$inferSelect) => ({
  status: i.status,
  stem: i.stem,
  code: i.code,
  options: i.options,
  answer: i.answer,
  acceptable: i.acceptable,
  explanation: i.explanation,
  hints: i.hints,
  authoredLevel: i.authoredLevel,
});
