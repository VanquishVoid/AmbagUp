#!/usr/bin/env node
/**
 * Builds AmbagUp for Cloudflare Workers (both backend Worker bundle + Next.js static frontend).
 * Used automatically by Cloudflare Workers Builds when pushing/merging to GitHub.
 */
const { execSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const backendDir = path.join(root, "backend");
const frontendDir = path.join(root, "frontend");
const workerOnly = process.argv.includes("--worker-only");

function run(cmd, cwd, extraEnv = {}) {
  console.log(`\n> ${cmd} (in ${path.relative(root, cwd) || "."})`);
  execSync(cmd, {
    cwd,
    stdio: "inherit",
    env: { ...process.env, ...extraEnv },
  });
}

function ensureInstalled(dir) {
  if (!fs.existsSync(path.join(dir, "node_modules"))) {
    const hasLock = fs.existsSync(path.join(dir, "package-lock.json"));
    run(hasLock ? "npm ci" : "npm install", dir);
  }
}

async function bundleWorker() {
  const esbuildPath = require.resolve("esbuild", { paths: [backendDir, root] });
  const esbuild = require(esbuildPath);

  const stubNodeDepsPlugin = {
    name: "stub-node-deps",
    setup(build) {
      build.onResolve(
        { filter: /(\.\.\/lib\/supabase|dotenv|@google\/genai|multer)/ },
        () => ({ path: "stub", namespace: "stub" })
      );
      build.onLoad({ filter: /.*/, namespace: "stub" }, () => ({
        contents:
          "export const supabaseAdmin = null; export const isSupabaseConfigured = false; export const Type = { OBJECT:'OBJECT', STRING:'STRING', NUMBER:'NUMBER', BOOLEAN:'BOOLEAN', ARRAY:'ARRAY' }; export class GoogleGenAI {} export function config() { return {}; } export default function(){ return { single: () => () => {} }; };",
        loader: "js",
      }));
    },
  };

  fs.mkdirSync(path.join(backendDir, "dist"), { recursive: true });
  const outfile = path.join(backendDir, "dist", "worker.mjs");

  await esbuild.build({
    entryPoints: [path.join(backendDir, "src", "worker.ts")],
    bundle: true,
    format: "esm",
    platform: "browser",
    conditions: ["workerd", "worker", "browser"],
    target: "es2022",
    outfile,
    external: ["node:*"],
    plugins: [stubNodeDepsPlugin],
    minify: true,
  });

  const code = fs.readFileSync(outfile, "utf8");
  const imports = [...new Set([...code.matchAll(/import[^;]*from\s*"([^"]+)"/g)].map((m) => m[1]))];
  console.log(`Bundled backend/dist/worker.mjs (${(code.length / 1024).toFixed(1)} KB), imports:`, imports);
}

(async () => {
  ensureInstalled(backendDir);
  await bundleWorker();

  if (!workerOnly) {
    ensureInstalled(frontendDir);
    run("npm run build", frontendDir, {
      STATIC_EXPORT: "1",
      NEXT_PUBLIC_API_URL: process.env.NEXT_PUBLIC_API_URL || "https://ambagup.devbased.workers.dev",
    });
  }

  console.log("\nCloudflare build complete.");
})().catch((err) => {
  console.error("Cloudflare build failed:", err);
  process.exit(1);
});
