export const SSE_HEARTBEAT_INTERVAL_MS = 10_000;
const SSE_HEARTBEAT = ": keepalive\n\n";

export const startSseHeartbeat = (
  res,
  { signal, onWriteError, intervalMs = SSE_HEARTBEAT_INTERVAL_MS } = {},
) => {
  let stopped = false;
  let timer;

  const stop = () => {
    if (stopped) return;
    stopped = true;
    clearInterval(timer);
    res.off("close", stop);
    signal?.removeEventListener("abort", stop);
  };

  if (res.writableEnded || res.destroyed || signal?.aborted) {
    stopped = true;
    return stop;
  }

  const writeHeartbeat = () => {
    if (stopped) return;
    if (res.writableEnded || res.destroyed || signal?.aborted) {
      stop();
      return;
    }

    try {
      res.write(SSE_HEARTBEAT);
    } catch (error) {
      stop();
      onWriteError?.(error);
    }
  };

  res.once("close", stop);
  signal?.addEventListener("abort", stop, { once: true });
  timer = setInterval(writeHeartbeat, intervalMs);
  timer.unref?.();

  return stop;
};
