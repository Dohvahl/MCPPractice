import { type ChildProcessWithoutNullStreams, spawn } from "node:child_process";
import { tmpdir } from "node:os";
import type { test } from "node:test";
import { fileURLToPath } from "node:url";
import { Client, type ClientOptions } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { InMemoryTransport } from "@modelcontextprotocol/server";
import type { BuildLogSource } from "../src/build-logs/build-log-source.ts";
import { createServer } from "../src/server.ts";

const entry = fileURLToPath(new URL("../src/index.ts", import.meta.url));

/**
 * Starts the server for a test with working defaults, so each test states only
 * what it cares about. Cleanup is registered on the test context.
 *
 * Two layers, each with its own settings:
 * - `connect()` runs `createServer` in-process with in-memory dependencies
 *   (`withInMemory*`).
 * - `stdioTransport()` / `spawn()` launch the real `src/index.ts`, configured
 *   through its environment (`withBuildLogDir`, `withoutBuildLogDir`, `withEnv`).
 */
export function testServer(t: test.TestContext): TestServerBuilder {
  return new TestServerBuilder(t);
}

export class TestServerBuilder {
  readonly #t: test.TestContext;
  #buildLogs: Record<string, string> = {};
  // Defaults satisfy index.ts's startup checks.
  #env: NodeJS.ProcessEnv = { ...process.env, BUILD_LOG_DIR: tmpdir() };

  constructor(t: test.TestContext) {
    this.#t = t;
  }

  /** `connect()` only: build logs keyed by build ID. */
  withInMemoryBuildLogs(logs: Record<string, string>): this {
    this.#buildLogs = logs;
    return this;
  }

  /** Spawned server only: sets, or with `undefined` removes, a variable. */
  withEnv(name: string, value: string | undefined): this {
    if (value === undefined) delete this.#env[name];
    else this.#env[name] = value;
    return this;
  }

  /** Spawned server only: the directory it reads build logs from. */
  withBuildLogDir(dir: string): this {
    return this.withEnv("BUILD_LOG_DIR", dir);
  }

  /** Spawned server only: starts it with no build log directory configured. */
  withoutBuildLogDir(): this {
    return this.withEnv("BUILD_LOG_DIR", undefined);
  }

  async connect(options?: ClientOptions): Promise<Client> {
    const [clientTransport, serverTransport] =
      InMemoryTransport.createLinkedPair();
    const server = createServer({
      buildLogs: inMemoryBuildLogs(this.#buildLogs),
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

  stdioTransport(): StdioClientTransport {
    return new StdioClientTransport({
      command: process.execPath,
      args: [entry],
      env: this.#env as Record<string, string>,
    });
  }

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
