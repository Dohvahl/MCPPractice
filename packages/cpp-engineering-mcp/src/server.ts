import { McpServer } from "@modelcontextprotocol/server";

/** Tools are registered here as they are implemented. */
export function createServer(): McpServer {
  return new McpServer(
    { name: "cpp-engineering-mcp", version: "0.1.0" },
    { capabilities: { tools: {} } },
  );
}
