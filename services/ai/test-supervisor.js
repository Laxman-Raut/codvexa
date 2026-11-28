
import { supervisorAgent } from "./agents/supervisor.agent.js";

const result = await supervisorAgent({
  userMessage: "Build a school management system with student, teacher and admin dashboards.",
  projectContext: "New project. No existing files.",
});

console.log("SUPERVISOR RESULT:");
console.log(JSON.stringify(result, null, 2));
