import assert from "node:assert/strict";
import { test } from "node:test";
import { testLocalServer } from "./test-server.ts";

const logs: Record<string, string> = {
  failing: "[1/2] Building a.cpp\nsrc/a.cpp:3:5: error: 'foo' was not declared\n",
  clean: "[1/1] Linking app\nBuild succeeded.\n",
};

test("lists get_build_failure as a read-only tool", async (t) => {
  const client = await testLocalServer(t).withInMemoryBuildLogs(logs).connect();

  const { tools } = await client.listTools();
  const tool = tools.find((x) => x.name === "get_build_failure");

  assert.ok(tool, "tool is registered");
  assert.equal(tool.annotations?.readOnlyHint, true);
  assert.ok(tool.outputSchema, "advertises structured output");
});

test("returns the first failure as structured content", async (t) => {
  const client = await testLocalServer(t).withInMemoryBuildLogs(logs).connect();

  const result = await client.callTool({
    name: "get_build_failure",
    arguments: { buildId: "failing" },
  });

  assert.equal(result.isError, undefined);
  assert.deepEqual(result.structuredContent, {
    buildId: "failing",
    failure: {
      kind: "compile",
      logLine: 2,
      message: "'foo' was not declared",
      file: "src/a.cpp",
      line: 3,
      excerpt: "src/a.cpp:3:5: error: 'foo' was not declared",
    },
  });
});

test("returns a null failure for a log with no errors", async (t) => {
  const client = await testLocalServer(t).withInMemoryBuildLogs(logs).connect();

  const result = await client.callTool({
    name: "get_build_failure",
    arguments: { buildId: "clean" },
  });

  assert.deepEqual(result.structuredContent, { buildId: "clean", failure: null });
});

test("reports a missing build as a tool error, not a protocol error", async (t) => {
  const client = await testLocalServer(t).withInMemoryBuildLogs(logs).connect();

  const result = await client.callTool({
    name: "get_build_failure",
    arguments: { buildId: "nope" },
  });

  assert.equal(result.isError, true);
  assert.deepEqual(result.content, [
    { type: "text", text: "No build log for build nope" },
  ]);
});
