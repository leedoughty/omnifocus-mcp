import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { runJxa } from "../lib/jxa.js";
import { wrapHandler } from "../lib/wrap-handler.js";
import type { OmniFocusProject } from "../types.js";

export const schema = {};

export const handler = wrapHandler(async (): Promise<CallToolResult> => {
  const jxa = `
      function run() {
        const app = Application('OmniFocus');
        const doc = app.defaultDocument();
        // Bulk-fetch properties (one Apple Event each) and count in JS,
        // instead of a status() call and a whose() query per project.
        const projects = doc.flattenedProjects;
        const projIds = projects.id();
        const projNames = projects.name();
        const statuses = projects.status();

        const tasks = doc.flattenedTasks;
        const taskIds = tasks.id();
        const taskProjIds = tasks.containingProject.id();
        const completedArr = tasks.completed();

        const counts = {};
        for (let i = 0; i < taskIds.length; i++) {
          const pid = taskProjIds[i];
          // doc.flattenedTasks includes each project's root task, which shares
          // the project's ID; project.flattenedTasks does not count it.
          if (!pid || pid === taskIds[i] || completedArr[i]) continue;
          counts[pid] = (counts[pid] || 0) + 1;
        }

        const result = [];
        for (let i = 0; i < projIds.length; i++) {
          if (statuses[i] !== 'active status') continue;
          result.push({ name: projNames[i], taskCount: counts[projIds[i]] || 0 });
        }

        return JSON.stringify(result);
      }
    `;

  const raw = await runJxa(jxa);
  const projects = JSON.parse(raw) as OmniFocusProject[];

  const summary = projects
    .map((p) => `- ${p.name} (${p.taskCount} tasks)`)
    .join("\n");

  return {
    content: [{ type: "text", text: summary || "No active projects found." }],
  };
});
