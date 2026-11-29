---
name: process-feedback
description: Triages, claims, parallelizes via subagents, verifies, and resolves in-game playtest feedback tickets stored in feedback/tickets/ and feedback/INDEX.md. Activate this skill whenever automatic feedback triage triggers or when the user asks to review, fix, or resolve in-game feedback notes.
---

# In-Game Playtest Feedback Triage & Subagent Resolution Skill

Playtest feedback submitted in-game (`Press N`) is persisted under `feedback/`:
- `feedback/INDEX.md` & `feedback/index.json` — live status board (`open`, `in_progress`, `resolved`).
- `feedback/tickets/<FB-YYYYMMDD-NNN>.json` — full ticket metadata (selected tags, player note, real-world & in-game timestamps, Hero/Map/Arena state, FPS, recent console/window errors, and version/commit).
- `feedback/screenshots/<FB-YYYYMMDD-NNN>.png` — clean pre-modal screenshot captured right before the feedback modal appeared.

---

## Mandatory Triage & Resolution Workflow

### 1. Register Coordinator & Inspect All Unresolved Feedback
1. Register your conversation ID with the single-flight dispatcher lock so incoming submissions route to you instead of spawning duplicate coordinators:
   ```powershell
   node scripts/feedback-cli.mjs register-coordinator <YOUR_CONVERSATION_ID>
   node scripts/feedback-cli.mjs list --status=open --json
   ```
2. For **every** `open` ticket:
   - Read `feedback/tickets/<ID>.json`.
   - Call `read_file` on `feedback/screenshots/<ID>.png` (if present) to visually inspect the exact pre-modal game frame alongside `context.recentErrors`, `context.overworldState`, and `context.arenaState`.

### 2. Deduplicate & Partition by Non-Overlapping Module Scopes
Prevent duplicate or conflicting edits by grouping open tickets into **disjoint file-ownership scopes** (matching `GEMINI.md` architectural boundaries):
- `scope:data-balance` -> `src/data/*.json` (unit HP/ATK/mana, dwelling costs/growth, encounter stacks/rewards).
- `scope:combat-sim` -> `src/sim/*`, `src/ai/*`, `src/artifacts/*`, `src/math/*` (zero `THREE`/DOM imports!).
- `scope:overworld-sim` -> `src/overworld/*` (pathfinding, passability, ZOC, Fog of War, RMG — zero `THREE`/DOM imports!).
- `scope:render-3d` -> `src/render/*` (camera, pixel-art billboards, shaders, performance, shroud rendering).
- `scope:ui-hud` -> `src/ui/*`, `src/style.css` (HUD controls, modals, tooltips, layout clarity).

**Conflict Prevention Rules**:
1. **Duplicate reports** of the same underlying issue MUST be assigned to the **same agent** and verified together.
2. **Multiple tickets sharing the same `scope:*`** MUST be bundled into **one subagent** (or executed sequentially), NEVER dispatched to two parallel subagents editing the same files.
3. **Claim before editing**: Atomically claim each ticket via CLI (`scripts/feedback-cli.mjs` enforces scope-lock conflict detection):
   ```powershell
   node scripts/feedback-cli.mjs claim <FB-ID> --agent=<agent_or_scope_name> --scope=<scope_id>
   ```

### 3. Dispatch Subagents in Parallel Across Independent Scopes
- When `2+` independent module scopes have open tickets (for example, one `scope:data-balance` `"Too hard"` note and one `scope:ui-hud` `"Controls feel off"` note), invoke `self` subagents **in parallel** (`invoke_subagent` or `run_workflow` `parallel(...)`).
- Give each subagent:
  1. Its exact allowed file list (strictly bounded to its `scope:*`),
  2. The ticket JSON + screenshot path(s), and
  3. Instructions to **NOT** mark tickets `resolved` itself — subagents implement the fix + unit tests and report back to the Coordinator for unified verification!

### 4. Strict Verification Gate Before Marking `resolved`
Never mark any ticket `resolved` until **all** verification checks succeed across the combined workspace:
1. `npx tsc --noEmit` (`0` TypeScript errors).
2. `npm test` (`npx vitest run` — `100%` passing, adding regression tests for `"something_broke"` bugs).
3. If `scope:render-3d` or `scope:ui-hud` was modified, verify in headless browser (`0` console/page errors).

Once verified, mark each fixed ticket `resolved` with a concise 1–2 sentence resolution summary (`resolve` automatically re-verifies `tsc` and `vitest` before flipping status and rebuilding `feedback/INDEX.md`):
```powershell
node scripts/feedback-cli.mjs resolve <FB-ID> --summary="Fixed <root cause> in <files>; verified via tsc + vitest."
```

### 5. Clean Release & Loop Check
Always conclude by releasing the dispatcher lock (which automatically checks if any new feedback arrived mid-run):
```powershell
node scripts/feedback-cli.mjs list --status=open
node scripts/feedback-cli.mjs finish-dispatch
```
