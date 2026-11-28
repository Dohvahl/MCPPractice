import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { query } from "@anthropic-ai/claude-agent-sdk";
import { missingTools, triageOptions, triagePrompt } from "./triage-options.ts";

// CLI: node --env-file=.env src/index.ts --build <id> [--change <id> [--post]]
// The report goes to stdout; progress and cost go to stderr.

function exitWithError(message: string): never {
  console.error(`[build-triage-agent] ${message}`);
  process.exit(1);
}

function requireEnv(name: string): string {
  return process.env[name] || exitWithError(`${name} is not set`);
}

const { values } = parseArgs({
  options: { build: { type: "string" }, change: { type: "string" }, post: { type: "boolean" } },
});
const buildId = values.build ?? exitWithError("Usage: --build <id> [--change <id> [--post]]");
if (values.post && !values.change) exitWithError("--post needs --change");

requireEnv("ANTHROPIC_API_KEY");
const options = triageOptions({
  mcpServerDir: fileURLToPath(new URL("../../cpp-engineering-mcp", import.meta.url)),
  buildLogDir: requireEnv("BUILD_LOG_DIR"),
  codeRepoDir: requireEnv("CODE_REPO_DIR"),
  postTo: values.post ? values.change : undefined,
});
const prompt = triagePrompt(buildId, values.change, values.post);

for await (const message of query({ prompt, options })) {
  if (message.type === "system" && message.subtype === "init") {
    const failed = message.mcp_servers.filter((s) => s.status !== "connected");
    if (failed.length > 0) {
      exitWithError(`MCP server not connected: ${failed.map((s) => `${s.name} (${s.status})`).join(", ")}`);
    }
    const missing = missingTools(options, message.tools);
    if (missing.length > 0) {
      exitWithError(`Allowed tools not provided by the MCP server: ${missing.join(", ")}`);
    }
  } else if (message.type === "assistant") {
    for (const block of message.message.content) {
      if (block.type === "tool_use") {
        console.error(`[tool] ${block.name} ${JSON.stringify(block.input)}`);
      }
    }
  } else if (message.type === "result") {
    for (const denial of message.permission_denials) {
      console.error(`[denied] ${JSON.stringify(denial)}`);
    }
    const cost = `${message.num_turns} turns, ${(message.duration_ms / 1000).toFixed(1)}s, ~$${message.total_cost_usd.toFixed(4)}`;
    if (message.subtype === "success") {
      console.log(message.result);
      console.error(`[done] ${cost}`);
    } else {
      exitWithError(`${message.subtype} after ${cost}: ${message.errors.join("; ")}`);
    }
  }
}
