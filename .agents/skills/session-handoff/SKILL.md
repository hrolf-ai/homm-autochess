---
name: session-handoff
description: >-
  Synchronizes project state, documentation, and code between the user's desktop PC and laptop via GitHub.
  Use this skill when the user asks to wrap up a session, save handoff notes, push progress to GitHub,
  or pull/resume work on another machine.
---

# Session Handoff & Multi-PC Sync Workflow

## A. Resuming Work on a Machine ("Pull / Catch Up")
1. Run `git status` and `git pull --rebase origin main` to fetch the latest commits from the other machine.
2. If `package.json` or `package-lock.json` changed, run `npm install`.
3. Read [HANDOFF.md](../../../docs/HANDOFF.md) to load the latest context, recent architectural changes, and prioritized next steps.
4. Summarize what changed since the last session and confirm readiness.

## B. Wrapping Up a Session ("Handoff & Push")
1. Run validation checks to ensure the repo stays green for the other machine:
   - `npx tsc --noEmit`
   - `npm test`
2. Update [HANDOFF.md](../../../docs/HANDOFF.md):
   - Update the `Last Updated` date.
   - Record newly completed features, modified modules, and any important design decisions under **Completed Milestones**.
   - Update **Potential Next Steps / Backlog** with what remains or what the user wants to tackle next.
3. Stage, commit, and push cleanly to `origin/main`:
   - Check `git status` to verify no temporary/large cache files are staged.
   - `git add -A`
   - `git commit -m "<concise summary of session changes>"`
   - `git push origin main`
4. Report the commit hash and confirm the workspace is ready to `git pull` on the other machine.
