// Creates a throwaway database (migrated + seeded, see test/throwaway-db.ts),
// hands its URL to the test workers, and drops it when the run ends.

import type { TestProject } from 'vitest/node';
import { createThrowawayDb } from '../throwaway-db';

declare module 'vitest' {
  export interface ProvidedContext {
    databaseUrl: string;
    seedCourseId: string;
    probCourseId: string;
  }
}

export default async function setup(project: TestProject) {
  const tdb = await createThrowawayDb('alp_it');
  project.provide('databaseUrl', tdb.url);
  project.provide('seedCourseId', tdb.seedCourseId);
  project.provide('probCourseId', tdb.probCourseId);
  return () => tdb.drop();
}
