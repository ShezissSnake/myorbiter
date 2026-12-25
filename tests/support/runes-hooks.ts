// Node module hooks for the tests: `.svelte.ts` / `.svelte.js` modules (the stores) are compiled
// with Svelte's compiler, TypeScript stripped first, so tests can import them as the app does.
// In-thread hooks (`module.registerHooks`, which runes.ts calls): each runs to its end with nothing
// awaited, so files are read and compiled synchronously.
import { readFileSync } from "node:fs";
import type { RegisterHooksOptions } from "node:module";
import { fileURLToPath } from "node:url";
import { transformSync } from "esbuild";
import { compileModule } from "svelte/compiler";

export const runesHooks: RegisterHooksOptions = {
  // A store's `import { untrack } from "svelte"` gets Svelte's client build, as in the app (Node
  // would otherwise pick the server build, whose untrack does nothing), to match the client
  // internals the compiled store runs on.
  resolve(specifier, context, next) {
    if (specifier === "svelte" && /\.svelte\.(ts|js)$/.test((context.parentURL ?? "").split("?")[0])) return next(specifier, { ...context, conditions: ["browser", ...context.conditions] });
    return next(specifier, context);
  },
  load(url, context, next) {
    if (!/\.svelte\.(ts|js)$/.test(url.split("?")[0])) return next(url, context);
    const file = fileURLToPath(url);
    let code = readFileSync(file, "utf8");
    if (file.endsWith(".ts")) code = transformSync(code, { loader: "ts", format: "esm", target: "es2022" }).code;
    const js = compileModule(code, { generate: "client", filename: file }).js.code;
    return { format: "module", source: js, shortCircuit: true };
  },
};
