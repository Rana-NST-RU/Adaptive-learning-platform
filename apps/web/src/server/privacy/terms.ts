// The terms of service as data (Phase J privacy), shown at /terms. Sign-up
// records TERMS_VERSION on the account. Bump it when the substance changes.
// Like the privacy notice, it needs a legal review before real users.

import { CONSENT_AGE } from './age';
import type { NoticeSection } from './notice';

export const TERMS_VERSION = '2027-01-02';

export const TERMS: NoticeSection[] = [
  {
    title: 'Your account',
    points: [
      'One account per person. Give your real birth month and year: they decide whether a parent or your school must approve your account.',
      `If you are under ${CONSENT_AGE}, you can use the app only once a parent or your school approves it.`,
      'Keep your password to yourself. If you think someone else has used your account, change your password and sign out everywhere from “Your account”.',
    ],
  },
  {
    title: 'Using the app fairly',
    points: [
      'Don’t try to get into other people’s accounts or classes, break the app or its limits, or copy its content in bulk with scripts.',
      'Don’t upload anything you don’t have the right to share, or anything illegal, hateful or sexual.',
      'Don’t try to make the AI assistants produce harmful content or reveal other people’s data.',
      'Teachers: use what you see about learners only to teach them, and follow your school’s rules.',
    ],
  },
  {
    title: 'What you upload',
    points: [
      'Material you upload stays yours. You let us store it and send it to our AI providers to build and teach your course.',
      'A course built from your material is yours alone. A teacher’s course is seen by the classes they open on it.',
      'If you delete your account, your uploads are deleted with it. A course you built stays only for people already learning it, without your name.',
    ],
  },
  {
    title: 'The AI assistants',
    points: [
      'The tutor, the grader and the other assistants are AI. They can be wrong, so check anything important, and tell your teacher or us if something looks off.',
      'The app helps you practise. It doesn’t award qualifications, and its mastery estimates are guides, not grades.',
    ],
  },
  {
    title: 'The service',
    points: [
      'We work to keep the app running and your data safe, but we can’t promise it will always be available or free of mistakes.',
      'We may remove an account that seriously breaks these terms. You can delete your account at any time from “Your data”.',
      'If we change these terms, the new version is shown here with its date. If you don’t agree with a change, you can download your data and delete your account.',
    ],
  },
];
