// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 The Fisher Slopworks Co

import { Database } from "bun:sqlite";
import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tempDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "hearth-cli-unit-"));
process.env.DATABASE_PATH = ":memory:";
process.env.DATA_DIR = tempDataDir;

const {
  createSessionRecord,
  createUserRecord,
  db,
  getUserAuthByUsername,
  initDatabase,
} = await import("../server/db");
const { findActiveSessionByTokenHash } = await import("../server/db");
const {
  generateSessionToken,
  getSessionExpirationIso,
  hashPassword,
  hashToken,
} = await import("../server/auth");
const { runResetPasswordCli } = await import("../server/cli");

initDatabase();

function resetDatabase(): void {
  // Isolate from other test files sharing the in-memory DB module in `bun test`.
  db.exec(`
    DELETE FROM oauth_codes;
    DELETE FROM oauth_tokens;
    DELETE FROM oauth_clients;
    DELETE FROM invites;
    DELETE FROM sessions;
    DELETE FROM mcp_activity;
    DELETE FROM action_logs;
    DELETE FROM collection_views;
    DELETE FROM collection_scripts;
    DELETE FROM collection_items;
    DELETE FROM collections;
    DELETE FROM users;
  `);
}

beforeEach(() => {
  resetDatabase();
});

afterAll(() => {
  resetDatabase();
  fs.rmSync(tempDataDir, { recursive: true, force: true });
});

async function seedUserWithSessions(
  username: string,
  password: string,
  sessionCount: number,
): Promise<{ userId: number; sessionHashes: string[] }> {
  const passwordHash = await hashPassword(password);
  const user = createUserRecord({
    username,
    name: username,
    passwordHash,
    role: "admin",
    avatarColor: "#18181b",
  });

  const sessionHashes: string[] = [];
  for (let i = 0; i < sessionCount; i += 1) {
    const tokenHash = hashToken(generateSessionToken());
    createSessionRecord({
      userId: user.id,
      tokenHash,
      userAgent: "test-agent",
      expiresAt: getSessionExpirationIso(),
    });
    sessionHashes.push(tokenHash);
  }

  return { userId: user.id, sessionHashes };
}

describe("runResetPasswordCli", () => {
  test("resets password via piped stdin and revokes only target user active sessions", async () => {
    const alice = await seedUserWithSessions("alice", "old-password-123", 2);
    const bob = await seedUserWithSessions("bob", "bob-password-123", 1);

    let stdout = "";
    let stderr = "";
    const code = await runResetPasswordCli(["Alice"], {
      isTTY: false,
      readStdin: async () => "new-password-456\n",
      stdout: (text) => {
        stdout += text;
      },
      stderr: (text) => {
        stderr += text;
      },
    });

    expect(code).toBe(0);
    expect(stderr).toBe("");
    expect(stdout).toBe(
      "Password updated for @alice (revoked 2 active session(s)).\n",
    );

    const updated = getUserAuthByUsername("alice");
    expect(updated).not.toBeNull();
    expect(
      await Bun.password.verify("new-password-456", updated!.passwordHash),
    ).toBe(true);
    expect(
      await Bun.password.verify("old-password-123", updated!.passwordHash),
    ).toBe(false);

    for (const hash of alice.sessionHashes) {
      expect(findActiveSessionByTokenHash(hash)).toBeNull();
    }
    expect(findActiveSessionByTokenHash(bob.sessionHashes[0]!)).not.toBeNull();
  });

  test("supports interactive TTY prompts with matching confirmation", async () => {
    await seedUserWithSessions("alice", "old-password-123", 1);

    const prompts: string[] = [];
    let stdout = "";
    let stderr = "";
    const code = await runResetPasswordCli(["alice"], {
      isTTY: true,
      promptPassword: async (prompt) => {
        prompts.push(prompt);
        return "tty-password-789";
      },
      stdout: (text) => {
        stdout += text;
      },
      stderr: (text) => {
        stderr += text;
      },
    });

    expect(code).toBe(0);
    expect(stderr).toBe("");
    expect(prompts).toEqual(["New password: ", "Confirm password: "]);
    expect(stdout).toBe(
      "Password updated for @alice (revoked 1 active session(s)).\n",
    );

    const updated = getUserAuthByUsername("alice");
    expect(
      await Bun.password.verify("tty-password-789", updated!.passwordHash),
    ).toBe(true);
  });

  test("rejects unknown username", async () => {
    let stdout = "";
    let stderr = "";
    const code = await runResetPasswordCli(["ghost"], {
      isTTY: false,
      readStdin: async () => "valid-password-123\n",
      stdout: (text) => {
        stdout += text;
      },
      stderr: (text) => {
        stderr += text;
      },
    });

    expect(code).toBe(1);
    expect(stdout).toBe("");
    expect(stderr).toContain("User not found: @ghost");
  });

  test("rejects short password without modifying hash or revoking sessions", async () => {
    const alice = await seedUserWithSessions("alice", "old-password-123", 1);

    let stdout = "";
    let stderr = "";
    const code = await runResetPasswordCli(["alice"], {
      isTTY: false,
      readStdin: async () => "short\n",
      stdout: (text) => {
        stdout += text;
      },
      stderr: (text) => {
        stderr += text;
      },
    });

    expect(code).toBe(1);
    expect(stdout).toBe("");
    expect(stderr).toContain("8 and 128");

    const current = getUserAuthByUsername("alice");
    expect(
      await Bun.password.verify("old-password-123", current!.passwordHash),
    ).toBe(true);
    expect(
      findActiveSessionByTokenHash(alice.sessionHashes[0]!),
    ).not.toBeNull();
  });

  test("rejects mismatched confirmation in both piped and TTY modes", async () => {
    const alice = await seedUserWithSessions("alice", "old-password-123", 1);

    let pipedStderr = "";
    const pipedCode = await runResetPasswordCli(["alice"], {
      isTTY: false,
      readStdin: async () => "first-password-123\nsecond-password-456\n",
      stdout: () => {},
      stderr: (text) => {
        pipedStderr += text;
      },
    });

    expect(pipedCode).toBe(1);
    expect(pipedStderr).toContain("do not match");

    let ttyStderr = "";
    const answers = ["first-password-123", "mismatch-password-456"];
    const ttyCode = await runResetPasswordCli(["alice"], {
      isTTY: true,
      promptPassword: async () => answers.shift() ?? "",
      stdout: () => {},
      stderr: (text) => {
        ttyStderr += text;
      },
    });

    expect(ttyCode).toBe(1);
    expect(ttyStderr).toContain("do not match");

    const current = getUserAuthByUsername("alice");
    expect(
      await Bun.password.verify("old-password-123", current!.passwordHash),
    ).toBe(true);
    expect(
      findActiveSessionByTokenHash(alice.sessionHashes[0]!),
    ).not.toBeNull();
  });

  test("prints usage to stderr and exits 1 for --help, missing username, or extra args", async () => {
    for (const badArgs of [[], ["--help"], ["alice", "secret-arg"]]) {
      let stdout = "";
      let stderr = "";
      const code = await runResetPasswordCli(badArgs, {
        isTTY: false,
        readStdin: async () => "should-not-be-read\n",
        stdout: (text) => {
          stdout += text;
        },
        stderr: (text) => {
          stderr += text;
        },
      });

      expect(code).toBe(1);
      expect(stdout).toBe("");
      expect(stderr).toContain("Usage: hearth reset-password <username>");
    }
  });
});

describe("reset-password CLI subprocess", () => {
  test("executes via `bun run server/index.ts reset-password` against a temp DB", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "hearth-cli-test-"));
    const tempDbPath = path.join(tmpDir, "hearth.db");
    const env = {
      ...process.env,
      DATA_DIR: tmpDir,
      DATABASE_PATH: tempDbPath,
    };

    try {
      const seedScript = `
        import { initDatabase, createUserRecord, createSessionRecord } from "./server/db.ts";
        import { hashPassword, hashToken, generateSessionToken, getSessionExpirationIso } from "./server/auth.ts";
        initDatabase();
        const passwordHash = await hashPassword("initial-pass-123");
        const user = createUserRecord({
          username: "alice",
          name: "Alice",
          passwordHash,
          role: "admin",
          avatarColor: "#18181b",
        });
        createSessionRecord({
          userId: user.id,
          tokenHash: hashToken(generateSessionToken()),
          userAgent: "subproc-test",
          expiresAt: getSessionExpirationIso(),
        });
      `;

      const seedProc = Bun.spawn(["bun", "-e", seedScript], {
        cwd: process.cwd(),
        env,
        stdout: "pipe",
        stderr: "pipe",
      });
      const seedExit = await seedProc.exited;
      const seedErr = await new Response(seedProc.stderr).text();
      expect(seedExit).toBe(0);
      expect(seedErr).toBe("");

      const cliProc = Bun.spawn(
        ["bun", "run", "server/index.ts", "reset-password", "alice"],
        {
          cwd: process.cwd(),
          env,
          stdin: new Blob(["subproc-new-pass-999\nsubproc-new-pass-999\n"]),
          stdout: "pipe",
          stderr: "pipe",
        },
      );

      const cliExit = await cliProc.exited;
      const cliStdout = await new Response(cliProc.stdout).text();
      const cliStderr = await new Response(cliProc.stderr).text();

      expect(cliExit).toBe(0);
      expect(cliStderr).toBe("");
      expect(cliStdout).toBe(
        "Password updated for @alice (revoked 1 active session(s)).\n",
      );

      const verifyDb = new Database(tempDbPath, { readonly: true });
      try {
        const userRow = verifyDb
          .prepare("SELECT id, password_hash FROM users WHERE username = ?")
          .get("alice") as { id: number; password_hash: string } | undefined;
        expect(userRow).toBeDefined();
        expect(
          await Bun.password.verify(
            "subproc-new-pass-999",
            userRow!.password_hash,
          ),
        ).toBe(true);
        expect(
          await Bun.password.verify("initial-pass-123", userRow!.password_hash),
        ).toBe(false);

        const sessionCountRow = verifyDb
          .prepare("SELECT COUNT(*) AS count FROM sessions WHERE user_id = ?")
          .get(userRow!.id) as { count: number };
        expect(sessionCountRow.count).toBe(0);
      } finally {
        verifyDb.close();
      }
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
