
import { createExecutorAgent } from "../agents/executor.agent.js";

export const graph = ({
  projectId,
  userId,
  sessionCookie,
  projectContext,
  executionPlan,
}) => {
  return createExecutorAgent({
    projectId,
    userId,
    sessionCookie,
    projectContext,
    executionPlan,
  });
};
