import * as z from "zod";

export interface GerritConfig {
  /** Base URL, e.g. http://localhost:8081/ */
  url: string;
  username: string;
  /** HTTP credential token (Settings → HTTP Credentials). Never logged or returned. */
  token: string;
}

const gerritFileSchema = z.object({
  path: z.string(),
  status: z.enum(["added", "modified", "deleted", "renamed", "copied", "rewritten"]),
  linesInserted: z.number().int(),
  linesDeleted: z.number().int(),
});

// Also the MCP output schema, so the descriptions are written for the model.
export const gerritChangeSchema = z.object({
  number: z.number().int().describe("Change number"),
  project: z.string(),
  branch: z.string(),
  changeId: z.string().describe("Change-Id footer value (I + 40 hex)"),
  subject: z.string(),
  status: z.enum(["NEW", "MERGED", "ABANDONED"]),
  owner: z.string(),
  updated: z.string().describe("ISO 8601, UTC"),
  currentRevision: z.string().describe("Commit SHA of the current patch set"),
  commitMessage: z.string(),
  files: z.array(gerritFileSchema).describe("Files changed in the current patch set"),
});

export type GerritChange = z.infer<typeof gerritChangeSchema>;
export type GerritFile = z.infer<typeof gerritFileSchema>;

/** Read access to Gerrit changes. `GerritClient` is the real implementation. */
export interface GerritChanges {
  getChange(changeId: string): Promise<GerritChange>;
}

// Subset of Gerrit's ChangeInfo that we read. Not validated: Gerrit is a
// configured, authenticated service; its text fields are still untrusted.
interface ChangeInfo {
  project: string;
  branch: string;
  change_id: string;
  subject: string;
  status: GerritChange["status"];
  updated: string;
  _number: number;
  owner: { name?: string; username?: string; _account_id: number };
  current_revision: string;
  revisions: Record<
    string,
    {
      commit: { message: string };
      files?: Record<
        string,
        { status?: string; lines_inserted?: number; lines_deleted?: number }
      >;
    }
  >;
}

// Change number, project~number, or Change-Id. Anything else (notably "..",
// which fetch would normalise into a different REST path) is rejected.
const CHANGE_ID = /^(?:\d+|[^~\s]+~\d+|I[0-9a-f]{40})$/;

const FILE_STATUS: Record<string, GerritFile["status"]> = {
  A: "added",
  D: "deleted",
  R: "renamed",
  C: "copied",
  W: "rewritten",
};

const TIMEOUT_MS = 10_000;

export class GerritClient implements GerritChanges {
  readonly #baseUrl: string;
  readonly #authorization: string;

  constructor(config: GerritConfig) {
    if (!/^https?:\/\/[^/]/.test(config.url)) {
      throw new Error(
        `Gerrit URL must be an http(s) URL, got ${JSON.stringify(config.url)}`,
      );
    }
    this.#baseUrl = config.url.endsWith("/") ? config.url : `${config.url}/`;
    this.#authorization = `Basic ${Buffer.from(
      `${config.username}:${config.token}`,
    ).toString("base64")}`;
  }

  async getChange(changeId: string): Promise<GerritChange> {
    if (!CHANGE_ID.test(changeId)) {
      throw new Error(`Invalid change ID: ${JSON.stringify(changeId)}`);
    }
    const info = await this.#get<ChangeInfo>(
      `changes/${encodeURIComponent(changeId)}` +
        "?o=CURRENT_REVISION&o=CURRENT_COMMIT&o=CURRENT_FILES&o=DETAILED_ACCOUNTS",
      `Change ${changeId}`,
    );
    const revision = info.revisions[info.current_revision];
    return {
      number: info._number,
      project: info.project,
      branch: info.branch,
      changeId: info.change_id,
      subject: info.subject,
      status: info.status,
      owner:
        info.owner.name ?? info.owner.username ?? `account ${info.owner._account_id}`,
      updated: toIsoUtc(info.updated),
      currentRevision: info.current_revision,
      commitMessage: revision?.commit.message ?? "",
      files: Object.entries(revision?.files ?? {}).map(([path, file]) => ({
        path,
        status: FILE_STATUS[file.status ?? ""] ?? "modified",
        linesInserted: file.lines_inserted ?? 0,
        linesDeleted: file.lines_deleted ?? 0,
      })),
    };
  }

  /** GET an authenticated REST path. `what` names the resource in a 404 message. */
  async #get<T>(path: string, what: string): Promise<T> {
    let response: Response;
    try {
      response = await fetch(`${this.#baseUrl}a/${path}`, {
        headers: { Authorization: this.#authorization, Accept: "application/json" },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (error) {
      if ((error as Error).name === "TimeoutError") {
        throw new Error(`Gerrit at ${this.#baseUrl} did not respond within ${TIMEOUT_MS / 1000}s`);
      }
      throw new Error(`Cannot reach Gerrit at ${this.#baseUrl}`);
    }
    if (response.status === 404) throw new Error(`${what} not found`);
    if (response.status === 401 || response.status === 403) {
      throw new Error(`Gerrit rejected the credentials (HTTP ${response.status})`);
    }
    if (!response.ok) throw new Error(`Gerrit request failed (HTTP ${response.status})`);
    // Strip the anti-XSSI prefix line Gerrit puts before every JSON body.
    const text = await response.text();
    return JSON.parse(text.slice(text.indexOf("\n") + 1)) as T;
  }
}

// Gerrit timestamps are UTC as "2026-11-26 18:05:42.123000000".
function toIsoUtc(timestamp: string): string {
  return new Date(`${timestamp.slice(0, 23).replace(" ", "T")}Z`).toISOString();
}
