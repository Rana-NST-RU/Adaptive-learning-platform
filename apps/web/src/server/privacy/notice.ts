// The privacy notice as data (Step 50): the /privacy page, the parent's
// approval page and (Step 51) the class-joining consent all show this text, and
// each consent records NOTICE_VERSION. Bump the version when the substance
// changes. It still needs a legal review before schools use the app
// (docs/SCHOOL_DATA_TERMS.md).

import { BACKUP_RETENTION_DAYS, CHAT_RETENTION_DAYS, CONSENT_AGE, MEMORY_RETENTION_DAYS, PENDING_ACCOUNT_DAYS, SCHOOL_ONLY_AGE } from './age';

export const NOTICE_VERSION = '2027-01-02.2';

export interface NoticeSection {
  title: string;
  points: string[];
}

export const NOTICE: NoticeSection[] = [
  {
    title: 'What we keep',
    points: [
      'Your account: name, email, a scrambled form of your password, your birth month and year (no day), and which version of the terms you agreed to.',
      'How you learn: your answers, how long they took, how sure you felt, the hints you used, what you have mastered and when to review it, your daily goal and streak.',
      'Your chats with the tutor, and short notes the app’s assistants write to remember how you learn (for example “likes worked examples”).',
      'Anything you upload to build a course.',
      'We study everyone’s answers together to find faulty questions and to tune how the app adapts. That looks at answers, never at names or emails.',
      'We also count, across everyone, how many people start, come back and stop along the way, and whether reminders help, from these same records. Nothing extra is tracked, and only the totals are shown, to the app’s administrators.',
      'Which browsers you’re signed in on and when each was last used (so you can sign them out), and whether you confirmed your email address.',
      'When something in the app breaks, a record of the error: what failed and on which page, with no name or email, so we can fix it.',
    ],
  },
  {
    title: 'Who else handles it',
    points: [
      'AI providers (Groq or Anthropic) receive the question you are on, your answers, your learning goal and interests, and your tutor messages, so they can tutor, grade and plan. They never receive your name, email or password.',
      'The app’s administrators can open the record of a single AI request (what the assistant was sent and replied) to fix a problem. Each time is logged.',
      'Our email provider sends review reminders you turn on, and approval emails to a parent.',
      'We don’t sell your data or show you ads.',
    ],
  },
  {
    title: 'How long we keep it',
    points: [
      `Tutor chats, and the records of what the AI assistants were sent and replied, are deleted after ${CHAT_RETENTION_DAYS} days.`,
      `Notes the assistants or your teacher write about you are deleted ${MEMORY_RETENTION_DAYS} days after they are written. Notes you write yourself stay until you delete them.`,
      `An account for someone under ${CONSENT_AGE} that nobody approves is deleted after ${PENDING_ACCOUNT_DAYS} days.`,
      'Error records are deleted 90 days after the problem is fixed, and timings of how fast the app answered after 30 days.',
      'Everything else is kept until you delete your account.',
      `We keep backup copies of the database for ${BACKUP_RETENTION_DAYS} days to recover from failures, so something deleted is gone from the backups ${BACKUP_RETENTION_DAYS} days later.`,
    ],
  },
  {
    title: 'Your choices',
    points: [
      'On the “Your data” page you can see and delete the assistants’ notes about you, download everything we hold about you, and delete your account and all of it.',
      'You can correct your name on “Your account”. For anything else that is wrong, or any other request about your data, contact us (below).',
      'Reminder emails are off unless you turn them on, and every email has a one-click unsubscribe.',
    ],
  },
  {
    title: `If you are under ${CONSENT_AGE}`,
    points: [
      `A parent or guardian approves your account by email if you are ${SCHOOL_ONLY_AGE}–${CONSENT_AGE - 1}.`,
      `If you are under ${SCHOOL_ONLY_AGE}, your school approves it when you join your class.`,
      'Until then you can’t practise, but you can still download or delete your account.',
      'A parent can withdraw their approval at any time from the link in their email.',
    ],
  },
];

/** What a teacher sees about a learner in their class (Steps 51–52), shown before joining one. */
export const TEACHER_CAN_SEE = [
  'your name',
  'which concepts you have mastered and which you are working on',
  'which questions you got right or wrong, and the mix-ups behind wrong answers',
  'your placement results, when you practised, and your streak',
];
export const TEACHER_CANNOT_SEE = ['your tutor chats', 'the assistants’ notes about you', 'your email address or birth date', 'other courses you take'];
