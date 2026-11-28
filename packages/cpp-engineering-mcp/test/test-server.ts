import { type ChildProcessWithoutNullStreams, spawn } from "node:child_process";
import { tmpdir } from "node:os";
import type { test } from "node:test";
import { fileURLToPath } from "node:url";
import { Client, type ClientOptions } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { InMemoryTransport } from "@modelcontextprotocol/server";
import type { BuildLogSource } from "../src/build-logs/build-log-source.ts";
import type { CodeSearchQuery, CodeSearchResult } from "../src/code-search/git-code-search.ts";
import type { GerritChange, GerritChanges, GerritReview } from "../src/gerrit/gerrit-client.ts";
import { createServer } from "../src/server.ts";

// Two builders, one per layer, so a setting can only be applied where it has
// an effect. Each starts from working defaults; tests set only what they
// care about. Cleanup is registered on the test context.

/**
 * `createServer` in-process with in-memory dependencies. Use for tool
 * behaviour: fast, no child process, no filesystem or network.
 */
export function testLocalServer(t: test.TestContext): LocalServerBuilder {
  return new LocalServerBuilder(t);
}

/**
 * The real `src/index.ts` as a child process, configured through its
 * environment. Use for startup, configuration, and stdio transport behaviour.
 */
export function testDeployedServer(t: test.TestContext): DeployedServerBuilder {
  return new DeployedServerBuilder(t);
}

export class LocalServerBuilder {
  readonly #t: test.TestContext;
  #buildLogs: Record<string, string> = {};
  #gerritChanges: GerritChange[] = [];
  #gerritReviews: Record<string, GerritReview> = {};
  #postedComments: PostedComment[] = [];
  #codeSearch: (query: CodeSearchQuery) => CodeSearchResult = () => ({
    matches: [],
    truncated: false,
  });

  constructor(t: test.TestContext) {
    this.#t = t;
  }

  /** Build logs keyed by build ID. Unknown IDs fail like a missing log file. */
  withInMemoryBuildLogs(logs: Record<string, string>): this {
    this.#buildLogs = logs;
    return this;
  }

  /**
   * Changes the fake Gerrit knows. Each is found by number, project~number,
   * or Change-Id; unknown IDs fail like a Gerrit 404.
   */
  withFakeGerritChanges(changes: GerritChange[]): this {
    this.#gerritChanges = changes;
    return this;
  }

  /**
   * Review discussions the fake Gerrit knows, keyed by the exact change ID a
   * test will pass; unknown IDs fail like a Gerrit 404.
   */
  withFakeGerritReviews(reviews: Record<string, GerritReview>): this {
    this.#gerritReviews = reviews;
    return this;
  }

  /**
   * Records every review comment the fake Gerrit accepts by pushing it onto
   * `posted`, for the test to assert on. Posting to a change not given to
   * `withFakeGerritChanges` fails like a Gerrit 404.
   */
  collectGerritCommentsInto(posted: PostedComment[]): this {
    this.#postedComments = posted;
    return this;
  }

  /**
   * Answers every code search with `respond(query)`; a throw becomes a search
   * error. Capture the query in `respond` to assert what the tool passed on.
   * Default: no matches.
   */
  withFakeCodeSearch(respond: (query: CodeSearchQuery) => CodeSearchResult): this {
    this.#codeSearch = respond;
    return this;
  }

  /** Starts the server and returns a connected MCP client. */
  async connect(options?: ClientOptions): Promise<Client> {
    const [clientTransport, serverTransport] =
      InMemoryTransport.createLinkedPair();
    const respond = this.#codeSearch;
    const server = createServer({
      buildLogs: inMemoryBuildLogs(this.#buildLogs),
      gerrit: fakeGerrit(this.#gerritChanges, this.#gerritReviews, this.#postedComments),
      codeSearch: { search: async (query) => respond(query) },
    });
    const client = new Client({ name: "test", version: "0.0.0" }, options);
    this.#t.after(async () => {
      await client.close();
      await server.close();
    });
    await server.connect(serverTransport);
    await client.connect(clientTransport);
    return client;
  }
}

const entry = fileURLToPath(new URL("../src/index.ts", import.meta.url));
const projectRepoDir = fileURLToPath(new URL("../../../", import.meta.url));

export class DeployedServerBuilder {
  readonly #t: test.TestContext;
  // Defaults satisfy index.ts's startup checks. The Gerrit URL points at a
  // closed port: startup tests never make a request. The code repo is this
  // project's own checkout, which exists wherever the tests run.
  #env: NodeJS.ProcessEnv = {
    ...process.env,
    BUILD_LOG_DIR: tmpdir(),
    GERRIT_URL: "http://127.0.0.1:9/",
    GERRIT_USER: "test",
    GERRIT_TOKEN: "test-token",
    CODE_REPO_DIR: projectRepoDir,
  };

  constructor(t: test.TestContext) {
    this.#t = t;
  }

  /** The directory the server reads build logs from. */
  withBuildLogDir(dir: string): this {
    return this.withEnv("BUILD_LOG_DIR", dir);
  }

  /** Starts the server with no build log directory configured. */
  withoutBuildLogDir(): this {
    return this.withEnv("BUILD_LOG_DIR", undefined);
  }

  /** The Gerrit base URL the server connects to. */
  withGerritUrl(url: string): this {
    return this.withEnv("GERRIT_URL", url);
  }

  /** Starts the server with one of the Gerrit settings missing. */
  withoutGerritVariable(name: "GERRIT_URL" | "GERRIT_USER" | "GERRIT_TOKEN"): this {
    return this.withEnv(name, undefined);
  }

  /** The git repository the server searches. */
  withCodeRepoDir(dir: string): this {
    return this.withEnv("CODE_REPO_DIR", dir);
  }

  /** Starts the server with no code repository configured. */
  withoutCodeRepoDir(): this {
    return this.withEnv("CODE_REPO_DIR", undefined);
  }

  /**
   * Sets, or with `undefined` removes, any environment variable. Prefer a
   * named method above; use this only for variables without one.
   */
  withEnv(name: string, value: string | undefined): this {
    if (value === undefined) delete this.#env[name];
    else this.#env[name] = value;
    return this;
  }

  /** A transport that launches the server when an MCP client connects to it. */
  stdioTransport(): StdioClientTransport {
    return new StdioClientTransport({
      command: process.execPath,
      args: [entry],
      env: this.#env as Record<string, string>,
    });
  }

  /** Launches the server now, for raw stdin/stdout/stderr and exit-code checks. */
  spawn(): ChildProcessWithoutNullStreams {
    const child = spawn(process.execPath, [entry], { env: this.#env });
    this.#t.after(() => child.kill());
    return child;
  }
}

function inMemoryBuildLogs(logs: Record<string, string>): BuildLogSource {
  return {
    async getLog(buildId) {
      const log = logs[buildId];
      if (log === undefined)
        throw new Error(`No build log for build ${buildId}`);
      return log;
    },
  };
}

export interface PostedComment {
  changeId: string;
  message: string;
}

function fakeGerrit(
  changes: GerritChange[],
  reviews: Record<string, GerritReview>,
  posted: PostedComment[],
): GerritChanges {
  const findChange = (changeId: string) => {
    const change = changes.find((c) =>
      [String(c.number), `${c.project}~${c.number}`, c.changeId].includes(changeId),
    );
    if (!change) throw new Error(`Change ${changeId} not found`);
    return change;
  };
  return {
    async getChange(changeId) {
      return findChange(changeId);
    },
    async postReviewComment(changeId, message) {
      findChange(changeId);
      posted.push({ changeId, message });
    },
    async getReview(changeId) {
      const review = reviews[changeId];
      if (!review) throw new Error(`Change ${changeId} not found`);
      return review;
    },
  };
}
