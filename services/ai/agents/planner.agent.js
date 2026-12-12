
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

const parsePlannerResponse = (rawContent, userMessage) => {
  const fencedMatch = rawContent.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = (fencedMatch ? fencedMatch[1] : rawContent).trim();

  const tryParse = (text) => {
    try {
      return JSON.parse(text);
    } catch {
      return null;
    }
  };

  let parsed = tryParse(candidate);

  if (!parsed) {
    const firstBrace = candidate.indexOf("{");
    const lastBrace = candidate.lastIndexOf("}");
    if (firstBrace !== -1 && lastBrace > firstBrace) {
      parsed = tryParse(candidate.slice(firstBrace, lastBrace + 1));
    }
  }

  if (!parsed || typeof parsed !== "object") {
    return {
      projectType: "Project Request",
      techStack: [],
      tasks: [
        {
          id: 1,
          title: "Handle user request",
          description: userMessage,
          agent: "general",
          dependsOn: [],
        },
      ],
    };
  }

  const tasks = Array.isArray(parsed.tasks)
    ? parsed.tasks.map((task, idx) => ({
        id: task?.id ?? idx + 1,
        title: typeof task?.title === "string" && task.title.trim() ? task.title.trim() : `Task ${idx + 1}`,
        description: typeof task?.description === "string" ? task.description : "",
        agent: typeof task?.agent === "string" && task.agent.trim() ? task.agent.trim() : "general",
        dependsOn: Array.isArray(task?.dependsOn) ? task.dependsOn : [],
      }))
    : [];

  return {
    projectType:
      typeof parsed.projectType === "string" && parsed.projectType.trim()
        ? parsed.projectType.trim()
        : "Project Task",
    techStack: Array.isArray(parsed.techStack)
      ? parsed.techStack.filter((item) => typeof item === "string" && item.trim())
      : [],
    tasks,
  };
};

export const plannerAgent = async ({ userMessage, projectContext, signal }) => {
  const response = await llm.invoke(
    [
      new SystemMessage(plannerPrompt),
      new HumanMessage(`
User Request:
${userMessage}

Existing Project Context:
${projectContext || "No existing project context available."}
`),
    ],
    signal ? { signal } : undefined
  );

  const content = response.content;

  const rawContent =
    typeof content === "string"
      ? content
      : Array.isArray(content)
        ? content.map((item) => item?.text || "").join("")
        : "";

  return parsePlannerResponse(rawContent, userMessage);
};
