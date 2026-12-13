import js from "@eslint/js";
import globals from "globals";

export default [
  { ignores: ["site/vendor/**", "node_modules/**"] },
  js.configs.recommended,
  {
    files: ["site/**/*.js"],
    languageOptions: { ecmaVersion: "latest", sourceType: "module", globals: globals.browser },
  },
  {
    files: ["tests/**/*.mjs", "bench/**/*.mjs", "*.js"],
    languageOptions: { ecmaVersion: "latest", sourceType: "module", globals: globals.node },
  },
];
