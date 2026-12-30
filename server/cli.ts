// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 The Fisher Slopworks Co

import { StringDecoder } from "node:string_decoder";
import { hashPassword, normalizeUsername, validatePassword } from "./auth.js";
import {
  getUserAuthByUsername,
  initDatabase,
  revokeUserSessions,
  updateUserProfile,
} from "./db.js";

const USAGE = [
  "Usage: hearth reset-password <username>",
  "Reads the new password securely from an interactive prompt or piped stdin.",
].join("\n");

class CliCancelledError extends Error {
  constructor() {
    super("Password reset cancelled.");
  }
}

export interface ResetPasswordCliIo {
  isTTY?: boolean;
  promptPassword?: (prompt: string) => Promise<string>;
  readStdin?: () => Promise<string>;
  stdout?: (text: string) => void;
  stderr?: (text: string) => void;
}

function defaultStdout(text: string): void {
  process.stdout.write(text);
}

function defaultStderr(text: string): void {
  process.stderr.write(text);
}

async function defaultReadStdin(): Promise<string> {
  return Bun.stdin.text();
}

async function promptPasswordFromTty(
  prompt: string,
  stdout: (text: string) => void,
): Promise<string> {
  const stdin = process.stdin;
  if (typeof stdin.setRawMode !== "function") {
    throw new Error("Interactive TTY raw mode is unavailable.");
  }

  const wasRaw = Boolean(stdin.isRaw);
  const decoder = new StringDecoder("utf8");
  const chars: string[] = [];

  return new Promise<string>((resolve, reject) => {
    let settled = false;

    const cleanup = (): void => {
      stdin.off("data", onData);
      stdin.off("end", onEnd);
      stdin.off("error", onError);
      process.off("SIGINT", onSigint);
      try {
        stdin.setRawMode(wasRaw);
      } catch {
        // Ignore cleanup errors if the stream already closed.
      }
      stdin.pause();
    };

    const finishResolve = (value: string): void => {
      if (settled) return;
      settled = true;
      cleanup();
      stdout("\n");
      resolve(value);
    };

    const finishReject = (err: Error): void => {
      if (settled) return;
      settled = true;
      cleanup();
      stdout("\n");
      reject(err);
    };

    const onSigint = (): void => {
      finishReject(new CliCancelledError());
    };

    const onEnd = (): void => {
      finishReject(new CliCancelledError());
    };

    const onError = (err: Error): void => {
      finishReject(err);
    };

    const processText = (text: string): void => {
      let i = 0;
      while (i < text.length) {
        const ch = text[i];
        if (ch === undefined) break;

        if (ch === "\u0003" || ch === "\u0004") {
          finishReject(new CliCancelledError());
          return;
        }

        if (ch === "\r" || ch === "\n") {
          finishResolve(chars.join(""));
          return;
        }

        if (ch === "\u007f" || ch === "\b") {
          chars.pop();
          i += 1;
          continue;
        }

        // Skip ANSI escape sequences (e.g. arrow/function keys) so they do not pollute passwords.
        if (ch === "\u001b") {
          if (text[i + 1] === "[") {
            i += 2;
            while (i < text.length) {
              const seqChar = text[i];
              i += 1;
              if (seqChar !== undefined && seqChar >= "@" && seqChar <= "~") {
                break;
              }
            }
          } else {
            i += 2;
          }
          continue;
        }

        const codePoint = text.codePointAt(i);
        if (codePoint !== undefined) {
          const glyph = String.fromCodePoint(codePoint);
          if (codePoint >= 0x20 && codePoint !== 0x7f) {
            chars.push(glyph);
          }
          i += glyph.length;
        } else {
          i += 1;
        }
      }
    };

    const onData = (chunk: Buffer | string): void => {
      const text = typeof chunk === "string" ? chunk : decoder.write(chunk);
      processText(text);
    };

    try {
      // Enable raw mode before emitting the prompt so early keystrokes are never echoed.
      stdin.setRawMode(true);
      stdin.resume();
      stdin.on("data", onData);
      stdin.on("end", onEnd);
      stdin.on("error", onError);
      process.on("SIGINT", onSigint);
      stdout(prompt);
    } catch (err) {
      finishReject(err instanceof Error ? err : new Error(String(err)));
    }
  });
}

function parsePipedPasswords(
  rawInput: string,
): { ok: true; password: string } | { ok: false; error: string } {
  const normalized = rawInput.replace(/\r\n/g, "\n").replace(/\n$/, "");
  if (normalized === "") {
    return { ok: false, error: "Password is required on stdin." };
  }

  const lines = normalized.split("\n");
  if (lines.length > 2) {
    return {
      ok: false,
      error: "Expected 1 password line or 2 matching lines on stdin.",
    };
  }

  const password = lines[0] ?? "";
  if (lines.length === 2 && lines[1] !== password) {
    return { ok: false, error: "Passwords do not match." };
  }

  return { ok: true, password };
}

export async function runResetPasswordCli(
  args: string[],
  io?: ResetPasswordCliIo,
): Promise<number> {
  const stdout = io?.stdout ?? defaultStdout;
  const stderr = io?.stderr ?? defaultStderr;
  const firstArg = args[0];

  if (
    args.length !== 1 ||
    firstArg === undefined ||
    firstArg === "--help" ||
    firstArg === "-h" ||
    firstArg.startsWith("-")
  ) {
    stderr(`${USAGE}\n`);
    return 1;
  }

  const usernameRes = normalizeUsername(firstArg);
  if (!usernameRes.ok) {
    stderr(
      "Invalid username. Use 2-32 characters: latin letters, digits, ., _, -.\n",
    );
    return 1;
  }

  initDatabase();

  const authRecord = getUserAuthByUsername(usernameRes.username);
  if (!authRecord) {
    stderr(`User not found: @${usernameRes.username}\n`);
    return 1;
  }

  const isTTY = io?.isTTY ?? Boolean(process.stdin.isTTY);
  let password: string;

  if (isTTY) {
    const promptPassword =
      io?.promptPassword ??
      ((promptText: string) => promptPasswordFromTty(promptText, stdout));
    try {
      const first = await promptPassword("New password: ");
      const confirm = await promptPassword("Confirm password: ");
      if (first !== confirm) {
        stderr("Passwords do not match.\n");
        return 1;
      }
      password = first;
    } catch (err) {
      if (err instanceof CliCancelledError) {
        stderr("Cancelled.\n");
      } else {
        stderr(
          `${err instanceof Error ? err.message : "Failed to read password."}\n`,
        );
      }
      return 1;
    }
  } else {
    const readStdin = io?.readStdin ?? defaultReadStdin;
    const rawInput = await readStdin();
    const parsed = parsePipedPasswords(rawInput);
    if (!parsed.ok) {
      stderr(`${parsed.error}\n`);
      return 1;
    }
    password = parsed.password;
  }

  const passwordRes = validatePassword(password);
  if (!passwordRes.ok) {
    stderr("Password must be between 8 and 128 characters.\n");
    return 1;
  }

  const passwordHash = await hashPassword(passwordRes.password);
  const updated = updateUserProfile(authRecord.user.id, { passwordHash });
  if (!updated) {
    stderr(`User not found: @${usernameRes.username}\n`);
    return 1;
  }

  const revokedCount = revokeUserSessions(authRecord.user.id);
  stdout(
    `Password updated for @${authRecord.user.username} (revoked ${revokedCount} active session(s)).\n`,
  );
  return 0;
}
