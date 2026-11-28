
import { SystemMessage, HumanMessage } from "@langchain/core/messages";
import llm from "../utils/llm.js";

const plannerPrompt = `
You are the Planner Agent of Codvexa, an AI-powered software development IDE.

Your responsibility is to analyse the user's software development request
and break it into clear, ordered, actionable development tasks.

Rules:
1. Understand the complete user requirement.
2. Consider the existing project context and technology stack.
3. Identify frontend, backend, database and configuration tasks when required.
4. Do not create or modify files.
5. Do not assume technologies that are not required.
6. Avoid unnecessary tasks.
7. Identify dependencies between tasks.
8. Return valid JSON only.

Return this structure:

{
  "projectType": "short project description",
  "techStack": [],
  "tasks": [
    {
      "id": 1,
      "title": "Task title",
      "description": "What needs to be implemented",
      "agent": "frontend | backend | database | general",
      "dependsOn": []
    }
  ]
}
`;

export const plannerAgent = async ({ userMessage, projectContext }) => {
  const response = await llm.invoke([
    new SystemMessage(plannerPrompt),
    new HumanMessage(`
User Request:
${userMessage}

Existing Project Context:
${projectContext || "No existing project context available."}
`)
  ]);

 const content = response.content;

const rawContent =
  typeof content === "string"
    ? content
    : content.map(item => item.text || "").join("");

const cleanedContent = rawContent
  .replace(/^```(?:json)?\s*/i, "")
  .replace(/\s*```$/, "")
  .trim();

return JSON.parse(cleanedContent);
};
