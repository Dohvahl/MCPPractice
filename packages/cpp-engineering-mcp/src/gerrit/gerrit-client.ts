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
  getReview(changeId: string): Promise<GerritReview>;
}

const reviewCommentSchema = z.object({
  id: z.string(),
  file: z
    .string()
    .describe("File path; /PATCHSET_LEVEL for change-wide comments, /COMMIT_MSG for the commit message"),
  line: z.number().int().optional().describe("Absent for file-level and change-wide comments"),
  author: z.string(),
  message: z.string(),
  unresolved: z.boolean(),
  patchSet: z.number().int(),
  inReplyTo: z.string().optional().describe("id of the comment this replies to; follow to rebuild threads"),
  updated: z.string().describe("ISO 8601, UTC"),
});

const reviewMessageSchema = z.object({
  id: z.string(),
  author: z.string().describe("\"Gerrit\" for messages the server generated"),
  message: z.string().describe("Top-level review message, including vote summaries"),
  patchSet: z.number().int().optional(),
  date: z.string().describe("ISO 8601, UTC"),
});

// Also the MCP output schema.
export const gerritReviewSchema = z.object({
  comments: z.array(reviewCommentSchema).describe("Inline and change-wide comments"),
  messages: z.array(reviewMessageSchema).describe("Change messages, oldest first"),
});

export type GerritReview = z.infer<typeof gerritReviewSchema>;

// Subsets of Gerrit's REST entities that we read. Not validated: Gerrit is a
// configured, authenticated service; its text fields are still untrusted.
interface AccountInfo {
  _account_id: number;
  name?: string;
  username?: string;
}

interface CommentInfo {
  id: string;
  line?: number;
  message?: string;
  updated: string;
  author?: AccountInfo;
  patch_set: number;
  unresolved?: boolean;
  in_reply_to?: string;
}

interface ChangeMessageInfo {
  id: string;
  author?: AccountInfo;
  date: string;
  message: string;
  _revision_number?: number;
}

interface ChangeInfo {
  project: string;
  branch: string;
  change_id: string;
  subject: string;
  status: GerritChange["status"];
  updated: string;
  _number: number;
  owner: AccountInfo;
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
    const info = await this.#get<ChangeInfo>(
      changePath(changeId) +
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
      owner: accountName(info.owner),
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

  async getReview(changeId: string): Promise<GerritReview> {
    const path = changePath(changeId);
    const what = `Change ${changeId}`;
    const [commentsByFile, messages] = await Promise.all([
      this.#get<Record<string, CommentInfo[]>>(`${path}/comments`, what),
      this.#get<ChangeMessageInfo[]>(`${path}/messages`, what),
    ]);
    return {
      comments: Object.entries(commentsByFile).flatMap(([file, comments]) =>
        comments.map((c) => ({
          id: c.id,
          file,
          ...(c.line !== undefined ? { line: c.line } : {}),
          author: c.author ? accountName(c.author) : "Gerrit",
          message: c.message ?? "",
          unresolved: c.unresolved ?? false,
          patchSet: c.patch_set,
          ...(c.in_reply_to !== undefined ? { inReplyTo: c.in_reply_to } : {}),
          updated: toIsoUtc(c.updated),
        })),
      ),
      messages: messages.map((m) => ({
        id: m.id,
        author: m.author ? accountName(m.author) : "Gerrit",
        message: m.message,
        ...(m._revision_number !== undefined ? { patchSet: m._revision_number } : {}),
        date: toIsoUtc(m.date),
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

/** REST path for a change. Validates first so a bad ID never reaches fetch. */
function changePath(changeId: string): string {
  if (!CHANGE_ID.test(changeId)) {
    throw new Error(`Invalid change ID: ${JSON.stringify(changeId)}`);
  }
  return `changes/${encodeURIComponent(changeId)}`;
}

function accountName(account: AccountInfo): string {
  return account.name ?? account.username ?? `account ${account._account_id}`;
}

// Gerrit timestamps are UTC as "2026-11-26 18:05:42.123000000".
function toIsoUtc(timestamp: string): string {
  return new Date(`${timestamp.slice(0, 23).replace(" ", "T")}Z`).toISOString();
}
