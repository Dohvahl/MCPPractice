import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { GerritClient } from "../src/gerrit/gerrit-client.ts";

const credentials = { username: "bot", token: "s3cret-token" };

// Hand-written in the shape of a Gerrit 3.14 ChangeInfo, as returned by
// GET /a/changes/sandbox~1?o=CURRENT_REVISION&o=CURRENT_COMMIT&o=CURRENT_FILES&o=DETAILED_ACCOUNTS
const changeInfo = {
  id: "sandbox~1",
  project: "sandbox",
  branch: "main",
  change_id: "I8473b95934b5732ac55d26311a706c9c2bde9940",
  subject: "Add README",
  status: "NEW",
  created: "2026-11-26 18:02:11.000000000",
  updated: "2026-11-26 18:05:42.123000000",
  _number: 1,
  owner: { _account_id: 1000000, name: "Administrator", username: "admin" },
  current_revision: "4f2c1d0e9b8a7f6e5d4c3b2a1f0e9d8c7b6a5f4e",
  revisions: {
    "4f2c1d0e9b8a7f6e5d4c3b2a1f0e9d8c7b6a5f4e": {
      _number: 1,
      commit: {
        subject: "Add README",
        message: "Add README\n\nChange-Id: I8473b95934b5732ac55d26311a706c9c2bde9940\n",
      },
      files: {
        "README.md": { status: "A", lines_inserted: 1, size_delta: 6, size: 6 },
        "src/main.cpp": { lines_inserted: 3, lines_deleted: 1, size_delta: 40, size: 900 },
      },
    },
  },
};

type Reply = { status: number; body?: unknown };

async function fakeGerrit(
  t: test.TestContext,
  reply: Reply,
): Promise<{ url: string; requests: IncomingMessage[] }> {
  const requests: IncomingMessage[] = [];
  const server = createServer((req, res) => {
    requests.push(req);
    res.writeHead(reply.status, { "Content-Type": "application/json" });
    // Gerrit prefixes every JSON body with this anti-XSSI line.
    res.end(reply.body === undefined ? "" : `)]}'\n${JSON.stringify(reply.body)}`);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  const { port } = server.address() as AddressInfo;
  return { url: `http://127.0.0.1:${port}/`, requests };
}

test("fetches a change with Basic auth on the /a/ path and maps it", async (t) => {
  const gerrit = await fakeGerrit(t, { status: 200, body: changeInfo });
  const client = new GerritClient({ url: gerrit.url, ...credentials });

  const change = await client.getChange("sandbox~1");

  const [request] = gerrit.requests;
  assert.equal(
    request?.url,
    "/a/changes/sandbox~1?o=CURRENT_REVISION&o=CURRENT_COMMIT&o=CURRENT_FILES&o=DETAILED_ACCOUNTS",
  );
  assert.equal(
    request?.headers.authorization,
    `Basic ${Buffer.from("bot:s3cret-token").toString("base64")}`,
  );
  assert.deepEqual(change, {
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
    files: [
      { path: "README.md", status: "added", linesInserted: 1, linesDeleted: 0 },
      { path: "src/main.cpp", status: "modified", linesInserted: 3, linesDeleted: 1 },
    ],
  });
});

test("encodes a project name containing a slash into one path segment", async (t) => {
  const gerrit = await fakeGerrit(t, { status: 200, body: changeInfo });
  const client = new GerritClient({ url: gerrit.url, ...credentials });

  await client.getChange("inkscape/extensions~42");

  assert.match(gerrit.requests[0]?.url ?? "", /^\/a\/changes\/inkscape%2Fextensions~42\?/);
});

test("reports a missing change", async (t) => {
  const gerrit = await fakeGerrit(t, { status: 404 });
  const client = new GerritClient({ url: gerrit.url, ...credentials });

  await assert.rejects(client.getChange("99"), /Change 99 not found/);
});

test("reports rejected credentials without revealing the token", async (t) => {
  const gerrit = await fakeGerrit(t, { status: 401 });
  const client = new GerritClient({ url: gerrit.url, ...credentials });

  await assert.rejects(client.getChange("1"), (error: Error) => {
    assert.match(error.message, /Gerrit rejected the credentials \(HTTP 401\)/);
    assert.ok(!error.message.includes(credentials.token));
    return true;
  });
});

test("rejects a malformed change ID without sending a request", async (t) => {
  const gerrit = await fakeGerrit(t, { status: 200, body: changeInfo });
  const client = new GerritClient({ url: gerrit.url, ...credentials });

  for (const changeId of ["..", "../projects", "1 OR 2", "", "abc", "I123"]) {
    await assert.rejects(client.getChange(changeId), /Invalid change ID/, changeId);
  }
  assert.equal(gerrit.requests.length, 0);
});

test("reports an unreachable server", async () => {
  // Port 9 (discard) on localhost is closed on any normal dev machine.
  const client = new GerritClient({ url: "http://127.0.0.1:9/", ...credentials });

  await assert.rejects(client.getChange("1"), /Cannot reach Gerrit at http:\/\/127\.0\.0\.1:9\//);
});

test("rejects a base URL that is not http(s)", () => {
  for (const url of ["localhost:8081", "ftp://gerrit/", ""]) {
    assert.throws(
      () => new GerritClient({ url, ...credentials }),
      /Gerrit URL must be an http\(s\) URL/,
      url,
    );
  }
});
