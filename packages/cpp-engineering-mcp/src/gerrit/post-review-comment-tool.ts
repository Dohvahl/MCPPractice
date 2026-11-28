import type { McpServer } from "@modelcontextprotocol/server";
import * as z from "zod";
import type { GerritChanges } from "./gerrit-client.ts";

// Gerrit's default change.commentSizeLimit is 16 KiB.
const MAX_MESSAGE = 16_000;

export function registerPostReviewComment(server: McpServer, gerrit: GerritChanges): void {
  server.registerTool(
    "post_review_comment",
    {
      title: "Post a Gerrit review comment",
      description:
        "Post a change-level review message on the current patch set of a Gerrit change, for humans to read. " +
        "It never votes, approves, or submits. Messages are tagged as automated.",
      inputSchema: z.object({
        changeId: z
          .string()
          .describe("Change number (e.g. 1), project~number (e.g. sandbox~1), or Change-Id (I + 40 hex)"),
        message: z.string().min(1).max(MAX_MESSAGE).describe("Markdown message body"),
      }),
      outputSchema: z.object({ changeId: z.string() }),
      // Writes, but only adds a message: nothing is overwritten or removed.
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    async ({ changeId, message }) => {
      try {
        await gerrit.postReviewComment(changeId, message);
      } catch (error) {
        return {
          isError: true,
          content: [{ type: "text", text: (error as Error).message }],
        };
      }
      return {
        content: [{ type: "text", text: `Posted a review message on change ${changeId}` }],
        structuredContent: { changeId },
      };
    },
  );
}
