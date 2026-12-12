import { plannerAgent } from "./planner.agent.js";

const emitEvent = (onEvent, type, payload = {}) => {
  if (typeof onEvent !== "function") return;
  onEvent(type, {
    ...payload,
    timestamp: Date.now(),
  });
};

export const supervisorAgent = async ({
  userMessage,
  projectContext,
  onEvent,
  signal,
}) => {
  emitEvent(onEvent, "agent_status", {
    agent: "supervisor",
    role: "Manager",
    status: "working",
    task: "Delegating planning",
    message: "Reviewing request and assigning planning task to Planner Agent...",
  });

  emitEvent(onEvent, "agent_handoff", {
    id: "handoff-supervisor-planner",
    from: "supervisor",
    to: "planner",
    action: "assign",
    label: "Assigned planning task",
    summary: "Analyze project context and break down ordered implementation tasks",
    status: "delivered",
  });

  emitEvent(onEvent, "agent_status", {
    agent: "supervisor",
    role: "Manager",
    status: "waiting",
    task: "Awaiting execution plan",
    message: "Waiting for Planner Agent to deliver task breakdown...",
  });

  emitEvent(onEvent, "agent_status", {
    agent: "planner",
    role: "Planner",
    status: "working",
    task: "Designing task plan",
    message: "Analyzing requirements, tech stack, and task dependencies...",
  });

  const plan = await plannerAgent({
    userMessage,
    projectContext,
    signal,
  });

  const tasks = Array.isArray(plan?.tasks) ? plan.tasks : [];
  const techStack = Array.isArray(plan?.techStack) ? plan.techStack : [];
  const projectType = plan?.projectType || "Project Plan";

  emitEvent(onEvent, "agent_status", {
    agent: "planner",
    role: "Planner",
    status: "completed",
    task: projectType,
    message: `Planned ${tasks.length} task${tasks.length === 1 ? "" : "s"}`,
  });

  emitEvent(onEvent, "plan_created", {
    agent: "planner",
    projectType,
    techStack,
    tasks,
  });

  emitEvent(onEvent, "agent_handoff", {
    id: "handoff-planner-supervisor",
    from: "planner",
    to: "supervisor",
    action: "deliver",
    label: "Delivered execution plan",
    summary: `${tasks.length} task${tasks.length === 1 ? "" : "s"} • ${projectType}`,
    payload: {
      projectType,
      techStack,
      taskCount: tasks.length,
    },
    status: "delivered",
  });

  emitEvent(onEvent, "agent_status", {
    agent: "supervisor",
    role: "Manager",
    status: "working",
    task: "Preparing task assignment",
    message: `Reviewing ${tasks.length} planned task${tasks.length === 1 ? "" : "s"} for Executor Agent...`,
  });

  const assignments = tasks.map((task, idx) => ({
    taskId: task?.id ?? idx + 1,
    title: task?.title || `Task ${idx + 1}`,
    domain: task?.agent || "general",
    assignedBy: "supervisor",
    assignedTo: "executor",
    dependsOn: Array.isArray(task?.dependsOn) ? task.dependsOn : [],
  }));

  return {
    status: "planned",
    userRequest: userMessage,
    plan,
    assignments,
  };
};