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

/** `reply` is one reply for every request, or a function of the request path. */
async function fakeGerrit(
  t: test.TestContext,
  replyTo: Reply | ((path: string) => Reply),
): Promise<{ url: string; requests: IncomingMessage[]; bodies: string[] }> {
  const requests: IncomingMessage[] = [];
  const bodies: string[] = [];
  const server = createServer(async (req, res) => {
    requests.push(req);
    let body = "";
    for await (const chunk of req) body += chunk;
    bodies.push(body);
    const reply = typeof replyTo === "function" ? replyTo(req.url ?? "") : replyTo;
    res.writeHead(reply.status, { "Content-Type": "application/json" });
    // Gerrit prefixes every JSON body with this anti-XSSI line.
    res.end(reply.body === undefined ? "" : `)]}'\n${JSON.stringify(reply.body)}`);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  const { port } = server.address() as AddressInfo;
  return { url: `http://127.0.0.1:${port}/`, requests, bodies };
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

// Hand-written in the shape of Gerrit 3.14's CommentInfo map and
// ChangeMessageInfo list.
const commentsInfo = {
  "README.md": [
    {
      id: "c1",
      line: 1,
      message: "Say more than hello.",
      updated: "2026-11-26 18:10:00.000000000",
      author: { _account_id: 1000000, name: "Administrator" },
      patch_set: 1,
      unresolved: true,
    },
    {
      id: "c2",
      in_reply_to: "c1",
      line: 1,
      message: "Done",
      updated: "2026-11-26 18:12:00.000000000",
      author: { _account_id: 1000001, username: "dev" },
      patch_set: 1,
    },
  ],
  "/PATCHSET_LEVEL": [
    {
      id: "c3",
      message: "Overall looks fine.",
      updated: "2026-11-26 18:11:00.000000000",
      author: { _account_id: 1000000, name: "Administrator" },
      patch_set: 1,
      unresolved: false,
    },
  ],
};
const messagesInfo = [
  {
    id: "m1",
    author: { _account_id: 1000000, name: "Administrator" },
    date: "2026-11-26 18:02:11.000000000",
    message: "Uploaded patch set 1.",
    _revision_number: 1,
  },
  {
    id: "m2",
    date: "2026-11-26 18:03:00.000000000",
    message: "Change has been successfully merged",
  },
];

test("fetches inline comments and review messages for a change", async (t) => {
  const gerrit = await fakeGerrit(t, (path) =>
    path.startsWith("/a/changes/sandbox~1/comments")
      ? { status: 200, body: commentsInfo }
      : { status: 200, body: messagesInfo },
  );
  const client = new GerritClient({ url: gerrit.url, ...credentials });

  const review = await client.getReview("sandbox~1");

  assert.deepEqual(gerrit.requests.map((r) => r.url).sort(), [
    "/a/changes/sandbox~1/comments",
    "/a/changes/sandbox~1/messages",
  ]);
  assert.deepEqual(review, {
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
      {
        id: "c2",
        file: "README.md",
        line: 1,
        author: "dev",
        message: "Done",
        unresolved: false,
        patchSet: 1,
        inReplyTo: "c1",
        updated: "2026-11-26T18:12:00.000Z",
      },
      {
        id: "c3",
        file: "/PATCHSET_LEVEL",
        author: "Administrator",
        message: "Overall looks fine.",
        unresolved: false,
        patchSet: 1,
        updated: "2026-11-26T18:11:00.000Z",
      },
    ],
    messages: [
      {
        id: "m1",
        author: "Administrator",
        message: "Uploaded patch set 1.",
        patchSet: 1,
        date: "2026-11-26T18:02:11.000Z",
      },
      {
        id: "m2",
        author: "Gerrit",
        message: "Change has been successfully merged",
        date: "2026-11-26T18:03:00.000Z",
      },
    ],
  });
});

test("reports a missing change when fetching its review", async (t) => {
  const gerrit = await fakeGerrit(t, { status: 404 });
  const client = new GerritClient({ url: gerrit.url, ...credentials });

  await assert.rejects(client.getReview("99"), /Change 99 not found/);
});

test("rejects a malformed change ID when fetching a review", async (t) => {
  const gerrit = await fakeGerrit(t, { status: 200, body: {} });
  const client = new GerritClient({ url: gerrit.url, ...credentials });

  await assert.rejects(client.getReview("../projects"), /Invalid change ID/);
  assert.equal(gerrit.requests.length, 0);
});

test("posts a review message with the automation tag and no labels", async (t) => {
  const gerrit = await fakeGerrit(t, { status: 200, body: {} });
  const client = new GerritClient({ url: gerrit.url, ...credentials });

  await client.postReviewComment("sandbox~1", "## Build 1001: compile error");

  const [request] = gerrit.requests;
  assert.equal(request?.method, "POST");
  assert.equal(request?.url, "/a/changes/sandbox~1/revisions/current/review");
  assert.equal(request?.headers["content-type"], "application/json");
  // Exactly these keys: in particular no `labels`, so no vote is ever cast.
  assert.deepEqual(JSON.parse(gerrit.bodies[0] ?? ""), {
    message: "## Build 1001: compile error",
    tag: "autogenerated:cpp-engineering-mcp",
  });
});

test("reports a missing change when posting a review message", async (t) => {
  const gerrit = await fakeGerrit(t, { status: 404 });
  const client = new GerritClient({ url: gerrit.url, ...credentials });

  await assert.rejects(client.postReviewComment("99", "hello"), /Change 99 not found/);
});

test("rejects a malformed change ID before posting", async (t) => {
  const gerrit = await fakeGerrit(t, { status: 200, body: {} });
  const client = new GerritClient({ url: gerrit.url, ...credentials });

  await assert.rejects(client.postReviewComment("../projects", "hello"), /Invalid change ID/);
  assert.equal(gerrit.requests.length, 0);
});
