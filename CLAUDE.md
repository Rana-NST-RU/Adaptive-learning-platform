# Agent entry point

Read these in order before doing anything. Don't explore the repo to rediscover what they say.

1. `HANDOFF.md`: current state, the user's working rules, and the next step. Git-ignored and local; if it's missing, ask the user for it.
2. `CONVENTIONS.md`: coding rules, token-efficiency rules, the subagent protocol and gotchas. **Mandatory.**
3. `PROJECT_MAP.md`: where everything is. Use it instead of listing directories.
4. `TASKS.md`: the roadmap; do steps in order.

## Core rules

- **Optimise for useful work per token,** never at the cost of correctness, security or test coverage.
- **Search before reading.** Read only the relevant section of a file, and never reread an unchanged file.
- **Batch independent commands** into one call, and filter large output.
- **Make minimal, targeted changes** that reuse existing code. Add no new dependency without a real need.
- **Run the targeted tests first** and the full suite before finishing. Tests never call real LLM APIs.
- **Never run `git commit` or `git push`.** End each step with the user's git command format (see `HANDOFF.md`).
- **No Anthropic API spend without the user's OK.** Groq's free tier is fine.
- **At the end of a session,** update the state sections of `HANDOFF.md`, tick the step in `TASKS.md`, and add the Step entry to `Ranajeet.md`.

## Subagent report format (required)

```
TASK:
Files inspected:
Files modified:
Implementation:
Tests:
Issues:
```

Report only relevant findings, not the investigation history.
