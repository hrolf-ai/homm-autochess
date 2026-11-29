#!/usr/bin/env node
import path from 'node:path';
import {
  DEFAULT_FEEDBACK_DIR,
  claimTicket,
  getTicketById,
  readAllTickets,
  readDispatcherState,
  rebuildFeedbackIndex,
  reopenTicket,
  resolveTicket,
  triggerAgentTriageNow,
  writeDispatcherState,
} from './feedback-store.mjs';

function parseFlags(argv) {
  const positional = [];
  const flags = {};
  for (const arg of argv) {
    if (arg.startsWith('--')) {
      const eq = arg.indexOf('=');
      if (eq >= 0) {
        flags[arg.slice(2, eq)] = arg.slice(eq + 1);
      } else {
        flags[arg.slice(2)] = 'true';
      }
    } else {
      positional.push(arg);
    }
  }
  return { positional, flags };
}

const { positional, flags } = parseFlags(process.argv.slice(2));
const cmd = positional[0] || 'list';
const feedbackDir = flags.dir ? path.resolve(flags.dir) : DEFAULT_FEEDBACK_DIR;

if (cmd === 'list') {
  const statusFilter = flags.status || null;
  const tickets = readAllTickets(feedbackDir).filter((t) =>
    statusFilter ? t.status === statusFilter : true
  );
  if (flags.json === 'true') {
    console.log(JSON.stringify(tickets, null, 2));
  } else if (tickets.length === 0) {
    console.log(
      statusFilter
        ? `No feedback tickets with status="${statusFilter}".`
        : 'No feedback tickets recorded yet.'
    );
  } else {
    for (const t of tickets) {
      const cats = (t.categories || []).join(',') || 'note';
      const scope = t.claim?.targetScope || '-';
      console.log(
        `${t.id}  [${t.status.padEnd(11)}]  (${cats})  scope=${scope}  note="${(
          t.note || ''
        ).slice(0, 70)}"`
      );
      if (t.screenshotRelPath) {
        console.log(`   screenshot: ${t.screenshotRelPath}`);
      }
      if (t.resolutionSummary) {
        console.log(`   resolution: ${t.resolutionSummary}`);
      }
    }
  }
} else if (cmd === 'show' || cmd === 'get') {
  const id = positional[1];
  const ticket = getTicketById(id, feedbackDir);
  if (!ticket) {
    console.error(`Ticket not found: ${id}`);
    process.exit(1);
  }
  console.log(JSON.stringify(ticket, null, 2));
} else if (cmd === 'claim') {
  const id = positional[1];
  const res = claimTicket(
    id,
    {
      agentId: flags.agent || 'coordinator',
      targetScope: flags.scope || null,
    },
    feedbackDir
  );
  if (!res.ok) {
    console.error(`Claim rejected: ${res.reason}`);
    process.exit(2);
  }
  console.log(
    `Claimed ${res.ticket.id} -> status=in_progress (agent=${res.ticket.claim.agentId}, scope=${res.ticket.claim.targetScope})`
  );
} else if (cmd === 'resolve') {
  const id = positional[1];
  const res = resolveTicket(
    id,
    {
      summary: flags.summary || positional.slice(2).join(' '),
      runVerification: flags['skip-verify'] !== 'true',
      browserVerified: flags['browser-verified'] === 'true',
    },
    feedbackDir
  );
  if (!res.ok) {
    console.error(`Resolve blocked: ${res.reason}`);
    process.exit(2);
  }
  console.log(`Resolved ${res.ticket.id}: ${res.ticket.resolutionSummary}`);
} else if (cmd === 'reopen') {
  const id = positional[1];
  const res = reopenTicket(id, flags.reason || '', feedbackDir);
  if (!res.ok) {
    console.error(res.reason);
    process.exit(1);
  }
  console.log(`Reopened ${res.ticket.id}`);
} else if (cmd === 'register-coordinator') {
  const convId = positional[1] || flags.id || null;
  const st = writeDispatcherState(
    {
      active: true,
      coordinatorConversationId: convId,
      startedAtIso: new Date().toISOString(),
    },
    feedbackDir
  );
  console.log('Registered active coordinator:', JSON.stringify(st));
} else if (cmd === 'finish-dispatch') {
  const cur = readDispatcherState(feedbackDir);
  const openCount = readAllTickets(feedbackDir).filter(
    (t) => t.status === 'open'
  ).length;
  writeDispatcherState(
    {
      active: false,
      coordinatorConversationId: null,
      pendingRerun: false,
    },
    feedbackDir
  );
  if (cur.pendingRerun && openCount > 0) {
    const trig = triggerAgentTriageNow(feedbackDir);
    console.log('Re-triggered triage for newly arrived open tickets:', trig);
  } else {
    console.log(`Dispatch finished cleanly (${openCount} open remaining).`);
  }
} else if (cmd === 'rebuild-index') {
  const out = rebuildFeedbackIndex(feedbackDir);
  console.log('Rebuilt feedback/INDEX.md:', out.counts);
} else if (cmd === 'trigger') {
  const out = triggerAgentTriageNow(feedbackDir);
  console.log('Trigger result:', out);
} else {
  console.log(`Usage:
  node scripts/feedback-cli.mjs list [--status=open|in_progress|resolved] [--json]
  node scripts/feedback-cli.mjs show <FB-ID>
  node scripts/feedback-cli.mjs claim <FB-ID> [--agent=<id>] [--scope=<scope>]
  node scripts/feedback-cli.mjs resolve <FB-ID> --summary="Fixed X and verified with npm test"
  node scripts/feedback-cli.mjs reopen <FB-ID> [--reason="..."]
  node scripts/feedback-cli.mjs register-coordinator <conversation-id>
  node scripts/feedback-cli.mjs finish-dispatch
  node scripts/feedback-cli.mjs trigger`);
}
