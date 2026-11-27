import assert from "node:assert/strict";
import { test } from "node:test";
import { missingTools, TRIAGE_TOOLS, triageOptions, triagePrompt } from "../src/triage-options.ts";

const options = triageOptions({
  mcpServerDir: "/mcp",
  buildLogDir: "/logs",
  codeRepoDir: "/repo",
});

test("no built-in tools are available", () => {
  assert.deepEqual(options.tools, []);
});

test("only the read-only MCP tools are allowed, and nothing else is prompted for", () => {
  assert.deepEqual(options.allowedTools, [
    "mcp__cpp-engineering-mcp__get_build_failure",
    "mcp__cpp-engineering-mcp__search_code",
    "mcp__cpp-engineering-mcp__get_change",
    "mcp__cpp-engineering-mcp__get_review_comments",
  ]);
  assert.equal(options.permissionMode, "dontAsk");
});

test("only our MCP server is configured, and outside settings are ignored", () => {
  assert.deepEqual(Object.keys(options.mcpServers ?? {}), ["cpp-engineering-mcp"]);
  assert.equal(options.strictMcpConfig, true);
  assert.deepEqual(options.settingSources, []);
});

test("the MCP server gets its directories, but no secrets, from this process", () => {
  const server = options.mcpServers?.["cpp-engineering-mcp"];
  assert.ok(server && "command" in server);
  assert.deepEqual(server.env, { BUILD_LOG_DIR: "/logs", CODE_REPO_DIR: "/repo" });
  assert.ok(server.args?.includes("--env-file=/mcp/.env"));
});

test("runs are bounded in turns and cost", () => {
  assert.ok((options.maxTurns ?? Infinity) <= 15);
  assert.ok((options.maxBudgetUsd ?? Infinity) <= 0.25);
});

test("missingTools reports allowed tools the session did not load", () => {
  const renamed = TRIAGE_TOOLS.filter((t) => !t.endsWith("__search_code"));
  assert.deepEqual(missingTools([...renamed, "mcp__cpp-engineering-mcp__find_code"]), [
    "mcp__cpp-engineering-mcp__search_code",
  ]);
  assert.deepEqual(missingTools(TRIAGE_TOOLS), []);
});

test("the prompt names the build and the change when given", () => {
  assert.equal(triagePrompt("1001", "sandbox~1"), "Triage build 1001. Gerrit change: sandbox~1");
  assert.equal(triagePrompt("1001"), "Triage build 1001. No Gerrit change was given.");
});
