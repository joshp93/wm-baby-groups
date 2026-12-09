import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    // Copied from node_modules by scripts/copy-maplibre-worker.mjs.
    "public/vendor/**",
    // Local scratch space: caches and one-off scripts.
    ".cache/**",
    // Cloud Functions are built separately.
    "functions/lib/**",
    "functions/node_modules/**",
  ]),
]);

export default eslintConfig;


