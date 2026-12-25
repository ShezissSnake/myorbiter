// Node module hooks for a test that renders a component on the server (`svelte/server`'s render):
// `.svelte` files are compiled with Svelte's compiler for the server, so the markup a test reads
// is the component's own, in the state the test gives it. Stores (`.svelte.ts`) stay with
// runes-hooks.ts; register that one too (import "./runes" first). In-thread hooks, registered with
// `module.registerHooks(componentHooks)`: synchronous, nothing awaited.
import { readFileSync } from "node:fs";
import type { RegisterHooksOptions } from "node:module";
import { fileURLToPath } from "node:url";
import { compile } from "svelte/compiler";

export const componentHooks: RegisterHooksOptions = {
  load(url, context, next) {
    if (!/\.svelte$/.test(url.split("?")[0])) return next(url, context);
    const file = fileURLToPath(url);
    const source = readFileSync(file, "utf8");
    const js = compile(source, { generate: "server", filename: file }).js.code;
    return { format: "module", source: js, shortCircuit: true };
  },
};
