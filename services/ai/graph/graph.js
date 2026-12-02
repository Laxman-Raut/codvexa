
import { StateGraph, MessagesAnnotation, START } from "@langchain/langgraph";
import { createExecutorAgent } from "../agents/executor.agent.js";

export const graph = ({
  projectId,
  userId,
  sessionCookie,
  projectContext,
}) => {
  return createExecutorAgent({
    projectId,
    userId,
    sessionCookie,
    projectContext,
  });
};
