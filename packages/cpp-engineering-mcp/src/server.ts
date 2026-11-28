import { McpServer } from "@modelcontextprotocol/server";
import type { BuildLogSource } from "./build-logs/build-log-source.ts";
import { registerGetBuildFailure } from "./build-logs/get-build-failure-tool.ts";
import type { CodeSearch } from "./code-search/git-code-search.ts";
import { registerSearchCode } from "./code-search/search-code-tool.ts";
import type { GerritChanges } from "./gerrit/gerrit-client.ts";
import { registerGetChange } from "./gerrit/get-change-tool.ts";
import { registerGetReviewComments } from "./gerrit/get-review-comments-tool.ts";
import { registerPostReviewComment } from "./gerrit/post-review-comment-tool.ts";

export interface ServerDeps {
  buildLogs: BuildLogSource;
  gerrit: GerritChanges;
  codeSearch: CodeSearch;
}

export function createServer(deps: ServerDeps): McpServer {
  const server = new McpServer(
    { name: "cpp-engineering-mcp", version: "0.1.0" },
    { capabilities: { tools: {} } },
  );
  registerGetBuildFailure(server, deps.buildLogs);
  registerGetChange(server, deps.gerrit);
  registerGetReviewComments(server, deps.gerrit);
  registerPostReviewComment(server, deps.gerrit);
  registerSearchCode(server, deps.codeSearch);
  return server;
}
