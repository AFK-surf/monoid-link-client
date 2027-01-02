import { defineConfig } from "vite-plus";

export default defineConfig({
  oxc: {
    jsx: {
      runtime: "classic",
      pragma: "h",
      pragmaFrag: "Fragment",
      development: false,
    },
  },
  lint: {
    ignorePatterns: ["dist/**", "node_modules/**", "worker/**"],
    options: {
      typeAware: false,
    },
    rules: {
      "no-unused-vars": "error",
      "no-redeclare": "error",
      "no-self-assign": "error",
      "no-unsafe-finally": "error",
      "no-constant-condition": "error",
    },
    overrides: [
      {
        files: ["**/*.{mjs,js,ts,jsx}"],
        rules: {
          "no-unused-vars": "off",
          "no-control-regex": "off",
          "no-empty": "off",
          "no-cond-assign": "off",
          "no-constant-condition": "off",
          "no-unsafe-finally": "off",
          "no-inner-declarations": "off",
          "no-prototype-builtins": "off",
          "no-useless-escape": "off",
          "no-extra-boolean-cast": "off",
          "no-redeclare": "off",
          "no-fallthrough": "off",
          "no-self-assign": "off",
        },
      },
      {
        files: [
          "vite.config.ts",
          "site/layout.mjs",
          "site/messages-view.jsx",
          "site/messages.mjs",
          "site/ui-runtime.mjs",
          "site/ui-bridge.mjs",
          "site/rooms-view.jsx",
          "site/sheets.jsx",
          "site/devices.jsx",
          "site/pair.jsx",
        ],
        rules: {
          "no-unused-vars": "error",
          "no-redeclare": "error",
          "no-self-assign": "error",
          "no-unsafe-finally": "error",
          "no-constant-condition": "error",
          "no-extra-boolean-cast": "error",
        },
      },
    ],
  },
  fmt: {
    ignorePatterns: ["dist/**", "node_modules/**", "worker/**", "**/*.html", "**/*.css", "**/*.json", "**/*.md"],
    semi: true,
    singleQuote: false,
    tabWidth: 2,
    printWidth: 120,
  },
});
