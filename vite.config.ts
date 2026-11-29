import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import {
  DEFAULT_FEEDBACK_DIR,
  createFeedbackTicket,
  readDispatcherState,
  rebuildFeedbackIndex,
  triggerAgentTriageNow,
} from './scripts/feedback-store.mjs';

function resolveBuildMetadata(): { appVersion: string; gitCommit: string } {
  let appVersion = '0.1.0';
  let gitCommit = 'local';
  try {
    const pkg = JSON.parse(
      fs.readFileSync(path.resolve('package.json'), 'utf8')
    ) as { version?: string };
    if (pkg.version) appVersion = pkg.version;
  } catch {
    // fallback
  }
  try {
    gitCommit = execSync('git rev-parse --short HEAD', {
      stdio: ['ignore', 'pipe', 'ignore'],
    })
      .toString()
      .trim();
  } catch {
    // fallback
  }
  return { appVersion, gitCommit };
}

function createFeedbackVitePlugin(): Plugin {
  let debounceTimer: ReturnType<typeof setTimeout> | null = null;
  const DEBOUNCE_MS = 15_000;

  const scheduleDebouncedTriage = () => {
    if (debounceTimer) {
      clearTimeout(debounceTimer);
    }
    debounceTimer = setTimeout(() => {
      debounceTimer = null;
      triggerAgentTriageNow(DEFAULT_FEEDBACK_DIR, process.cwd());
    }, DEBOUNCE_MS);
  };

  return {
    name: 'homm2-playtest-feedback-api',
    configureServer(server) {
      // Ensure feedback/INDEX.md exists on server boot
      rebuildFeedbackIndex(DEFAULT_FEEDBACK_DIR);

      server.middlewares.use((req, res, next) => {
        const url = (req.url || '').split('?')[0];
        if (!url.startsWith('/api/feedback')) {
          next();
          return;
        }

        const sendJson = (status: number, body: unknown) => {
          res.statusCode = status;
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          res.end(JSON.stringify(body));
        };

        if (req.method === 'GET' && url === '/api/feedback') {
          const { counts, tickets } = rebuildFeedbackIndex(DEFAULT_FEEDBACK_DIR);
          const disp = readDispatcherState(DEFAULT_FEEDBACK_DIR);
          sendJson(200, {
            tickets,
            counts,
            dispatcher: {
              active: Boolean(disp.active),
              pendingDebounce: debounceTimer !== null,
              lastTriggeredAtIso: disp.lastTriggeredAtIso ?? null,
            },
          });
          return;
        }

        if (req.method === 'POST' && url === '/api/feedback/trigger') {
          if (debounceTimer) {
            clearTimeout(debounceTimer);
            debounceTimer = null;
          }
          const result = triggerAgentTriageNow(
            DEFAULT_FEEDBACK_DIR,
            process.cwd()
          );
          sendJson(200, { ok: true, result });
          return;
        }

        if (req.method === 'POST' && url === '/api/feedback') {
          const chunks: Buffer[] = [];
          let totalBytes = 0;
          const MAX_BODY_BYTES = 12 * 1024 * 1024; // 12 MB ceiling for PNG + JSON

          req.on('data', (chunk: Buffer) => {
            totalBytes += chunk.length;
            if (totalBytes <= MAX_BODY_BYTES) {
              chunks.push(chunk);
            }
          });

          req.on('end', () => {
            if (totalBytes > MAX_BODY_BYTES) {
              sendJson(413, { ok: false, error: 'Payload too large' });
              return;
            }
            try {
              const raw = Buffer.concat(chunks).toString('utf8');
              const payload = JSON.parse(raw);
              const ticket = createFeedbackTicket(payload, DEFAULT_FEEDBACK_DIR);

              if (ticket.autoTriggerRequested) {
                scheduleDebouncedTriage();
              }

              sendJson(201, { ok: true, ticket });
            } catch (err) {
              sendJson(400, {
                ok: false,
                error: err instanceof Error ? err.message : String(err),
              });
            }
          });
          return;
        }

        sendJson(404, { ok: false, error: 'Unknown feedback endpoint' });
      });
    },
  };
}

const { appVersion, gitCommit } = resolveBuildMetadata();

export default defineConfig({
  define: {
    __APP_VERSION__: JSON.stringify(appVersion),
    __GIT_COMMIT__: JSON.stringify(gitCommit),
  },
  plugins: [createFeedbackVitePlugin()],
  server: {
    port: 5173,
    host: true,
    watch: {
      // Prevent Vite HMR full-reload loops when agent or user writes tickets in feedback/
      ignored: ['**/feedback/**'],
    },
  },
});
