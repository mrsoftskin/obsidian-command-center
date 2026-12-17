import esbuild from "esbuild";
import process from "node:process";
import fs from "node:fs";
import path from "node:path";
import builtins from "builtin-modules";

const prod = process.argv.includes("production");

// Where the built plugin is shipped. Override with OBSIDIAN_PLUGIN_DIR if the
// vault ever moves. Default targets your vault's plugin folder.
const OUT_DIR =
  process.env.OBSIDIAN_PLUGIN_DIR ||
  "C:/path/to/your/vault/.obsidian/plugins/command-center";

fs.mkdirSync(OUT_DIR, { recursive: true });
fs.mkdirSync(path.join(OUT_DIR, "data"), { recursive: true });

function copyStatic() {
  for (const f of ["manifest.json", "styles.css"]) {
    if (fs.existsSync(f)) fs.copyFileSync(f, path.join(OUT_DIR, f));
  }
  // Seed sample data on first build only (never clobber real refreshed data).
  const seedDir = "seed";
  if (fs.existsSync(seedDir)) {
    for (const f of fs.readdirSync(seedDir)) {
      const dest = path.join(OUT_DIR, "data", f);
      if (!fs.existsSync(dest)) fs.copyFileSync(path.join(seedDir, f), dest);
    }
  }
}

const copyPlugin = {
  name: "copy-static",
  setup(build) {
    build.onEnd((result) => {
      copyStatic();
      const errs = result.errors?.length ?? 0;
      if (errs === 0) console.log(`[command-center] built -> ${OUT_DIR}`);
    });
  },
};

const context = await esbuild.context({
  entryPoints: ["src/main.tsx"],
  bundle: true,
  format: "cjs",
  target: "es2018",
  platform: "node",
  jsx: "automatic",
  jsxImportSource: "preact",
  external: [
    "obsidian",
    "electron",
    "@codemirror/autocomplete",
    "@codemirror/collab",
    "@codemirror/commands",
    "@codemirror/language",
    "@codemirror/lint",
    "@codemirror/search",
    "@codemirror/state",
    "@codemirror/view",
    "@lezer/common",
    "@lezer/highlight",
    "@lezer/lr",
    ...builtins,
  ],
  outfile: path.join(OUT_DIR, "main.js"),
  sourcemap: prod ? false : "inline",
  minify: prod,
  treeShaking: true,
  logLevel: "info",
  plugins: [copyPlugin],
});

if (prod) {
  await context.rebuild();
  await context.dispose();
} else {
  await context.watch();
  console.log("[command-center] watching for changes... (edit src, save, reload Obsidian)");
}
