import { McpServer } from "@modelcontextprotocol/server";
import type { BuildLogSource } from "./build-logs/build-log-source.ts";
import { registerGetBuildFailure } from "./build-logs/get-build-failure-tool.ts";

export interface ServerDeps {
  buildLogs: BuildLogSource;
}

export function createServer(deps: ServerDeps): McpServer {
  const server = new McpServer(
    { name: "cpp-engineering-mcp", version: "0.1.0" },
    { capabilities: { tools: {} } },
  );
  registerGetBuildFailure(server, deps.buildLogs);
  return server;
}
