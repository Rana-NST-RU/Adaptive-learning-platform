// Build a course from a goal (+ optional PDFs/notes/URL). Returns immediately;
// the Librarian and Curriculum Architect run as a background job.
import { z } from 'zod';
import { requireUser, HttpError } from '@/server/auth';
import { handler } from '@/server/http';
import { agentsOn, aiAllowance } from '@/server/agents/runtime';
import { and, eq } from 'drizzle-orm';
import { db, schema } from '@/server/db';
import { check, LIMITS, record } from '@/server/ratelimit';
import { MAX_UPLOAD_BYTES, parseFile, parseUrl, ParseError } from '@/server/rag/parse';
import { requestCourse, type CourseSource } from '@/server/courses/request';

const Fields = z.object({
  goal: z.string().trim().min(5).max(500),
  url: z.union([z.literal(''), z.url()]).optional(),
});

/**
 * Phase J cost limits, checked before reading the upload: one build at a time,
 * not past today’s AI budget, and 3 builds a day (counted once the build starts).
 */
async function buildAllowed(userId: string) {
  const building = await db.query.courses.findFirst({ where: and(eq(schema.courses.ownerId, userId), eq(schema.courses.status, 'building')) });
  if (building) throw new HttpError(409, `“${building.title}” is still being built. You can start another once it’s ready.`);
  const allowance = await aiAllowance(userId);
  if (allowance.exhausted === 'global') throw new HttpError(429, 'The AI assistants have reached today’s limit for everyone. Try building tomorrow; practice works as usual.');
  if (allowance.exhausted === 'user') throw new HttpError(429, 'You’ve used today’s AI allowance. Course building opens again tomorrow; practice works as usual.');
  await check(LIMITS.buildDay, userId, 'You can build 3 courses a day. Try again tomorrow.');
}

export const POST = handler(async (req: Request) => {
  const user = await requireUser();
  if (!(await agentsOn())) throw new HttpError(503, 'Course building needs the AI agents, which are not configured on this server.');
  await buildAllowed(user.id);
  // Phase J review: refuse oversized bodies before reading them (3 files of 15 MB plus the form).
  const length = Number(req.headers.get('content-length'));
  if (!length) throw new HttpError(411, 'Upload size unknown');
  if (length > 3 * MAX_UPLOAD_BYTES + 1024 * 1024) throw new HttpError(413, 'Uploads are limited to 3 files of 15 MB');
  const form = await req.formData();
  const { goal, url } = Fields.parse({ goal: form.get('goal'), url: form.get('url') ?? undefined });
  const files = form.getAll('files').filter((f): f is File => f instanceof File && f.size > 0);
  if (files.length > 3) throw new HttpError(400, 'Up to 3 files per course');

  // Parse everything before creating the course, so bad uploads fail fast.
  const sources: CourseSource[] = [];
  try {
    for (const f of files) sources.push({ title: f.name.slice(0, 200), kind: 'upload', text: await parseFile(f.name, f.type, new Uint8Array(await f.arrayBuffer())) });
    if (url) {
      const page = await parseUrl(url);
      sources.push({ title: page.title, kind: 'web', sourceUrl: url, text: page.text });
    }
  } catch (e) {
    if (e instanceof ParseError) throw new HttpError(400, e.message);
    throw e;
  }

  await record(LIMITS.buildDay, user.id);
  return requestCourse(user.id, goal, sources);
});
