import fs from "node:fs";
import path from "node:path";
import tailwind from "bun-plugin-tailwind";

const rootDir = process.cwd();
const outDir = path.resolve(rootDir, "dist", "client");
const workersOutDir = path.join(outDir, "monaco-workers");

fs.rmSync(outDir, { recursive: true, force: true });
fs.mkdirSync(workersOutDir, { recursive: true });

// 1. Build frontend SPA (index.html + React + Tailwind v4)
const clientBuild = await Bun.build({
  entrypoints: [path.resolve(rootDir, "index.html")],
  outdir: outDir,
  target: "browser",
  publicPath: "/",
  splitting: true,
  minify: true,
  sourcemap: "linked",
  plugins: [tailwind],
  naming: {
    entry: "[name].[ext]",
    chunk: "assets/[name]-[hash].[ext]",
    asset: "assets/[name]-[hash].[ext]",
  },
});

if (!clientBuild.success) {
  console.error("Client build failed:");
  for (const log of clientBuild.logs) {
    console.error(log);
  }
  process.exit(1);
}

// 2. Bundle Monaco Editor & TypeScript web workers cleanly (self-hosted, zero CDN)
const workerConfigs = [
  {
    name: "editor.worker",
    entry: path.resolve(
      rootDir,
      "node_modules/monaco-editor/esm/vs/editor/editor.worker.js",
    ),
  },
  {
    name: "ts.worker",
    entry: path.resolve(
      rootDir,
      "node_modules/monaco-editor/esm/vs/language/typescript/ts.worker.js",
    ),
  },
];

for (const worker of workerConfigs) {
  const res = await Bun.build({
    entrypoints: [worker.entry],
    outdir: workersOutDir,
    target: "browser",
    format: "iife",
    minify: true,
    naming: `${worker.name}.js`,
  });

  if (!res.success) {
    console.error(`Monaco worker build failed (${worker.name}):`);
    for (const log of res.logs) {
      console.error(log);
    }
    process.exit(1);
  }
}

console.log(
  `Built client (${clientBuild.outputs.length} files) and Monaco workers -> dist/client`,
);
