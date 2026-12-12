# Project instructions

## Prompt log

Whenever the user gives an actionable development, feature, bug-fix, or UI/UX implementation prompt (excluding casual questions, audits, or status checks), automatically append it to `MASTER_PROMPT.md` before finishing the task.

- Append the **entire, exact, verbatim prompt**. Never summarize, shorten, reword or truncate it.
- Add a brief note of what was implemented after it.
- Add it under `## Phase 2: Feature & UX Iterations (Claude Code)`, continuing the numbering: a `### N. Title — Month D, YYYY` heading, the prompt inside a four-backtick `text` fence, then `**Implemented:** ...`.
- This repository is public. The only permitted change to a prompt is replacing a secret, connection string or piece of personal or patient data with `[redacted]`; tell the user when you do.
