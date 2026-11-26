import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { createInterface } from "node:readline";
import * as z from "zod";

// Also the MCP output schema.
export const codeSearchResultSchema = z.object({
  matches: z.array(
    z.object({
      file: z.string().describe("Path relative to the repository root"),
      line: z.number().int().describe("1-based line number"),
      text: z.string().describe("The matching line, cut at 200 characters"),
    }),
  ),
  truncated: z.boolean().describe("true when more matches exist than were returned"),
});

export type CodeSearchResult = z.infer<typeof codeSearchResultSchema>;

export interface CodeSearchQuery {
  query: string;
  /** Treat `query` as an extended regex. Default: fixed string. */
  regex?: boolean | undefined;
  /** Git pathspec relative to the repo root, e.g. `src/*.cpp`. */
  path?: string | undefined;
  /** Default 50. */
  maxResults?: number | undefined;
}

/** Text search over a codebase. `GitCodeSearch` is the real implementation. */
export interface CodeSearch {
  search(query: CodeSearchQuery): Promise<CodeSearchResult>;
}

const MAX_TEXT = 200;
const DEFAULT_MAX_RESULTS = 50;
const TIMEOUT_MS = 10_000;

/** Searches tracked files in one git repository with `git grep`. */
export class GitCodeSearch implements CodeSearch {
  readonly #repoDir: string;

  constructor(repoDir: string) {
    if (!isAbsolute(repoDir)) {
      throw new Error(
        `Code repository directory must be an absolute path, got ${JSON.stringify(repoDir)}`,
      );
    }
    if (!existsSync(join(repoDir, ".git"))) {
      throw new Error(`Code repository directory is not a git repository: ${repoDir}`);
    }
    this.#repoDir = repoDir;
  }

  async search({
    query,
    regex = false,
    path,
    maxResults = DEFAULT_MAX_RESULTS,
  }: CodeSearchQuery): Promise<CodeSearchResult> {
    if (path !== undefined && !isRepoRelative(path)) {
      throw new Error(`Invalid path: ${JSON.stringify(path)}`);
    }
    // Argument array, no shell. `-e` keeps a query like "--version" from being
    // read as an option; `--` ends options before the pathspec.
    const args = ["-C", this.#repoDir, "grep", "-n", "-z", "-I", "--no-color"];
    args.push(regex ? "-E" : "-F", "-e", query, "--");
    if (path !== undefined) args.push(path);

    const git = spawn("git", args, { timeout: TIMEOUT_MS });
    let stderr = "";
    git.stderr.on("data", (chunk) => (stderr += chunk));
    const exited = new Promise<number | null>((resolve, reject) => {
      git.on("error", reject);
      git.on("close", resolve);
    });

    const matches: CodeSearchResult["matches"] = [];
    let truncated = false;
    for await (const record of createInterface({ input: git.stdout })) {
      if (matches.length === maxResults) {
        // Stop reading so a broad query on a large repo stays cheap.
        truncated = true;
        git.kill();
        break;
      }
      const [file = "", line = "", text = ""] = record.split("\0");
      matches.push({
        file,
        line: Number(line),
        text: text.replace(/\r$/, "").slice(0, MAX_TEXT),
      });
    }

    const code = await exited;
    // git grep exits 1 when nothing matched; a kill after truncation is expected.
    if (!truncated && code !== 0 && code !== 1) {
      throw new Error(
        git.killed
          ? `Code search did not finish within ${TIMEOUT_MS / 1000}s`
          : `git grep failed: ${stderr.trim()}`,
      );
    }
    return { matches, truncated };
  }
}

// Rejects absolute paths, drive letters, UNC paths, ".." segments, and git
// pathspec magic (":(top)", ":/") that could widen the search.
function isRepoRelative(path: string): boolean {
  return (
    path.length > 0 &&
    !path.startsWith(":") &&
    !/^[\\/]/.test(path) &&
    !/^[A-Za-z]:/.test(path) &&
    !path.split(/[\\/]/).includes("..")
  );
}
