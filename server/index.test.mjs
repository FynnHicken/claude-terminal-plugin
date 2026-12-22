import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { handleRequest, TOOLS } from "./index.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SERVER_PATH = path.join(__dirname, "index.mjs");

test("MCP initialize and tools/list expose terminal tools", async () => {
  const initRes = await handleRequest({ jsonrpc: "2.0", id: 1, method: "initialize" });
  assert.equal(initRes.result.serverInfo.name, "claude-terminal-mcp");

  const listRes = await handleRequest({ jsonrpc: "2.0", id: 2, method: "tools/list" });
  assert.equal(listRes.result.tools.length, TOOLS.length);
  assert.ok(listRes.result.tools.some((t) => t.name === "terminal_run"));
  assert.ok(listRes.result.tools.some((t) => t.name === "terminal_list_dir"));
  assert.ok(listRes.result.tools.some((t) => t.name === "terminal_system_info"));
});

test("stdio server executes terminal_run and terminal_system_info", async () => {
  const child = spawn(process.execPath, [SERVER_PATH], {
    stdio: ["pipe", "pipe", "pipe"],
  });

  const responses = [];
  let buffer = "";

  child.stdout.on("data", (chunk) => {
    buffer += chunk.toString();
    const lines = buffer.split("\n");
    buffer = lines.pop() || "";
    for (const line of lines) {
      if (line.trim()) responses.push(JSON.parse(line));
    }
  });

  const send = (obj) => child.stdin.write(JSON.stringify(obj) + "\n");

  send({ jsonrpc: "2.0", id: 1, method: "initialize" });
  send({
    jsonrpc: "2.0",
    id: 2,
    method: "tools/call",
    params: { name: "terminal_run", arguments: { command: "echo hello-terminal" } },
  });
  send({
    jsonrpc: "2.0",
    id: 3,
    method: "tools/call",
    params: { name: "terminal_system_info", arguments: {} },
  });

  const deadline = Date.now() + 10_000;
  while (responses.length < 3 && Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 50));
  }

  child.kill();

  assert.equal(responses.length, 3);
  const runPayload = JSON.parse(responses[1].result.content[0].text);
  assert.equal(runPayload.ok, true);
  assert.match(runPayload.stdout, /hello-terminal/);

  const sysPayload = JSON.parse(responses[2].result.content[0].text);
  assert.equal(sysPayload.platform, "darwin");
  assert.ok(Array.isArray(sysPayload.tools));
});
