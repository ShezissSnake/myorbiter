// Node module hooks for a test that mounts a component, as the page does, on the stand-in DOM of
// dom.ts: `.svelte` files are compiled with Svelte's compiler for the client, their templates built
// node by node (`fragments: "tree"`, no HTML to parse). A test can also hand in a component of its
// own as source text (`registerHooks(clientComponentHooks({ [url]: source }))`), compiled the same
// way. Stores (`.svelte.ts`) stay with runes-hooks.ts; register that one too (import "./runes"
// first). In-thread hooks (`module.registerHooks`): synchronous, nothing awaited.
import { readFileSync } from "node:fs";
import type { RegisterHooksOptions } from "node:module";
import { fileURLToPath } from "node:url";
import { compile } from "svelte/compiler";

/** The hooks, with `virtual` (url: a component's source) served as if each were a file. */
export function clientComponentHooks(virtual: Record<string, string> = {}): RegisterHooksOptions {
  return {
    resolve(specifier, context, next) {
      const parent = (context.parentURL ?? "").split("?")[0];
      // A component's `import ... from "svelte"` (or its reactive sets) gets Svelte's client build, as in the app.
      if ((specifier === "svelte" || specifier === "svelte/reactivity") && /\.svelte$/.test(parent)) return next(specifier, { ...context, conditions: ["browser", ...context.conditions] });
      if (specifier in virtual) return { url: specifier, shortCircuit: true };
      return next(specifier, context);
    },
    load(url, context, next) {
      const path = url.split("?")[0];
      if (!/\.svelte$/.test(path)) return next(url, context);
      const source = virtual[url] ?? readFileSync(fileURLToPath(url), "utf8");
      const filename = url in virtual ? url.replace(/^\w+:/, "") : fileURLToPath(url);
      const js = compile(source, { generate: "client", fragments: "tree", filename }).js.code;
      return { format: "module", source: js, shortCircuit: true };
    },
  };
}
