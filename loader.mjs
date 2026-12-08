// Lets Node load the shared trading code, which is written without ".ts" in its
// import lines. Used by the cloud runner only.
import { registerHooks } from "node:module";
import { existsSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.startsWith(".") && context.parentURL && !/\.(m?js|ts|json)$/.test(specifier)) {
      const target = fileURLToPath(new URL(specifier, context.parentURL)) + ".ts";
      if (existsSync(target)) return { url: pathToFileURL(target).href, shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
});
