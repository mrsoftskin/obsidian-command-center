/**
 * Builds the tablet view's client bundle.
 *
 * Separate from esbuild.config.mjs because the targets have nothing in common:
 * the plugin is CJS for Electron/Obsidian, this is a plain browser IIFE for
 * Safari. The two share only the pure modules under src/ (types, util), which
 * is exactly the point — the data contracts stay defined once.
 *
 *   node esbuild.web.mjs             one-off build
 *   node esbuild.web.mjs watch       rebuild on save
 */

import esbuild from "esbuild";
import process from "node:process";
import path from "node:path";

const watch = process.argv.includes("watch");
const prod = !watch;

const options = {
  entryPoints: ["web/src/main.tsx"],
  bundle: true,
  format: "iife",
  platform: "browser",
  // Safari on any iPad still getting iOS updates handles es2020 comfortably;
  // this keeps optional chaining rather than shipping downlevel noise.
  target: ["es2020", "safari14"],
  jsx: "automatic",
  jsxImportSource: "preact",
  outfile: path.join("web", "dist", "app.js"),
  sourcemap: prod ? false : "inline",
  minify: prod,
  treeShaking: true,
  logLevel: "info",
};

if (watch) {
  const ctx = await esbuild.context(options);
  await ctx.watch();
  console.log("[command-center] tablet client: watching web/src ...");
} else {
  await esbuild.build(options);
  console.log("[command-center] tablet client -> web/dist/app.js");
}
