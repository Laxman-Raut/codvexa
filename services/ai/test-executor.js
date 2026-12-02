import { createExecutorAgent } from "./agents/executor.agent.js";

const executor = createExecutorAgent({
  projectId: "test-project",
  userId: "test-user",
  sessionCookie: "",
  projectContext: "",
});

console.log("Executor graph compiled successfully");