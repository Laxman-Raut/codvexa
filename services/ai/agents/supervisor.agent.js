import { plannerAgent } from "./planner.agent.js";

export const supervisorAgent = async ({
  userMessage,
  projectContext,
}) => {
  const plan = await plannerAgent({
    userMessage,
    projectContext,
  });

  return {
    status: "planned",
    userRequest: userMessage,
    plan,
  };
};