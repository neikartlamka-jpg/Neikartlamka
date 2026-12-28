// Bundles the API, the pg-boss worker and the migration runner for the production image.
//
// Workspace packages (@toumun/*) export TypeScript source, which Node will not run from node_modules,
// so they are bundled in. Every npm package stays external and is installed by `pnpm deploy --prod`.
//
// Run from apps/api (esbuild is one of its devDependencies):  node ../../infra/docker/bundle-api.mjs
import { createRequire } from "node:module";
import path from "node:path";

const require = createRequire(path.resolve("package.json"));
const esbuild = require("esbuild");

/** Bundle @toumun/* and relative imports; leave npm packages and node: builtins to node_modules. */
const externalizeNpm = {
  name: "externalize-npm",
  setup(build) {
    build.onResolve({ filter: /^[^./]/ }, (args) => {
      if (args.path.startsWith("@toumun/")) return undefined;
      // Env comes from the container (Kamal), never from a .env file.
      if (args.path === "dotenv/config") return { path: "dotenv/config", namespace: "noop" };
      return { path: args.path, external: true };
    });
    build.onLoad({ filter: /.*/, namespace: "noop" }, () => ({ contents: "", loader: "js" }));
  },
};

await esbuild.build({
  entryPoints: {
    server: "src/server.ts",
    worker: "src/worker.ts",
    // Resolves its migrations folder as ../migrations from dist/, so the image puts them at /app/migrations.
    migrate: "../../packages/db/src/migrate.ts",
  },
  outdir: process.env.OUTDIR ?? "dist",
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node26",
  sourcemap: true,
  // Some bundled CommonJS-style code calls require(); give ESM output a real one.
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
  plugins: [externalizeNpm],
  logLevel: "info",
});
