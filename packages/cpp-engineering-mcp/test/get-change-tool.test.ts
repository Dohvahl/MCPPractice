import assert from "node:assert/strict";
import { test } from "node:test";
import type { GerritChange } from "../src/gerrit/gerrit-client.ts";
import { testLocalServer } from "./test-server.ts";

const change: GerritChange = {
  number: 1,
  project: "sandbox",
  branch: "main",
  changeId: "I8473b95934b5732ac55d26311a706c9c2bde9940",
  subject: "Add README",
  status: "NEW",
  owner: "Administrator",
  updated: "2026-11-26T18:05:42.123Z",
  currentRevision: "4f2c1d0e9b8a7f6e5d4c3b2a1f0e9d8c7b6a5f4e",
  commitMessage: "Add README\n\nChange-Id: I8473b95934b5732ac55d26311a706c9c2bde9940\n",
  files: [{ path: "README.md", status: "added", linesInserted: 1, linesDeleted: 0 }],
};

test("lists get_change as a read-only tool with structured output", async (t) => {
  const client = await testLocalServer(t).connect();

  const { tools } = await client.listTools();
  const tool = tools.find((x) => x.name === "get_change");

  assert.ok(tool, "tool is registered");
  assert.equal(tool.annotations?.readOnlyHint, true);
  assert.ok(tool.outputSchema, "advertises structured output");
});

test("returns the change as structured content", async (t) => {
  const client = await testLocalServer(t).withFakeGerritChanges([change]).connect();

  const result = await client.callTool({
    name: "get_change",
    arguments: { changeId: "sandbox~1" },
  });

  assert.equal(result.isError, undefined);
  assert.deepEqual(result.structuredContent, change);
});

test("reports a missing change as a tool error", async (t) => {
  const client = await testLocalServer(t).withFakeGerritChanges([change]).connect();

  const result = await client.callTool({
    name: "get_change",
    arguments: { changeId: "99" },
  });

  assert.equal(result.isError, true);
  assert.deepEqual(result.content, [{ type: "text", text: "Change 99 not found" }]);
});
