import fs from 'node:fs';
import path from 'node:path';
import { execSync, spawn } from 'node:child_process';

export const DEFAULT_FEEDBACK_DIR = path.resolve('feedback');

export function ensureFeedbackDirs(feedbackDir = DEFAULT_FEEDBACK_DIR) {
  const ticketsDir = path.join(feedbackDir, 'tickets');
  const screenshotsDir = path.join(feedbackDir, 'screenshots');
  fs.mkdirSync(ticketsDir, { recursive: true });
  fs.mkdirSync(screenshotsDir, { recursive: true });
  return {
    feedbackDir,
    ticketsDir,
    screenshotsDir,
    indexMdPath: path.join(feedbackDir, 'INDEX.md'),
    indexJsonPath: path.join(feedbackDir, 'index.json'),
    dispatcherPath: path.join(feedbackDir, '.dispatcher.json'),
  };
}

export function writeFileAtomic(targetPath, contentBufferOrString) {
  const dir = path.dirname(targetPath);
  fs.mkdirSync(dir, { recursive: true });
  const tmpPath = `${targetPath}.${process.pid}.${Date.now()}.${Math.random()
    .toString(36)
    .slice(2, 7)}.tmp`;
  fs.writeFileSync(tmpPath, contentBufferOrString);
  try {
    fs.renameSync(tmpPath, targetPath);
  } catch {
    // Windows occasional AV lock fallback
    fs.copyFileSync(tmpPath, targetPath);
    try {
      fs.unlinkSync(tmpPath);
    } catch {
      // ignore
    }
  }
}

export function writeJsonAtomic(targetPath, data) {
  writeFileAtomic(targetPath, JSON.stringify(data, null, 2) + '\n');
}

export function readAllTickets(feedbackDir = DEFAULT_FEEDBACK_DIR) {
  const { ticketsDir } = ensureFeedbackDirs(feedbackDir);
  const files = fs
    .readdirSync(ticketsDir)
    .filter((f) => f.endsWith('.json') && !f.endsWith('.tmp'));

  const tickets = [];
  for (const f of files) {
    try {
      const raw = fs.readFileSync(path.join(ticketsDir, f), 'utf8');
      tickets.push(JSON.parse(raw));
    } catch {
      // Skip malformed partial file
    }
  }

  // Sort newest first
  tickets.sort((a, b) => {
    const cmp = String(b.createdAtIso).localeCompare(String(a.createdAtIso));
    return cmp !== 0 ? cmp : String(b.id).localeCompare(String(a.id));
  });
  return tickets;
}

export function getTicketById(ticketId, feedbackDir = DEFAULT_FEEDBACK_DIR) {
  const { ticketsDir } = ensureFeedbackDirs(feedbackDir);
  const filePath = path.join(ticketsDir, `${ticketId}.json`);
  if (!fs.existsSync(filePath)) return null;
  return JSON.parse(fs.readFileSync(filePath, 'utf8'));
}

function generateNextTicketId(feedbackDir, now = new Date()) {
  const { ticketsDir } = ensureFeedbackDirs(feedbackDir);
  const yyyy = now.getFullYear();
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const dd = String(now.getDate()).padStart(2, '0');
  const prefix = `FB-${yyyy}${mm}${dd}-`;

  let maxSeq = 0;
  for (const name of fs.readdirSync(ticketsDir)) {
    if (name.startsWith(prefix) && name.endsWith('.json')) {
      const seqStr = name.slice(prefix.length, -5);
      const seq = Number.parseInt(seqStr, 10);
      if (Number.isFinite(seq) && seq > maxSeq) {
        maxSeq = seq;
      }
    }
  }
  return `${prefix}${String(maxSeq + 1).padStart(3, '0')}`;
}

export function inferTargetScope(categories = [], note = '', gameMode = 'OVERWORLD') {
  const text = `${categories.join(' ')} ${note}`.toLowerCase();
  if (
    categories.includes('too_hard') ||
    categories.includes('too_easy') ||
    /\b(hp|damage|mana|cost|gold|stack|balance|growth)\b/.test(text)
  ) {
    return 'scope:data-balance';
  }
  if (
    categories.includes('performance_issue') ||
    /\b(fps|lag|stutter|camera|zoom|shroud|shader|sprite|render|webgl)\b/.test(text)
  ) {
    return 'scope:render-3d';
  }
  if (
    categories.includes('controls_feel_off') ||
    categories.includes('unclear_what_to_do') ||
    /\b(button|modal|hud|tooltip|minimap|font|overlap|click|drag|key)\b/.test(text)
  ) {
    return 'scope:ui-hud';
  }
  if (gameMode === 'ARENA' || /\b(arena|hex|kite|taunt|relic|burn|thorns)\b/.test(text)) {
    return 'scope:combat-sim';
  }
  if (/\b(path|zoc|fog|rmg|voronoi|mine|chest|broken alliance)\b/.test(text)) {
    return 'scope:overworld-sim';
  }
  return 'scope:general';
}

export function readDispatcherState(feedbackDir = DEFAULT_FEEDBACK_DIR) {
  const { dispatcherPath } = ensureFeedbackDirs(feedbackDir);
  const fallback = {
    active: false,
    coordinatorConversationId: null,
    startedAtIso: null,
    lastTriggeredAtIso: null,
    pendingRerun: false,
  };
  if (!fs.existsSync(dispatcherPath)) return fallback;
  try {
    const parsed = JSON.parse(fs.readFileSync(dispatcherPath, 'utf8'));
    // Auto-expire stale coordinator locks > 25 minutes old
    if (parsed.active && parsed.startedAtIso) {
      const ageMs = Date.now() - Date.parse(parsed.startedAtIso);
      if (ageMs > 25 * 60 * 1000) {
        parsed.active = false;
        parsed.coordinatorConversationId = null;
      }
    }
    return { ...fallback, ...parsed };
  } catch {
    return fallback;
  }
}

export function writeDispatcherState(patch, feedbackDir = DEFAULT_FEEDBACK_DIR) {
  const { dispatcherPath } = ensureFeedbackDirs(feedbackDir);
  const next = { ...readDispatcherState(feedbackDir), ...patch };
  writeJsonAtomic(dispatcherPath, next);
  return next;
}

export function rebuildFeedbackIndex(feedbackDir = DEFAULT_FEEDBACK_DIR) {
  const { indexMdPath, indexJsonPath } = ensureFeedbackDirs(feedbackDir);
  const tickets = readAllTickets(feedbackDir);
  const counts = {
    open: tickets.filter((t) => t.status === 'open').length,
    inProgress: tickets.filter((t) => t.status === 'in_progress').length,
    resolved: tickets.filter((t) => t.status === 'resolved').length,
  };

  const summaries = tickets.map((t) => {
    const mode = t.context?.inGameTimestamp?.gameMode ?? 'OVERWORLD';
    const mapOrEncounter =
      mode === 'ARENA'
        ? t.context?.arenaState?.encounterName || 'Arena Sandbox'
        : t.context?.overworldState?.mapName || 'Overworld';
    return {
      id: t.id,
      status: t.status,
      categories: t.categories ?? [],
      note: t.note ?? '',
      createdAtIso: t.createdAtIso,
      updatedAtIso: t.updatedAtIso,
      gameMode: mode,
      mapOrEncounter,
      screenshotRelPath: t.screenshotRelPath ?? null,
      targetScope:
        t.claim?.targetScope ??
        inferTargetScope(t.categories, t.note, mode),
      resolutionSummary: t.resolutionSummary ?? null,
    };
  });

  writeJsonAtomic(indexJsonPath, {
    updatedAtIso: new Date().toISOString(),
    counts,
    tickets: summaries,
  });

  const rowsMd =
    summaries.length === 0
      ? '| _None yet_ | — | — | — | Press `N` in-game to capture playtest feedback | — |\n'
      : summaries
          .map((s) => {
            const stBadge =
              s.status === 'resolved'
                ? '✅ `resolved`'
                : s.status === 'in_progress'
                ? '⚙️ `in_progress`'
                : '🟡 `open`';
            const cats = s.categories.join(', ') || 'note';
            const noteClean = (s.note || '_(no written note)_')
              .replace(/\|/g, '\\|')
              .replace(/\r?\n/g, ' ');
            const resClean = (s.resolutionSummary || '—')
              .replace(/\|/g, '\\|')
              .replace(/\r?\n/g, ' ');
            const shot = s.screenshotRelPath
              ? `[PNG](${s.screenshotRelPath.replace(/^feedback\//, '')})`
              : '—';
            return `| **${s.id}** | ${stBadge} | \`${cats}\` | ${s.gameMode} (${s.mapOrEncounter}) | ${noteClean} (${shot}) | ${resClean} |`;
          })
          .join('\n') + '\n';

  const md = `# In-Game Playtest Feedback Tracker (\`feedback/\`)

> **Summary**: **${counts.open}** Open • **${counts.inProgress}** In-Progress • **${counts.resolved}** Resolved  
> **Agent Workflow**: See [\`.agents/skills/process-feedback/SKILL.md\`](../.agents/skills/process-feedback/SKILL.md) or run \`node scripts/feedback-cli.mjs list --status=open\`.

| ID | Status | Tags | Mode & Location | Player Note & Screenshot | Resolution Summary |
| :--- | :--- | :--- | :--- | :--- | :--- |
${rowsMd}`;

  writeFileAtomic(indexMdPath, md);
  return { counts, tickets: summaries };
}

export function createFeedbackTicket(payload, feedbackDir = DEFAULT_FEEDBACK_DIR) {
  const { ticketsDir, screenshotsDir } = ensureFeedbackDirs(feedbackDir);
  const categories = Array.isArray(payload.categories) ? payload.categories : [];
  const note = typeof payload.note === 'string' ? payload.note.trim() : '';

  if (categories.length === 0 && note.length === 0) {
    throw new Error('Feedback requires at least one category or a written note.');
  }

  const now = new Date();
  const id = generateNextTicketId(feedbackDir, now);
  let screenshotRelPath = null;

  if (
    typeof payload.screenshotDataUrl === 'string' &&
    payload.screenshotDataUrl.startsWith('data:image/png;base64,')
  ) {
    const b64 = payload.screenshotDataUrl.slice('data:image/png;base64,'.length);
    const pngBuf = Buffer.from(b64, 'base64');
    if (pngBuf.length > 0) {
      const shotFile = path.join(screenshotsDir, `${id}.png`);
      writeFileAtomic(shotFile, pngBuf);
      screenshotRelPath = `feedback/screenshots/${id}.png`;
    }
  }

  const nowIso = now.toISOString();
  const ticket = {
    id,
    status: 'open',
    categories,
    note,
    createdAtIso: nowIso,
    updatedAtIso: nowIso,
    autoTriggerRequested: Boolean(payload.autoTrigger ?? true),
    screenshotRelPath,
    context: payload.context ?? {},
    claim: null,
    verification: null,
    resolutionSummary: null,
    resolvedAtIso: null,
  };

  writeJsonAtomic(path.join(ticketsDir, `${id}.json`), ticket);
  rebuildFeedbackIndex(feedbackDir);
  return ticket;
}

export function claimTicket(
  ticketId,
  { agentId = 'coordinator', targetScope = null } = {},
  feedbackDir = DEFAULT_FEEDBACK_DIR
) {
  const { ticketsDir } = ensureFeedbackDirs(feedbackDir);
  const ticketPath = path.join(ticketsDir, `${ticketId}.json`);
  if (!fs.existsSync(ticketPath)) {
    return { ok: false, reason: `Ticket ${ticketId} does not exist.` };
  }

  const ticket = JSON.parse(fs.readFileSync(ticketPath, 'utf8'));
  if (ticket.status === 'resolved') {
    return { ok: false, reason: `Ticket ${ticketId} is already resolved.` };
  }
  if (ticket.status === 'in_progress' && ticket.claim?.agentId !== agentId) {
    return {
      ok: false,
      reason: `Ticket ${ticketId} is already claimed by ${ticket.claim?.agentId}.`,
    };
  }

  const resolvedScope =
    targetScope ||
    inferTargetScope(
      ticket.categories,
      ticket.note,
      ticket.context?.inGameTimestamp?.gameMode
    );

  // Conflict guard: prevent two distinct agents from claiming the same file scope concurrently
  const all = readAllTickets(feedbackDir);
  const scopeConflict = all.find(
    (other) =>
      other.id !== ticketId &&
      other.status === 'in_progress' &&
      other.claim?.targetScope === resolvedScope &&
      other.claim?.agentId !== agentId
  );
  if (scopeConflict) {
    return {
      ok: false,
      conflictWithTicketId: scopeConflict.id,
      reason: `Scope ${resolvedScope} is currently locked by ${scopeConflict.claim.agentId} on ${scopeConflict.id}. Group into the same agent or run sequentially.`,
    };
  }

  ticket.status = 'in_progress';
  ticket.updatedAtIso = new Date().toISOString();
  ticket.claim = {
    agentId,
    claimedAtIso: ticket.updatedAtIso,
    targetScope: resolvedScope,
  };

  writeJsonAtomic(ticketPath, ticket);
  rebuildFeedbackIndex(feedbackDir);
  return { ok: true, ticket };
}

export function resolveTicket(
  ticketId,
  {
    summary,
    runVerification = true,
    browserVerified = false,
    cwd = process.cwd(),
  } = {},
  feedbackDir = DEFAULT_FEEDBACK_DIR
) {
  if (!summary || typeof summary !== 'string' || summary.trim().length < 5) {
    return {
      ok: false,
      reason: 'Resolution requires a concise non-empty --summary.',
    };
  }

  const { ticketsDir } = ensureFeedbackDirs(feedbackDir);
  const ticketPath = path.join(ticketsDir, `${ticketId}.json`);
  if (!fs.existsSync(ticketPath)) {
    return { ok: false, reason: `Ticket ${ticketId} does not exist.` };
  }

  let tscPassed = true;
  let testsPassed = true;
  if (runVerification) {
    try {
      execSync('npx tsc --noEmit', { cwd, stdio: 'pipe' });
    } catch (err) {
      return {
        ok: false,
        reason: `Verification failed: npx tsc --noEmit returned errors. Fix TypeScript errors before marking ${ticketId} resolved.\n${String(
          err.stdout || err.message
        ).slice(0, 500)}`,
      };
    }

    try {
      execSync('npx vitest run', { cwd, stdio: 'pipe' });
    } catch (err) {
      return {
        ok: false,
        reason: `Verification failed: npx vitest run failed. Fix failing unit tests before marking ${ticketId} resolved.\n${String(
          err.stdout || err.message
        ).slice(0, 500)}`,
      };
    }
  }

  const ticket = JSON.parse(fs.readFileSync(ticketPath, 'utf8'));
  const nowIso = new Date().toISOString();
  ticket.status = 'resolved';
  ticket.updatedAtIso = nowIso;
  ticket.resolvedAtIso = nowIso;
  ticket.resolutionSummary = summary.trim();
  ticket.verification = {
    tscPassed,
    testsPassed,
    browserVerified: Boolean(browserVerified),
    verifiedAtIso: nowIso,
  };

  writeJsonAtomic(ticketPath, ticket);
  rebuildFeedbackIndex(feedbackDir);
  return { ok: true, ticket };
}

export function reopenTicket(
  ticketId,
  reason = '',
  feedbackDir = DEFAULT_FEEDBACK_DIR
) {
  const { ticketsDir } = ensureFeedbackDirs(feedbackDir);
  const ticketPath = path.join(ticketsDir, `${ticketId}.json`);
  if (!fs.existsSync(ticketPath)) {
    return { ok: false, reason: `Ticket ${ticketId} does not exist.` };
  }
  const ticket = JSON.parse(fs.readFileSync(ticketPath, 'utf8'));
  ticket.status = 'open';
  ticket.updatedAtIso = new Date().toISOString();
  ticket.claim = null;
  if (reason) {
    ticket.resolutionSummary = `[Reopened] ${reason}`;
  }
  writeJsonAtomic(ticketPath, ticket);
  rebuildFeedbackIndex(feedbackDir);
  return { ok: true, ticket };
}

function resolveAgentApiBinary() {
  if (process.env.AGENTAPI_BIN && fs.existsSync(process.env.AGENTAPI_BIN)) {
    return process.env.AGENTAPI_BIN;
  }
  const winDefault = 'C:/Users/jezza/.gemini/antigravity/bin/agentapi.bat';
  if (fs.existsSync(winDefault)) {
    return winDefault;
  }
  return 'agentapi';
}

export function triggerAgentTriageNow(
  feedbackDir = DEFAULT_FEEDBACK_DIR,
  projectRoot = process.cwd()
) {
  if (process.env.HOMM2_DISABLE_AGENTAPI_TRIGGER === '1') {
    return { triggered: false, reason: 'Disabled via HOMM2_DISABLE_AGENTAPI_TRIGGER=1' };
  }

  const openTickets = readAllTickets(feedbackDir).filter(
    (t) => t.status === 'open'
  );
  if (openTickets.length === 0) {
    return { triggered: false, reason: 'No open feedback tickets to process.' };
  }

  const disp = readDispatcherState(feedbackDir);
  const agentApiBin = resolveAgentApiBinary();
  const nowIso = new Date().toISOString();

  // If an active Coordinator conversation is already running, message it directly or flag pendingRerun!
  if (disp.active) {
    writeDispatcherState({ pendingRerun: true, lastTriggeredAtIso: nowIso }, feedbackDir);
    if (disp.coordinatorConversationId) {
      const msg = `New playtest feedback arrived (${openTickets
        .map((t) => t.id)
        .join(', ')}). Run \`node scripts/feedback-cli.mjs list --status=open\` and include them before finishing.`;
      try {
        const child = spawn(
          'cmd.exe',
          ['/c', agentApiBin, 'send-message', disp.coordinatorConversationId, msg],
          { cwd: projectRoot, detached: true, stdio: 'ignore', windowsHide: true }
        );
        child.unref();
      } catch {
        // Fallback to pendingRerun flag already written
      }
    }
    return { triggered: true, mode: 'notified_active_coordinator' };
  }

  // Otherwise start a fresh Triage Coordinator conversation via agentapi!
  const skillPath = path
    .join(projectRoot, '.agents/skills/process-feedback/SKILL.md')
    .replace(/\\/g, '/');
  const workspaceForward = projectRoot.replace(/\\/g, '/');
  const idsList = openTickets.map((t) => t.id).join(', ');
  const prompt = [
    `Workspace: ${workspaceForward}`,
    `There are ${openTickets.length} unresolved in-game playtest feedback ticket(s): ${idsList}.`,
    `Read the skill instructions at "${skillPath}" first, then inspect each open ticket JSON in "${workspaceForward}/feedback/tickets/" and view its screenshot PNG via read_file.`,
    `Claim open tickets atomically with \`node scripts/feedback-cli.mjs claim <id> --agent=<id>\`, dispatch independent module scopes in parallel subagents while serializing overlapping scopes to prevent conflicts, verify with \`npx tsc --noEmit\` and \`npm test\`, and mark verified fixes resolved via \`node scripts/feedback-cli.mjs resolve <id> --summary="..."\`. Finally run \`node scripts/feedback-cli.mjs finish-dispatch\`.`,
  ].join(' ');

  writeDispatcherState(
    {
      active: true,
      startedAtIso: nowIso,
      lastTriggeredAtIso: nowIso,
      pendingRerun: false,
    },
    feedbackDir
  );

  try {
    const isWinBat = process.platform === 'win32' && agentApiBin.endsWith('.bat');
    const cmd = isWinBat ? 'cmd.exe' : agentApiBin;
    const args = isWinBat
      ? [
          '/c',
          agentApiBin,
          'new-conversation',
          `--title=Feedback Triage (${openTickets.length} open)`,
          '--',
          prompt,
        ]
      : [
          'new-conversation',
          `--title=Feedback Triage (${openTickets.length} open)`,
          '--',
          prompt,
        ];

    const child = spawn(cmd, args, {
      cwd: projectRoot,
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
    });
    child.unref();
    return { triggered: true, mode: 'new_conversation', count: openTickets.length };
  } catch (err) {
    writeDispatcherState({ active: false }, feedbackDir);
    return { triggered: false, reason: String(err) };
  }
}
