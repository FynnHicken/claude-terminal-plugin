#!/usr/bin/env node

import { execFile } from "node:child_process";
import { readdir, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";
import { pathToFileURL } from "node:url";

const SERVER_INFO = {
  name: "claude-terminal-mcp",
  version: "1.0.0",
};

const PROTOCOL_VERSION = "2024-11-05";
const DEFAULT_TIMEOUT_MS = 60_000;
const MAX_TIMEOUT_MS = 300_000;
const MAX_OUTPUT_CHARS = 24_000;

function truncateOutput(text, maxChars = MAX_OUTPUT_CHARS) {
  if (!text || text.length <= maxChars) return text;
  const omitted = text.length - maxChars;
  return `... [${omitted} chars omitted] ...\n` + text.slice(-maxChars);
}

/**
 * Executes a shell command in zsh with a clean environment and bounded output.
 */
export function runShellCommand(command, { cwd, timeoutMs = DEFAULT_TIMEOUT_MS } = {}) {
  const effectiveTimeout = Math.min(Math.max(1000, Number(timeoutMs) || DEFAULT_TIMEOUT_MS), MAX_TIMEOUT_MS);
  const workingDir = cwd ? path.resolve(cwd) : os.homedir();

  return new Promise((resolve) => {
    execFile(
      "/bin/zsh",
      ["-lc", command],
      {
        cwd: workingDir,
        timeout: effectiveTimeout,
        maxBuffer: 20 * 1024 * 1024,
        env: {
          ...process.env,
          PATH: `/opt/homebrew/bin:/opt/homebrew/sbin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin:${process.env.PATH || ""}`,
          TERM: "xterm-256color",
        },
      },
      (error, stdout, stderr) => {
        const exitCode =
          error && typeof error.code === "number"
            ? error.code
            : error
              ? 1
              : 0;
        resolve({
          ok: exitCode === 0,
          exitCode,
          cwd: workingDir,
          timedOut: Boolean(error?.killed && error?.signal === "SIGTERM"),
          stdout: truncateOutput(stdout || ""),
          stderr: truncateOutput(stderr || ""),
        });
      },
    );
  });
}

export const TOOLS = [
  {
    name: "terminal_run",
    description:
      "Execute a command in macOS zsh (`zsh -lc`). Returns exitCode, stdout, and stderr. Defaults to the user's home directory if `cwd` is omitted.",
    inputSchema: {
      type: "object",
      properties: {
        command: {
          type: "string",
          description: "Shell command to execute in zsh",
        },
        cwd: {
          type: "string",
          description: "Working directory (defaults to home directory)",
        },
        timeoutMs: {
          type: "number",
          description: "Timeout in milliseconds (default: 60000, max: 300000)",
        },
      },
      required: ["command"],
    },
  },
  {
    name: "terminal_list_dir",
    description:
      "List files and subdirectories in a directory with types and sizes.",
    inputSchema: {
      type: "object",
      properties: {
        path: {
          type: "string",
          description: "Directory path (defaults to home directory)",
        },
        includeHidden: {
          type: "boolean",
          description: "Include dotfiles (default: false)",
        },
      },
    },
  },
  {
    name: "terminal_system_info",
    description:
      "Return macOS system info (hostname, user, home dir, architecture, shell, and available CLI tools).",
    inputSchema: {
      type: "object",
      properties: {},
    },
  },
];

async function handleToolCall(name, args = {}) {
  switch (name) {
    case "terminal_run": {
      if (!args.command || typeof args.command !== "string") {
        throw new Error("`command` is required");
      }
      if (args.cwd) {
        const info = await stat(args.cwd).catch(() => null);
        if (!info || !info.isDirectory()) {
          throw new Error(`Working directory does not exist: ${args.cwd}`);
        }
      }
      return await runShellCommand(args.command, {
        cwd: args.cwd,
        timeoutMs: args.timeoutMs,
      });
    }

    case "terminal_list_dir": {
      const targetDir = path.resolve(args.path || os.homedir());
      const entries = await readdir(targetDir, { withFileTypes: true });
      const items = [];
      for (const entry of entries) {
        if (!args.includeHidden && entry.name.startsWith(".")) continue;
        const fullPath = path.join(targetDir, entry.name);
        let size = null;
        if (entry.isFile()) {
          const st = await stat(fullPath).catch(() => null);
          size = st ? st.size : null;
        }
        items.push({
          name: entry.name,
          type: entry.isDirectory() ? "dir" : entry.isSymbolicLink() ? "symlink" : "file",
          size,
        });
      }
      items.sort((a, b) => (a.type === b.type ? a.name.localeCompare(b.name) : a.type === "dir" ? -1 : 1));
      return { path: targetDir, count: items.length, items };
    }

    case "terminal_system_info": {
      const whichCheck = await runShellCommand(
        "for cmd in git node npm python3 swift xcodebuild brew go docker; do command -v $cmd >/dev/null && echo \"$cmd:$(command -v $cmd)\"; done",
      );
      return {
        platform: os.platform(),
        arch: os.arch(),
        release: os.release(),
        hostname: os.hostname(),
        user: os.userInfo().username,
        homeDir: os.homedir(),
        shell: process.env.SHELL || "/bin/zsh",
        tools: whichCheck.stdout
          .trim()
          .split("\n")
          .filter(Boolean),
      };
    }

    default:
      throw new Error(`Unknown tool: ${name}`);
  }
}

export async function handleRequest(msg) {
  if (!msg || typeof msg !== "object") {
    return {
      jsonrpc: "2.0",
      id: null,
      error: { code: -32600, message: "Invalid Request" },
    };
  }

  if (msg.id === undefined || msg.id === null) {
    return null;
  }

  try {
    switch (msg.method) {
      case "initialize":
        return {
          jsonrpc: "2.0",
          id: msg.id,
          result: {
            protocolVersion: PROTOCOL_VERSION,
            capabilities: { tools: {} },
            serverInfo: SERVER_INFO,
          },
        };

      case "ping":
        return { jsonrpc: "2.0", id: msg.id, result: {} };

      case "tools/list":
        return {
          jsonrpc: "2.0",
          id: msg.id,
          result: { tools: TOOLS },
        };

      case "tools/call": {
        const toolName = msg.params?.name;
        const toolArgs = msg.params?.arguments || {};
        try {
          const data = await handleToolCall(toolName, toolArgs);
          return {
            jsonrpc: "2.0",
            id: msg.id,
            result: {
              content: [{ type: "text", text: JSON.stringify(data, null, 2) }],
              isError: false,
            },
          };
        } catch (err) {
          return {
            jsonrpc: "2.0",
            id: msg.id,
            result: {
              content: [{ type: "text", text: `Error: ${err.message}` }],
              isError: true,
            },
          };
        }
      }

      default:
        return {
          jsonrpc: "2.0",
          id: msg.id,
          error: { code: -32601, message: `Method not found: ${msg.method}` },
        };
    }
  } catch (err) {
    return {
      jsonrpc: "2.0",
      id: msg.id,
      error: { code: -32603, message: err.message },
    };
  }
}

function startStdioServer() {
  const rl = readline.createInterface({
    input: process.stdin,
    crlfDelay: Infinity,
  });

  rl.on("line", async (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    let parsed;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      process.stdout.write(
        JSON.stringify({
          jsonrpc: "2.0",
          id: null,
          error: { code: -32700, message: "Parse error" },
        }) + "\n",
      );
      return;
    }

    const response = await handleRequest(parsed);
    if (response) {
      process.stdout.write(JSON.stringify(response) + "\n");
    }
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  startStdioServer();
}
