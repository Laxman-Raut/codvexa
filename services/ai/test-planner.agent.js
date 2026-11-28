
import { plannerAgent } from "./agents/planner.agent.js";

const result = await plannerAgent({
  userMessage: "Build a school management system with student, teacher and admin dashboards.",
  projectContext: "New project. No existing files."
});

console.log("PLANNER RESULT:");
console.log(JSON.stringify(result, null, 2));
