import assert from "node:assert/strict";
import { test } from "node:test";
import type { GerritReview } from "../src/gerrit/gerrit-client.ts";
import { testLocalServer } from "./test-server.ts";

const review: GerritReview = {
  comments: [
    {
      id: "c1",
      file: "README.md",
      line: 1,
      author: "Administrator",
      message: "Say more than hello.",
      unresolved: true,
      patchSet: 1,
      updated: "2026-11-26T18:10:00.000Z",
    },
  ],
  messages: [
    {
      id: "m1",
      author: "Administrator",
      message: "Patch Set 1: Code-Review-1\n\n(1 comment)\n\nPractice review",
      patchSet: 1,
      date: "2026-11-26T18:10:00.000Z",
    },
  ],
};

test("lists get_review_comments as a read-only tool with structured output", async (t) => {
  const client = await testLocalServer(t).connect();

  const { tools } = await client.listTools();
  const tool = tools.find((x) => x.name === "get_review_comments");

  assert.ok(tool, "tool is registered");
  assert.equal(tool.annotations?.readOnlyHint, true);
  assert.ok(tool.outputSchema, "advertises structured output");
});

test("returns comments and messages as structured content", async (t) => {
  const client = await testLocalServer(t)
    .withFakeGerritReviews({ "sandbox~1": review })
    .connect();

  const result = await client.callTool({
    name: "get_review_comments",
    arguments: { changeId: "sandbox~1" },
  });

  assert.equal(result.isError, undefined);
  assert.deepEqual(result.structuredContent, review);
});

test("reports a missing change as a tool error", async (t) => {
  const client = await testLocalServer(t).connect();

  const result = await client.callTool({
    name: "get_review_comments",
    arguments: { changeId: "99" },
  });

  assert.equal(result.isError, true);
  assert.deepEqual(result.content, [{ type: "text", text: "Change 99 not found" }]);
});
