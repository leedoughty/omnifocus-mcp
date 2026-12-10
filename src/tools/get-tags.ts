import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { runJxa } from "../lib/jxa.js";
import { wrapHandler } from "../lib/wrap-handler.js";

export const schema = {};

export const handler = wrapHandler(async (): Promise<CallToolResult> => {
  const jxa = `
    function run() {
      const app = Application('OmniFocus');
      const doc = app.defaultDocument();
      // Bulk fetch: one Apple Event for all names, not one per tag.
      return JSON.stringify(doc.flattenedTags.name());
    }
  `;

  const raw = await runJxa(jxa);
  const tags = JSON.parse(raw) as string[];

  const summary = tags.map((t) => `- ${t}`).join("\n");

  return {
    content: [{ type: "text", text: summary || "No tags found." }],
  };
});
