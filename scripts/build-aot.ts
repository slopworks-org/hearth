import path from "node:path";

const rootDir = process.cwd();
const outBinary = path.resolve(rootDir, "dist", "hearth");

// 1. Build frontend SPA + self-hosted Monaco workers into dist/client
const clientBuild = Bun.spawnSync(["bun", "run", "scripts/build.ts"], {
  cwd: rootDir,
  stdout: "inherit",
  stderr: "inherit",
});

if (clientBuild.exitCode !== 0) {
  console.error("Client build failed before AOT compilation.");
  process.exit(clientBuild.exitCode || 1);
}

// 2. Compile backend server into a standalone AOT native executable
const aotBuild = Bun.spawnSync(
  [
    "bun",
    "build",
    "--compile",
    "--aot",
    "--minify",
    "server/index.ts",
    "--outfile",
    outBinary,
  ],
  {
    cwd: rootDir,
    stdout: "inherit",
    stderr: "inherit",
  },
);

if (aotBuild.exitCode !== 0) {
  console.error("Bun AOT compilation failed.");
  process.exit(aotBuild.exitCode || 1);
}

console.log(`Built AOT server binary -> ${path.relative(rootDir, outBinary)}`);
