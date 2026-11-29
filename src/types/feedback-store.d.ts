declare module 'node:fs' {
  const fs: {
    mkdtempSync(prefix: string): string;
    existsSync(path: string): boolean;
    readFileSync(path: string, encoding: 'utf8'): string;
    rmSync(path: string, options?: { recursive?: boolean; force?: boolean }): void;
  };
  export default fs;
}

declare module 'node:os' {
  const os: {
    tmpdir(): string;
  };
  export default os;
}

declare module 'node:path' {
  const path: {
    join(...paths: string[]): string;
    resolve(...paths: string[]): string;
  };
  export default path;
}

declare module '*/scripts/feedback-store.mjs' {
  export const DEFAULT_FEEDBACK_DIR: string;
  export function createFeedbackTicket(
    payload: unknown,
    feedbackDir?: string
  ): {
    id: string;
    status: 'open' | 'in_progress' | 'resolved';
    categories: string[];
    note: string;
    screenshotRelPath: string | null;
    autoTriggerRequested: boolean;
  };
  export function claimTicket(
    ticketId: string,
    opts?: { agentId?: string; targetScope?: string | null },
    feedbackDir?: string
  ): {
    ok: boolean;
    reason?: string;
    conflictWithTicketId?: string;
    ticket?: {
      id: string;
      status: string;
      claim: { agentId: string; targetScope: string };
    };
  };
  export function resolveTicket(
    ticketId: string,
    opts?: {
      summary: string;
      runVerification?: boolean;
      browserVerified?: boolean;
      cwd?: string;
    },
    feedbackDir?: string
  ): {
    ok: boolean;
    reason?: string;
    ticket?: {
      id: string;
      status: string;
      resolutionSummary: string;
    };
  };
  export function reopenTicket(
    ticketId: string,
    reason?: string,
    feedbackDir?: string
  ): { ok: boolean };
  export function readAllTickets(feedbackDir?: string): Array<{
    id: string;
    status: string;
    resolutionSummary: string | null;
  }>;
  export function rebuildFeedbackIndex(feedbackDir?: string): {
    counts: { open: number; inProgress: number; resolved: number };
  };
}
