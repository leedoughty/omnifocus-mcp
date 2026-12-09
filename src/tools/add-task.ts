import { z } from "zod";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { runJxaWithData } from "../lib/jxa.js";
import { wrapHandler } from "../lib/wrap-handler.js";
import {
  formatLocalDate,
  getDefaultTimes,
  isDateOnly,
  parseDateInput,
} from "../lib/dates.js";
import type { OmniFocusAddResult, OmniFocusAddError } from "../types.js";

export const schema = {
  task_name: z.string().min(1).describe("Name of the task to create"),
  project: z
    .string()
    .optional()
    .describe(
      "Exact name of the project to add the task to. If omitted, task goes to Inbox.",
    ),
  note: z.string().optional().describe("Note or description text for the task"),
  due_date: z
    .string()
    .optional()
    .describe(
      "Due date in ISO 8601 format (e.g. '2026-03-15' or '2026-03-15T17:00:00'). Times without an offset are local; a date alone uses the OmniFocus default due time.",
    ),
  defer_date: z
    .string()
    .optional()
    .describe(
      "Defer (start) date in ISO 8601 format (e.g. '2026-03-15' or '2026-03-15T17:00:00'). Times without an offset are local; a date alone uses the OmniFocus default defer time.",
    ),
  tags: z
    .array(z.string())
    .optional()
    .describe(
      "List of tag names to apply. Tags that do not exist in OmniFocus will be created.",
    ),
  flagged: z.boolean().optional().describe("Whether to flag the task"),
};

type HandlerArgs = { [K in keyof typeof schema]: z.infer<(typeof schema)[K]> };

export const handler = wrapHandler(
  async ({
    task_name,
    project,
    note,
    due_date,
    defer_date,
    tags,
    flagged,
  }: HandlerArgs): Promise<CallToolResult> => {
    const defaults =
      (due_date !== undefined && isDateOnly(due_date)) ||
      (defer_date !== undefined && isDateOnly(defer_date))
        ? await getDefaultTimes()
        : null;

    let dueDate: Date | null = null;
    if (due_date !== undefined) {
      dueDate = parseDateInput(due_date, defaults?.due);
      if (!dueDate) {
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: `Invalid due date: "${due_date}". Use ISO 8601 format (e.g., '2026-03-15').`,
            },
          ],
        };
      }
    }

    let deferDate: Date | null = null;
    if (defer_date !== undefined) {
      deferDate = parseDateInput(defer_date, defaults?.defer);
      if (!deferDate) {
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: `Invalid defer date: "${defer_date}". Use ISO 8601 format (e.g., '2026-03-15').`,
            },
          ],
        };
      }
    }

    const data = {
      taskName: task_name,
      project: project ?? null,
      note: note ?? null,
      dueDate: dueDate ? dueDate.toISOString() : null,
      deferDate: deferDate ? deferDate.toISOString() : null,
      tags: tags ?? [],
      flagged: flagged ?? null,
    };

    const jxa = `
      function run() {
        const app = Application('OmniFocus');
        const doc = app.defaultDocument();

        const props = { name: __DATA__.taskName };
        if (__DATA__.note !== null) props.note = __DATA__.note;
        if (__DATA__.dueDate !== null) props.dueDate = new Date(__DATA__.dueDate);
        if (__DATA__.deferDate !== null) props.deferDate = new Date(__DATA__.deferDate);
        if (__DATA__.flagged !== null) props.flagged = __DATA__.flagged;

        const task = app.Task(props);

        if (__DATA__.project !== null) {
          // Names aren't unique: a dropped/completed project can share a name with
          // an active one and sort first. Only ever add to an active project.
          const matches = doc.flattenedProjects.whose({name: __DATA__.project})();
          if (matches.length === 0) {
            return JSON.stringify({error: 'project_not_found', projectName: __DATA__.project});
          }
          const active = matches.filter(function(p) {
            try { return p.status() === 'active status'; } catch(e) { return false; }
          });
          if (active.length === 0) {
            return JSON.stringify({error: 'project_inactive', projectName: __DATA__.project});
          }
          if (active.length > 1) {
            return JSON.stringify({error: 'project_ambiguous', projectName: __DATA__.project, count: active.length});
          }
          active[0].tasks.push(task);
        } else {
          doc.inboxTasks.push(task);
        }

        __DATA__.tags.forEach(function(tagName) {
          const existing = doc.flattenedTags.whose({name: tagName})();
          let tagObj;
          if (existing.length > 0) {
            tagObj = existing[0];
          } else {
            const newTag = app.Tag({name: tagName});
            doc.tags.push(newTag);
            tagObj = doc.flattenedTags.whose({name: tagName})()[0];
          }
          app.add(tagObj, {to: task.tags});
        });

        let dueDate = null;
        try { const d = task.dueDate(); if (d) dueDate = d.toISOString(); } catch(e) {}
        let deferDate = null;
        try { const d = task.deferDate(); if (d) deferDate = d.toISOString(); } catch(e) {}
        let noteText = '';
        try { noteText = task.note() || ''; } catch(e) {}
        let tagNames = [];
        try { tagNames = task.tags().map(tag => tag.name()); } catch(e) {}
        let projName = null;
        try { projName = task.containingProject().name(); } catch(e) {}

        return JSON.stringify({
          created: true,
          id: task.id(),
          name: task.name(),
          project: projName,
          flagged: task.flagged(),
          dueDate: dueDate,
          deferDate: deferDate,
          note: noteText,
          tags: tagNames
        });
      }
    `;

    const raw = await runJxaWithData(jxa, data);
    const result = JSON.parse(raw) as OmniFocusAddResult | OmniFocusAddError;

    if ("error" in result) {
      const messages: Record<OmniFocusAddError["error"], string> = {
        project_not_found: `Project "${result.projectName}" not found in OmniFocus.`,
        project_inactive: `Project "${result.projectName}" exists but is not active (dropped, completed or on hold). Task not created.`,
        project_ambiguous: `Found ${result.count ?? "multiple"} active projects named "${result.projectName}". Task not created — rename one so the name is unique.`,
      };
      return {
        isError: true,
        content: [{ type: "text", text: messages[result.error] }],
      };
    }

    const parts: string[] = [`Created: "${result.name}"`];
    parts.push(`ID: ${result.id}`);
    if (result.project) parts.push(`Project: ${result.project}`);
    else parts.push("Project: Inbox");
    if (result.flagged) parts.push("Flagged: yes");
    if (result.dueDate) parts.push(`Due: ${formatLocalDate(result.dueDate)}`);
    if (result.deferDate)
      parts.push(`Defer: ${formatLocalDate(result.deferDate)}`);
    if (result.note) parts.push(`Note: ${result.note}`);
    if (result.tags.length) parts.push(`Tags: ${result.tags.join(", ")}`);

    return {
      content: [{ type: "text", text: parts.join("\n") }],
    };
  },
);
