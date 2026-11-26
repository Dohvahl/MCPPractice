import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { LocalBuildLogSource } from "./build-logs/local-build-log-source.ts";
import { GerritClient } from "./gerrit/gerrit-client.ts";
import { createServer } from "./server.ts";

// Composition root: picks concrete sources and reads their configuration.
// stdout carries protocol messages only; diagnostics go to stderr.

function exitWithError(message: string): never {
  console.error(`[MCPPractice] ${message}`);
  process.exit(1);
}

function requireEnv(name: string): string {
  return process.env[name] || exitWithError(`${name} is not set`);
}

/** Runs a source's constructor, prefixing its validation error with the variable at fault. */
function construct<T>(variable: string, create: () => T): T {
  try {
    return create();
  } catch (error) {
    return exitWithError(`${variable}: ${(error as Error).message}`);
  }
}

const logDir = requireEnv("BUILD_LOG_DIR");
const gerritUrl = requireEnv("GERRIT_URL");
const gerritUser = requireEnv("GERRIT_USER");
const gerritToken = requireEnv("GERRIT_TOKEN");

const buildLogs = construct("BUILD_LOG_DIR", () => new LocalBuildLogSource(logDir));
const gerrit = construct(
  "GERRIT_URL",
  () => new GerritClient({ url: gerritUrl, username: gerritUser, token: gerritToken }),
);

serveStdio(() => createServer({ buildLogs, gerrit }), {
  onerror: (error) => console.error("[MCPPractice]", error.message),
});
