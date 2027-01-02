// Every column that points at a user, and what the data export does with it
// (Phase J privacy). A test walks the schema's foreign keys and fails when one
// is missing here, so a new table can't quietly escape "download everything".
// `export` names the section of exportData that holds the rows; `skip` says why
// they aren't the user's own data (usually: the user acted on someone else's
// record, and the row belongs to that record).

export type Coverage = { export: string } | { skip: string };

export const USER_COLUMNS: Record<string, Coverage> = {
  'auth_sessions.user_id': { export: 'signIns' },
  'email_tokens.user_id': { skip: 'one-time sign-in and reset links: secrets, deleted within a week' },
  'consents.user_id': { export: 'consents' },
  'consents.granted_by': { skip: 'a teacher approving a learner: that learner’s record' },
  'role_changes.user_id': { export: 'roleChanges' },
  'role_changes.changed_by': { skip: 'an admin changing someone else’s role: that person’s record' },
  'learner_profiles.user_id': { export: 'profile' },
  'courses.owner_id': { export: 'coursesBuilt' },
  'course_edits.user_id': { export: 'courseEdits' },
  'enrollments.user_id': { export: 'enrollments' },
  'cohorts.teacher_id': { export: 'classesTaught' },
  'cohort_members.user_id': { export: 'classes' },
  'teacher_goals.user_id': { export: 'teacherGoals' },
  'teacher_goals.created_by': { skip: 'a teacher’s goal for a learner: that learner’s record' },
  'teacher_actions.user_id': { export: 'teacherActions' },
  'teacher_actions.teacher_id': { skip: 'what a teacher did to a learner: that learner’s record' },
  'concept_states.user_id': { export: 'conceptStates' },
  'items.reviewed_by': { skip: 'the last reviewer of a question; each review the user made is in itemReviews' },
  'item_reviews.user_id': { export: 'itemReviews' },
  'sessions.user_id': { export: 'sessions' },
  'attempts.user_id': { export: 'attempts' },
  'tutor_messages.user_id': { export: 'tutorMessages' },
  'documents.owner_id': { export: 'uploads' },
  'reminder_log.user_id': { export: 'reminders' },
  'agent_runs.user_id': { export: 'agentRuns' },
  'feature_flags.updated_by': { skip: 'an admin switching a feature: app settings, not personal data' },
  'admin_actions.admin_id': { skip: 'an admin’s audit log: it describes other people’s records' },
  'eval_runs.accepted_by': { skip: 'an admin accepting an evaluation baseline: app settings' },
  'app_errors.resolved_by': { skip: 'an admin marking an error fixed: app settings' },
};
