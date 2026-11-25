import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { createServer } from "./server.ts";

// stdout carries protocol messages only; diagnostics go to stderr.
serveStdio(createServer, {
  onerror: (error) => console.error("[MCPPractice]", error.message),
});
