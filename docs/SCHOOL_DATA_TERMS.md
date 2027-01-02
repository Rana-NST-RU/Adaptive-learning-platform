# Data-processing terms for schools (draft)

> **Draft for legal review. This is not legal advice and must not be offered to a school until a lawyer has reviewed it** for the jurisdictions involved (FERPA and COPPA in the US, UK GDPR and the Children's Code, EU GDPR). It describes what the software does today (Step 50), so the review starts from facts rather than intentions.

## 1. Roles

- **The school** decides why student data is processed (teaching its students), so it is the *controller* (GDPR) or the party with "direct control" acting under the school-official exception (FERPA).
- **The operator of this platform** processes student data only to provide the service to the school, so it is the *processor*.
- **Sub-processors:**
  - AI providers: Groq, or Anthropic when configured; Voyage AI for embeddings when enabled.
  - The email provider (Resend), for review reminders and parental approval emails.
  - The hosting and database provider, chosen at deployment.
  - The list is kept current, and schools are told before a new sub-processor is added.

## 2. What is processed, and why

| Data | Purpose | Sent to AI providers? |
|---|---|---|
| Name, email, password hash | Sign-in; teachers see the name | No |
| Birth month and year (no day) | Deciding whether consent is needed | No |
| Answers, timing, confidence, hints used | Adapting practice; the learner's and teacher's progress views | The current question and answers, yes |
| Mastery estimates, review schedule, goals, streaks | Adapting practice; progress views | Mastery and recent results by concept, to the planner (Director) and coach |
| Tutor chats | Tutoring | Yes |
| Assistants' memory notes ("likes worked examples") | Personalising tutoring | Yes, to the tutor and coach |
| Learning goal and interests | Building courses and examples | Yes |
| Uploaded course material | Building courses | Yes |

- AI providers never receive a learner's name, email or password.
- No advertising, no sale of data, and no profiling beyond the learning features above.

## 3. Children and consent

- Everyone gives a birth month and year at sign-up.
- **Under 16** (one rule everywhere: COPPA's 13 and the highest GDPR age, 16): the account can't be used until consent is recorded.
  - **Ages 13–15:** a parent or guardian approves through an emailed link. The same link lets them withdraw at any time, which pauses the account at once.
  - **Under 13:** only the school can consent, when the learner joins the school's class (Step 51). Under COPPA, a school may consent on parents' behalf for educational use only. An emailed parental approval is not accepted for under-13s, because their data goes to third-party AI providers.
- Every consent records the version of the privacy notice it was given against (`consents.notice_version`).
- An under-16's account that nobody approves within 30 days is deleted automatically.
- Teachers and admins must be 18 or over.

## 4. What teachers see

- **Within their own class and course only** (Steps 51–52): the learner's name, mastery by concept, right and wrong answers with the misconceptions behind them, placement results, activity and streaks.
- **Never:** tutor chats, the assistants' memory notes, email addresses, birth dates, or other courses.
- Learners see this list and agree to it when they join a class (the notice version is stored with the membership), and can leave a class at any time.
- **A learner under 16 joins only when the teacher confirms them** in the class. That confirmation is the school's consent, recorded with the teacher's name. A join code alone isn't enough, so a leaked code can't approve a stranger.

## 5. Retention and deletion

- **Tutor chats:** deleted 180 days after they are written.
- **Agent run logs:** the content sent to and returned by AI providers is deleted after 180 days; token counts and summaries are kept for cost accounting.
- **Memory notes:** notes the assistants or a teacher write about a learner are deleted a year after they are written; notes learners write themselves stay until they delete them.
- **Everything else:** kept while the account exists.
- **Deletion by the learner:** from "Your data", with their password. The deletion cascades to answers, progress, chats, notes, consents, reminders and queued jobs. Courses the learner built stay, without an owner, only for people already enrolled in them; nobody else can see them.
- **When the school's agreement ends:** the teacher (or the operator) closes the class. Every learner leaves it and the school's consent it gave is withdrawn. A learner under 16 with no other approval is paused, and retention deletes the account and all its data 30 days later. Learners 16 and over keep their own accounts. Returning data on request is a manual export for now.
- The daily retention job (`/api/cron/retention`) must be scheduled at deployment. Until it is, retention does not happen.

## 6. Learners' and parents' rights

- **Access and portability:** "Your data" downloads everything held about the learner as JSON.
- **Correction:** learners change their goal, interests and settings themselves. A name or email change needs the operator for now (no self-service yet). Teachers can't change learner data.
- **Erasure:** account deletion, as above. Parents can withdraw consent from their link, and can ask the school or operator to delete the account.
- **Objection to AI processing:** not separable today, because AI tutoring and grading are core features. The review should decide whether a non-AI mode is needed.

## 7. Security

- Passwords are hashed with bcrypt. Sessions are HTTP-only signed cookies, and roles are checked on the server on every request (Step 49).
- Parental approval tokens are stored only as SHA-256 hashes.
- Untrusted text (answers, uploads, web pages) is fenced before it reaches AI models.
- The code-execution sandbox has its own review (`docs/SECURITY.md`). Its residual risks must be closed before school use.
- Breach notification: the operator notifies the school without undue delay, and within 72 hours of becoming aware (GDPR Art. 33 timing). *(Process to be written.)*

## 8. Open questions for the legal review

1. Is a single age threshold of 16 right for every market served, or is per-country handling needed (GDPR Art. 8 ages of 13–16, and the UK's 13)?
2. Is an emailed link enough "reasonable effort" to verify a parent of a 13–15-year-old in the target markets?
3. School consent under COPPA: what must the school agreement say, and what notice must parents get from the school?
4. Data residency for AI providers (US-hosted) when serving EU and UK schools: transfer mechanisms and DPAs with each sub-processor.
5. Whether 180 days is the right retention for tutor chats, and whether teachers should ever see them (they can't today).
6. Whether any data is an "education record" under FERPA that the school must be able to amend through its own process.
