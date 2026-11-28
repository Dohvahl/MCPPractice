import assert from "node:assert/strict";
import { test } from "node:test";
import type { GerritChange } from "../src/gerrit/gerrit-client.ts";
import { type PostedComment, testLocalServer } from "./test-server.ts";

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
  commitMessage: "Add README\n",
  files: [],
};

test("lists post_review_comment as a non-destructive write tool", async (t) => {
  const client = await testLocalServer(t).connect();

  const { tools } = await client.listTools();
  const tool = tools.find((x) => x.name === "post_review_comment");

  assert.ok(tool, "tool is registered");
  assert.equal(tool.annotations?.readOnlyHint, false);
  assert.equal(tool.annotations?.destructiveHint, false);
});

test("posts the message to the given change", async (t) => {
  const posted: PostedComment[] = [];
  const client = await testLocalServer(t)
    .withFakeGerritChanges([change])
    .collectGerritCommentsInto(posted)
    .connect();

  const result = await client.callTool({
    name: "post_review_comment",
    arguments: { changeId: "sandbox~1", message: "## Build 1001: compile error" },
  });

  assert.equal(result.isError, undefined);
  assert.deepEqual(result.structuredContent, { changeId: "sandbox~1" });
  assert.deepEqual(posted, [{ changeId: "sandbox~1", message: "## Build 1001: compile error" }]);
});

test("reports a missing change as a tool error and posts nothing", async (t) => {
  const posted: PostedComment[] = [];
  const client = await testLocalServer(t).collectGerritCommentsInto(posted).connect();

  const result = await client.callTool({
    name: "post_review_comment",
    arguments: { changeId: "99", message: "hello" },
  });

  assert.equal(result.isError, true);
  assert.deepEqual(result.content, [{ type: "text", text: "Change 99 not found" }]);
  assert.deepEqual(posted, []);
});

test("rejects an empty message", async (t) => {
  const client = await testLocalServer(t).withFakeGerritChanges([change]).connect();

  const result = await client.callTool({
    name: "post_review_comment",
    arguments: { changeId: "sandbox~1", message: "" },
  });

  assert.equal(result.isError, true);
});
