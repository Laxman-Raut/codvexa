import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import test from "node:test";
import { startSseHeartbeat } from "./utils/sseHeartbeat.js";

const wait = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));

class MockResponse extends EventEmitter {
  writableEnded = false;
  destroyed = false;
  writes = [];

  write(chunk) {
    if (this.writableEnded || this.destroyed) {
      throw new Error("write attempted after response closed");
    }
    this.writes.push(chunk);
    return true;
  }
}

test("heartbeats continue during a delayed LLM await and stop on completion", async () => {
  const res = new MockResponse();
  const stop = startSseHeartbeat(res, { intervalMs: 10 });

  const delayedLlmInvoke = () => wait(70);
  await delayedLlmInvoke();

  assert.ok(res.writes.length >= 3);
  assert.ok(res.writes.every((chunk) => chunk === ": keepalive\n\n"));

  stop();
  const writesAtCompletion = res.writes.length;
  await wait(30);
  assert.equal(res.writes.length, writesAtCompletion);
});

test("heartbeat timer stops when the response closes or the request is aborted", async (t) => {
  await t.test("response close", async () => {
    const res = new MockResponse();
    startSseHeartbeat(res, { intervalMs: 10 });
    await wait(25);
    res.emit("close");
    const writesAtClose = res.writes.length;
    await wait(30);
    assert.equal(res.writes.length, writesAtClose);
  });

  await t.test("request cancellation", async () => {
    const res = new MockResponse();
    const controller = new AbortController();
    startSseHeartbeat(res, { intervalMs: 10, signal: controller.signal });
    await wait(25);
    controller.abort();
    const writesAtAbort = res.writes.length;
    await wait(30);
    assert.equal(res.writes.length, writesAtAbort);
  });
});

test("heartbeat does not write after the response ends or is destroyed", async (t) => {
  await t.test("ended response", async () => {
    const res = new MockResponse();
    startSseHeartbeat(res, { intervalMs: 10 });
    res.writableEnded = true;
    await wait(25);
    assert.deepEqual(res.writes, []);
  });

  await t.test("destroyed response", async () => {
    const res = new MockResponse();
    startSseHeartbeat(res, { intervalMs: 10 });
    res.destroyed = true;
    await wait(25);
    assert.deepEqual(res.writes, []);
  });
});

test("a heartbeat write error stops the timer and notifies the controller", async () => {
  const res = new MockResponse();
  const writeError = new Error("socket closed");
  const observedErrors = [];
  res.write = () => {
    throw writeError;
  };

  startSseHeartbeat(res, {
    intervalMs: 10,
    onWriteError: (error) => observedErrors.push(error),
  });
  await wait(25);

  assert.deepEqual(observedErrors, [writeError]);
});
