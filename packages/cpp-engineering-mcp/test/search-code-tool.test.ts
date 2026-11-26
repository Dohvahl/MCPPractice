import assert from "node:assert/strict";
import { test } from "node:test";
import type { CodeSearchQuery, CodeSearchResult } from "../src/code-search/git-code-search.ts";
import { testLocalServer } from "./test-server.ts";

const result: CodeSearchResult = {
  matches: [{ file: "src/sp-shape.cpp", line: 2, text: "void SPShape::update() {" }],
  truncated: false,
};

test("lists search_code as a read-only tool with structured output", async (t) => {
  const client = await testLocalServer(t).connect();

  const { tools } = await client.listTools();
  const tool = tools.find((x) => x.name === "search_code");

  assert.ok(tool, "tool is registered");
  assert.equal(tool.annotations?.readOnlyHint, true);
  assert.ok(tool.outputSchema, "advertises structured output");
});

test("passes the query through and returns matches as structured content", async (t) => {
  const queries: CodeSearchQuery[] = [];
  const client = await testLocalServer(t)
    .withFakeCodeSearch((query) => {
      queries.push(query);
      return result;
    })
    .connect();

  const response = await client.callTool({
    name: "search_code",
    arguments: { query: "SPShape::update", path: "src/*.cpp", regex: false, maxResults: 10 },
  });

  assert.equal(response.isError, undefined);
  assert.deepEqual(response.structuredContent, result);
  assert.deepEqual(queries, [
    { query: "SPShape::update", path: "src/*.cpp", regex: false, maxResults: 10 },
  ]);
});

test("reports a search failure as a tool error", async (t) => {
  const client = await testLocalServer(t)
    .withFakeCodeSearch(() => {
      throw new Error('Invalid path: "../x"');
    })
    .connect();

  const response = await client.callTool({
    name: "search_code",
    arguments: { query: "x", path: "../x" },
  });

  assert.equal(response.isError, true);
  assert.deepEqual(response.content, [{ type: "text", text: 'Invalid path: "../x"' }]);
});
