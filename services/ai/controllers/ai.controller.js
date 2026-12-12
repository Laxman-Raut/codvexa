import { AIMessage, HumanMessage } from "@langchain/core/messages";
import { graph } from "../graph/graph.js";
import { buildProjectContext } from "../utils/projectContext.js";
import { supervisorAgent } from "../agents/supervisor.agent.js";
import { startSseHeartbeat } from "../utils/sseHeartbeat.js";
const MAX_HISTORY_MESSAGES = 8;
const MAX_HISTORY_CHARS = 12000;

const buildHistory = (history) => {
  if (!Array.isArray(history)) {
    return [];
  }

  const validMessages = history.filter(
    (item) =>
      typeof item?.content === "string" &&
      item.content.trim() &&
      (item.role === "user" || item.role === "assistant"),
  );
  const selected = [];
  let totalChars = 0;

  for (let index = validMessages.length - 1; index >= 0; index -= 1) {
    if (selected.length >= MAX_HISTORY_MESSAGES || totalChars >= MAX_HISTORY_CHARS) break;

    const item = validMessages[index];
    const content = item.content.slice(0, Math.min(6000, MAX_HISTORY_CHARS - totalChars));
    if (!content.trim()) continue;

    totalChars += content.length;
    selected.unshift(
      item.role === "user" ? new HumanMessage(content) : new AIMessage(content),
    );
  }

  return selected;
};

const sendEvent = (res, type, data) => {
  if (res.writableEnded || res.destroyed) {
    return false;
  }
  try {
    res.write(`event:${type}\n`);
    res.write(`data:${JSON.stringify(data || {})}\n\n`);
    return true;
  } catch (error) {
    console.error(`SSE error:${error}`);
    return false;
  }
};

const getErrorMessage = (error) => {
  if (error?.name === "GraphRecursionError") {
    return "The AI took too many steps. Try a smaller request.";
  }
  if (error?.status === 429) {
    return "Rate limit reached. Please try again in a moment.";
  }
  if (error?.status === 401 || error?.status === 403) {
    return "AI provider authentication failed. Check your API key.";
  }
  if (error?.status === 400) {
    return error?.error?.message || error?.message || "The AI provider rejected the request.";
  }
  return error?.message || "Something went wrong";
};

const AGENT_ROLES = {
  supervisor: "Manager",
  planner: "Planner",
  executor: "Coder",
};

const describeToolActivity = (toolName, args = {}) => {
  const target = args?.name || args?.fileId || "";
  switch (toolName) {
    case "get_tree":
      return { task: "Inspecting project tree", message: "Scanning workspace structure..." };
    case "get_file":
      return { task: "Reading file", message: target ? `Inspecting ${target}...` : "Reading project file..." };
    case "create_folder":
      return { task: "Creating folder", message: target ? `Creating folder ${target}...` : "Creating folder..." };
    case "create_file":
      return { task: "Writing new file", message: target ? `Creating ${target}...` : "Creating file..." };
    case "update_file":
      return { task: "Editing file", message: target ? `Updating ${target}...` : "Updating file..." };
    case "delete_file":
      return { task: "Deleting file", message: target ? `Removing ${target}...` : "Removing file..." };
    case "install_dependencies":
      return { task: "Installing packages", message: "Installing npm dependencies in terminal workspace..." };
    default:
      return { task: `Running ${toolName}`, message: `Executing ${toolName}...` };
  }
};

export const chat = async (req, res) => {
  let disconnected = false;
  let activeAgent = "supervisor";
  let stopHeartbeat = () => {};
  let onResponseClose;
  let onRequestAborted;
  const controller = new AbortController();

  const endResponseIfOpen = () => {
    if (!res.writableEnded && !res.destroyed) {
      res.end();
    }
  };

  try {
    const { projectId, message, history = [], editorContext } = req.body || {};
    const userId = req.headers["x-user-id"];

    if (!userId) {
      return res.status(401).json({
        message: "user id is not found",
      });
    }

    if (!projectId || typeof projectId !== "string" || !projectId.trim() || projectId === "true") {
      return res.status(400).json({
        message: "Valid project id is required",
      });
    }

    if (typeof message !== "string" || !message.trim()) {
      return res.status(400).json({
        message: "message is not found",
      });
    }

    res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
    res.setHeader("Cache-Control", "no-cache, no-transform");
    res.setHeader("Connection", "keep-alive");
    res.setHeader("x-Accel-Buffering", "no");

    const handleDisconnect = () => {
      if (disconnected) return;
      disconnected = true;
      stopHeartbeat();
      if (!controller.signal.aborted) {
        controller.abort();
      }
      console.log("ai client disconnected");
    };

    onResponseClose = () => {
      stopHeartbeat();
      if (!res.writableFinished) {
        handleDisconnect();
      }
    };
    onRequestAborted = handleDisconnect;
    res.once("close", onResponseClose);
    req.once("aborted", onRequestAborted);

    res.flushHeaders?.();
    stopHeartbeat = startSseHeartbeat(res, {
      signal: controller.signal,
      onWriteError: handleDisconnect,
    });

    const trimmedMessage = message.trim();

    sendEvent(res, "start", {
      _success: true,
      message: "AI started",
      timestamp: Date.now(),
    });

    sendEvent(res, "agent_handoff", {
      id: "handoff-user-supervisor",
      from: "user",
      to: "supervisor",
      action: "request",
      label: "Submitted task request",
      summary: trimmedMessage.slice(0, 140),
      status: "delivered",
      timestamp: Date.now(),
    });

    activeAgent = "supervisor";
    sendEvent(res, "agent_status", {
      agent: "supervisor",
      role: AGENT_ROLES.supervisor,
      status: "working",
      task: "Collecting workspace context",
      message: "Inspecting active editor state and project tree...",
      timestamp: Date.now(),
    });

    const projectContext = await buildProjectContext({
      projectId: projectId.trim(),
      userId,
      editorContext,
      message: trimmedMessage,
    });

    if (disconnected || res.writableEnded || res.destroyed || controller.signal.aborted) {
      return endResponseIfOpen();
    }

    const supervisorResult = await supervisorAgent({
      userMessage: trimmedMessage,
      projectContext,
      signal: controller.signal,
      onEvent: (type, data) => {
        if (disconnected || res.writableEnded || res.destroyed) return;
        if (type === "agent_status" && data?.status === "working" && data?.agent) {
          activeAgent = data.agent;
        }
        sendEvent(res, type, data);
      },
    });

    if (disconnected || res.writableEnded || res.destroyed || controller.signal.aborted) {
      return endResponseIfOpen();
    }

    const planTasks = Array.isArray(supervisorResult?.plan?.tasks)
      ? supervisorResult.plan.tasks
      : [];

    sendEvent(res, "agent_handoff", {
      id: "handoff-supervisor-executor",
      from: "supervisor",
      to: "executor",
      action: "assign",
      label: "Assigned coding tasks",
      summary:
        planTasks.length > 0
          ? `Assigned ${planTasks.length} task${planTasks.length === 1 ? "" : "s"} to Executor (Coder)`
          : "Assigned request to Executor (Coder)",
      payload: {
        taskCount: planTasks.length,
        tasks: planTasks.map((t) => ({
          id: t.id,
          title: t.title,
          domain: t.agent,
        })),
      },
      status: "delivered",
      timestamp: Date.now(),
    });

    sendEvent(res, "agent_status", {
      agent: "supervisor",
      role: AGENT_ROLES.supervisor,
      status: "waiting",
      task: "Supervising execution",
      message: "Monitoring Executor Agent as it implements the plan...",
      timestamp: Date.now(),
    });

    activeAgent = "executor";
    sendEvent(res, "agent_status", {
      agent: "executor",
      role: AGENT_ROLES.executor,
      status: "working",
      task: planTasks[0]?.title || "Implementing tasks",
      message:
        planTasks.length > 0
          ? `Executing ${planTasks.length} planned task${planTasks.length === 1 ? "" : "s"}...`
          : "Analyzing workspace and writing code...",
      timestamp: Date.now(),
    });

    const graphData = graph({
      projectId: projectId.trim(),
      userId,
      sessionCookie: req.headers.cookie || "",
      projectContext,
      executionPlan: supervisorResult?.plan,
    });

    const messages = buildHistory(history);
    messages.push(new HumanMessage(trimmedMessage));

    const stream = await graphData.stream(
      {
        messages,
      },
      {
        streamMode: "updates",
        recursionLimit: 40,
        signal: controller.signal,
      },
    );

    let finalMessage = "";
    let executorActionCount = 0;
    const touchedItems = [];

    for await (const chunk of stream) {
      if (disconnected || res.writableEnded || res.destroyed) break;

      if (chunk?.agent) {
        const agentMessages = chunk.agent?.messages || [];
        const last = agentMessages[agentMessages.length - 1];
        if (!last) {
          continue;
        }
        if (Array.isArray(last.tool_calls) && last.tool_calls?.length) {
          const firstCall = last.tool_calls[0];
          const activity = describeToolActivity(firstCall.name, firstCall.args || {});
          sendEvent(res, "agent_status", {
            agent: "executor",
            role: AGENT_ROLES.executor,
            status: "working",
            task: activity.task,
            message: activity.message,
            timestamp: Date.now(),
          });

          for (const call of last.tool_calls) {
            sendEvent(res, "tool_start", {
              agent: "executor",
              tool: call.name,
              args: call.args || {},
              timestamp: Date.now(),
            });
            continue;
          }
        }
        let content = "";
        if (typeof last.content == "string") {
          content = last.content;
        } else if (Array.isArray(last.content)) {
          content = last.content
            .filter((item) => item.type == "text")
            .map((item) => item.text)
            .join("");
        }
        if (content) {
          finalMessage = content;
          sendEvent(res, "message", { content, agent: "executor" });
        }
      }
      if (chunk.tools) {
        const toolMessages = chunk.tools?.messages || [];
        for (const toolMessage of toolMessages) {
          let result = null;

          try {
            result =
              typeof toolMessage.content == "string"
                ? JSON.parse(toolMessage.content)
                : toolMessage.content;
          } catch (error) {
            result = null;
          }

          if (result?.success === false) {
            sendEvent(res, "tool_error", {
              agent: "executor",
              tool: toolMessage.name,
              error: result.error || "Tool failed",
              timestamp: Date.now(),
            });
            continue;
          }

          if (result?.operation) {
            executorActionCount += 1;
            const changedName = result.file?.name || result.folder?.name;
            if (changedName && !touchedItems.includes(changedName)) {
              touchedItems.push(changedName);
            }
            sendEvent(res, result.operation, {
              ...result,
              agent: "executor",
              timestamp: Date.now(),
            });
            continue;
          }

          sendEvent(res, "tool_result", {
            agent: "executor",
            tool: toolMessage.name,
            content:
              typeof toolMessage.content == "string"
                ? toolMessage.content
                : JSON.stringify(toolMessage.content),
            timestamp: Date.now(),
          });
        }
      }
    }

    if (!disconnected && !res.writableEnded && !res.destroyed && !controller.signal.aborted) {
      const changeSummary =
        touchedItems.length > 0
          ? `${touchedItems.length} workspace item${touchedItems.length === 1 ? "" : "s"} (${touchedItems.slice(0, 3).join(", ")}${touchedItems.length > 3 ? "…" : ""})`
          : "Completed response";

      sendEvent(res, "agent_status", {
        agent: "executor",
        role: AGENT_ROLES.executor,
        status: "completed",
        task: "Coding complete",
        message: touchedItems.length > 0 ? `Delivered ${changeSummary}` : "Finished execution",
        timestamp: Date.now(),
      });

      sendEvent(res, "agent_handoff", {
        id: "handoff-executor-supervisor",
        from: "executor",
        to: "supervisor",
        action: "deliver",
        label: "Delivered implementation",
        summary:
          touchedItems.length > 0
            ? `Delivered ${changeSummary}`
            : "Delivered completed response to Supervisor",
        payload: {
          actionCount: executorActionCount,
          touchedItems,
        },
        status: "delivered",
        timestamp: Date.now(),
      });

      activeAgent = "supervisor";
      sendEvent(res, "agent_status", {
        agent: "supervisor",
        role: AGENT_ROLES.supervisor,
        status: "working",
        task: "Verifying deliverables",
        message: "Reviewing Executor output and preparing final delivery...",
        timestamp: Date.now(),
      });

      sendEvent(res, "agent_status", {
        agent: "supervisor",
        role: AGENT_ROLES.supervisor,
        status: "completed",
        task: "Delivery complete",
        message: "Verified and delivered final result to user",
        timestamp: Date.now(),
      });

      sendEvent(res, "agent_handoff", {
        id: "handoff-supervisor-user",
        from: "supervisor",
        to: "user",
        action: "deliver",
        label: "Delivered final result",
        summary:
          touchedItems.length > 0
            ? `Completed with ${touchedItems.length} workspace update${touchedItems.length === 1 ? "" : "s"}`
            : "Final response delivered",
        status: "delivered",
        timestamp: Date.now(),
      });

      sendEvent(res, "done", {
        success: true,
        message: finalMessage,
        timestamp: Date.now(),
      });
    }
    return endResponseIfOpen();
  } catch (error) {
    // Client left on purpose, nothing to send
    if (disconnected || controller.signal.aborted || res.destroyed || error?.name === "AbortError") {
      return endResponseIfOpen();
    }

    console.error("chat error:", error);

    const errorMessage = getErrorMessage(error);

    if (res.headersSent) {
      sendEvent(res, "agent_status", {
        agent: activeAgent,
        role: AGENT_ROLES[activeAgent] || "Agent",
        status: "error",
        task: "Execution failed",
        message: errorMessage,
        timestamp: Date.now(),
      });

      sendEvent(res, "error", {
        success: false,
        message: errorMessage,
      });
      return endResponseIfOpen();
    }

    if (!res.writableEnded && !res.destroyed) {
      return res.status(500).json({
        message: errorMessage,
      });
    }
  } finally {
    stopHeartbeat();
    if (onResponseClose) {
      res.off("close", onResponseClose);
    }
    if (onRequestAborted) {
      req.off("aborted", onRequestAborted);
    }
  }
};
