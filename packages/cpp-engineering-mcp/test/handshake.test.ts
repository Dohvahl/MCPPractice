import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";

const entry = fileURLToPath(new URL("../src/index.ts", import.meta.url));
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
    await client.connect(
      new StdioClientTransport({ command: process.execPath, args: [entry] }),
    );

    assert.equal(client.getProtocolEra(), era);
    assert.equal(client.getServerVersion()?.name, "cpp-engineering-mcp");
    assert.ok(client.getServerCapabilities()?.tools);
  });
}

test("writes only JSON-RPC to stdout and exits when stdin closes", options, async (t) => {
  const child = spawn(process.execPath, [entry]);
  t.after(() => child.kill());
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
  const messages = stdout.trim().split("\n").map((line) => JSON.parse(line));
  assert.equal(messages.length, 1);
  assert.equal(messages[0].id, 1);
  assert.equal(messages[0].result.serverInfo.name, "cpp-engineering-mcp");
});
