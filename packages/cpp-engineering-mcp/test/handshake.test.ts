import assert from "node:assert/strict";
import { once } from "node:events";
import { tmpdir } from "node:os";
import { test } from "node:test";
import { Client } from "@modelcontextprotocol/client";
import { type DeployedServerBuilder, testDeployedServer } from "./test-server.ts";

const options = { timeout: 15_000 };

// Existing IDE clients may open with the legacy `initialize` handshake, so
// both protocol eras must work.
for (const { mode, era } of [
  { mode: "legacy", era: "legacy" },
  { mode: { pin: "2026-07-28" }, era: "modern" },
] as const) {
  test(`completes the ${era} handshake over stdio`, options, async (t) => {
    const client = new Client(
      { name: "handshake-test", version: "0.0.0" },
      { versionNegotiation: { mode } },
    );
    t.after(() => client.close());
    await client.connect(testDeployedServer(t).stdioTransport());

    assert.equal(client.getProtocolEra(), era);
    assert.equal(client.getServerVersion()?.name, "cpp-engineering-mcp");
    assert.ok(client.getServerCapabilities()?.tools);
  });
}

test(
  "writes only JSON-RPC to stdout and exits when stdin closes",
  options,
  async (t) => {
    const child = testDeployedServer(t).spawn();
    let stdout = "";
    child.stdout.on("data", (chunk) => (stdout += chunk));
    const closed = once(child, "close");

    child.stdin.write(
      JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: {
          protocolVersion: "2025-06-18",
          capabilities: {},
          clientInfo: { name: "raw", version: "0" },
        },
      }) + "\n",
    );
    while (!stdout.includes("\n")) await once(child.stdout, "data");
    child.stdin.end();
    const [code] = await closed;

    assert.equal(code, 0);
    const messages = stdout
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line));
    assert.equal(messages.length, 1);
    assert.equal(messages[0].id, 1);
    assert.equal(messages[0].result.serverInfo.name, "cpp-engineering-mcp");
  },
);

for (const { label, configure, error } of [
  {
    label: "unset",
    configure: (b: DeployedServerBuilder) => b.withoutBuildLogDir(),
    error: /BUILD_LOG_DIR is not set/,
  },
  {
    label: "relative",
    configure: (b: DeployedServerBuilder) => b.withBuildLogDir("logs"),
    error: /BUILD_LOG_DIR: Build log directory must be an absolute path/,
  },
]) {
  test(`refuses to start when BUILD_LOG_DIR is ${label}`, options, async (t) => {
    const child = configure(testDeployedServer(t)).spawn();
    let stderr = "";
    child.stderr.on("data", (chunk) => (stderr += chunk));

    const [code] = await once(child, "close");

    assert.equal(code, 1);
    assert.match(stderr, error);
  });
}

for (const name of ["GERRIT_URL", "GERRIT_USER", "GERRIT_TOKEN"] as const) {
  test(`refuses to start when ${name} is unset`, options, async (t) => {
    const child = testDeployedServer(t).withoutGerritVariable(name).spawn();
    let stderr = "";
    child.stderr.on("data", (chunk) => (stderr += chunk));

    const [code] = await once(child, "close");

    assert.equal(code, 1);
    assert.match(stderr, new RegExp(`${name} is not set`));
  });
}

test("refuses to start when GERRIT_URL is not an http(s) URL", options, async (t) => {
  const child = testDeployedServer(t).withGerritUrl("localhost:8081").spawn();
  let stderr = "";
  child.stderr.on("data", (chunk) => (stderr += chunk));

  const [code] = await once(child, "close");

  assert.equal(code, 1);
  assert.match(stderr, /GERRIT_URL: Gerrit URL must be an http\(s\) URL/);
});

test("refuses to start when CODE_REPO_DIR is unset", options, async (t) => {
  const child = testDeployedServer(t).withoutCodeRepoDir().spawn();
  let stderr = "";
  child.stderr.on("data", (chunk) => (stderr += chunk));

  const [code] = await once(child, "close");

  assert.equal(code, 1);
  assert.match(stderr, /CODE_REPO_DIR is not set/);
});

test("refuses to start when CODE_REPO_DIR is not a git repository", options, async (t) => {
  const child = testDeployedServer(t).withCodeRepoDir(tmpdir()).spawn();
  let stderr = "";
  child.stderr.on("data", (chunk) => (stderr += chunk));

  const [code] = await once(child, "close");

  assert.equal(code, 1);
  assert.match(stderr, /CODE_REPO_DIR: Code repository directory is not a git repository/);
});
