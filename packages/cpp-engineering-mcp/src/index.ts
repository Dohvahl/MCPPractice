import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { LocalBuildLogSource } from "./build-logs/local-build-log-source.ts";
import { createServer } from "./server.ts";

// Composition root: picks concrete sources and reads their configuration.
// stdout carries protocol messages only; diagnostics go to stderr.

function exitWithError(message: string): never {
  console.error(`[MCPPractice] ${message}`);
  process.exit(1);
}

const logDir = process.env.BUILD_LOG_DIR;
if (!logDir) exitWithError("BUILD_LOG_DIR is not set");

let buildLogs: LocalBuildLogSource;
try {
  buildLogs = new LocalBuildLogSource(logDir);
} catch (error) {
  exitWithError(`BUILD_LOG_DIR: ${(error as Error).message}`);
}

serveStdio(() => createServer({ buildLogs }), {
  onerror: (error) => console.error("[MCPPractice]", error.message),
});
