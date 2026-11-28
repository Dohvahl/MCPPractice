import assert from "node:assert/strict";
import { test } from "node:test";
import type { HookInput } from "@anthropic-ai/claude-agent-sdk";
import {
  missingTools,
  POST_TOOL,
  postGuard,
  READ_TOOLS,
  triageOptions,
  triagePrompt,
} from "../src/triage-options.ts";

const dirs = { mcpServerDir: "/mcp", buildLogDir: "/logs", codeRepoDir: "/repo" };
const reportOnly = triageOptions(dirs);
const posting = triageOptions({ ...dirs, postTo: "sandbox~1" });

test("no built-in tools are available", () => {
  assert.deepEqual(reportOnly.tools, []);
  assert.deepEqual(posting.tools, []);
});

test("a report-only run allows only the read tools and removes the post tool", () => {
  assert.deepEqual(reportOnly.allowedTools, [
    "mcp__cpp-engineering-mcp__get_build_failure",
    "mcp__cpp-engineering-mcp__search_code",
    "mcp__cpp-engineering-mcp__get_change",
    "mcp__cpp-engineering-mcp__get_review_comments",
  ]);
  assert.deepEqual(reportOnly.disallowedTools, [POST_TOOL]);
  assert.deepEqual(reportOnly.hooks, {});
});

test("a posting run also allows the post tool, guarded by a fail-closed hook", () => {
  assert.deepEqual(posting.allowedTools, [...READ_TOOLS, POST_TOOL]);
  assert.deepEqual(posting.disallowedTools, []);
  const [guard] = posting.hooks?.PreToolUse ?? [];
  assert.equal(guard?.matcher, POST_TOOL);
  assert.equal(guard?.onFailure, "block");
});

test("tools outside allowedTools are denied without prompting", () => {
  assert.equal(reportOnly.permissionMode, "dontAsk");
  assert.equal(posting.permissionMode, "dontAsk");
});

test("only our MCP server is configured, and outside settings are ignored", () => {
  assert.deepEqual(Object.keys(reportOnly.mcpServers ?? {}), ["cpp-engineering-mcp"]);
  assert.equal(reportOnly.strictMcpConfig, true);
  assert.deepEqual(reportOnly.settingSources, []);
});

test("the MCP server gets its directories, but no secrets, from this process", () => {
  const server = reportOnly.mcpServers?.["cpp-engineering-mcp"];
  assert.ok(server && "command" in server);
  assert.deepEqual(server.env, { BUILD_LOG_DIR: "/logs", CODE_REPO_DIR: "/repo" });
  assert.ok(server.args?.includes("--env-file=/mcp/.env"));
});

test("runs are bounded in turns and cost", () => {
  assert.ok((reportOnly.maxTurns ?? Infinity) <= 15);
  assert.ok((reportOnly.maxBudgetUsd ?? Infinity) <= 0.25);
});

function postAttempt(changeId: unknown): HookInput {
  return {
    hook_event_name: "PreToolUse",
    tool_name: POST_TOOL,
    tool_input: { changeId, message: "report" },
    tool_use_id: "t1",
  } as HookInput;
}

async function decide(guard: ReturnType<typeof postGuard>, changeId: unknown) {
  const output = await guard(postAttempt(changeId), "t1", { signal: AbortSignal.timeout(1000) });
  const specific = "hookSpecificOutput" in output ? output.hookSpecificOutput : undefined;
  return specific && "permissionDecision" in specific ? specific.permissionDecision : "pass";
}

test("postGuard lets the first post to the pinned change through", async () => {
  assert.equal(await decide(postGuard("sandbox~1"), "sandbox~1"), "pass");
});

test("postGuard denies a post to any other change, including other spellings of it", async () => {
  const guard = postGuard("sandbox~1");
  assert.equal(await decide(guard, "sandbox~2"), "deny");
  assert.equal(await decide(guard, "1"), "deny");
  assert.equal(await decide(guard, undefined), "deny");
});

test("postGuard denies a second post", async () => {
  const guard = postGuard("sandbox~1");
  await decide(guard, "sandbox~1");
  assert.equal(await decide(guard, "sandbox~1"), "deny");
});

test("missingTools reports allowed tools the session did not load", () => {
  const loaded = READ_TOOLS.filter((t) => !t.endsWith("__search_code"));
  assert.deepEqual(missingTools(reportOnly, [...loaded, "mcp__cpp-engineering-mcp__find_code"]), [
    "mcp__cpp-engineering-mcp__search_code",
  ]);
  assert.deepEqual(missingTools(reportOnly, READ_TOOLS), []);
  assert.deepEqual(missingTools(posting, READ_TOOLS), [POST_TOOL]);
});

test("the prompt names the build, the change, and whether to post", () => {
  assert.equal(triagePrompt("1001"), "Triage build 1001. No Gerrit change was given.");
  assert.equal(triagePrompt("1001", "sandbox~1"), "Triage build 1001. Gerrit change: sandbox~1.");
  assert.equal(
    triagePrompt("1001", "sandbox~1", true),
    "Triage build 1001. Gerrit change: sandbox~1. Post the report to change sandbox~1 when it is ready.",
  );
});
