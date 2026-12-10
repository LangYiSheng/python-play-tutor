module.exports = {
  root: true,
  env: { browser: true, es2022: true, node: true },
  parser: "vue-eslint-parser",
  parserOptions: {
    parser: "@typescript-eslint/parser",
    ecmaVersion: "latest",
    sourceType: "module",
  },
  plugins: ["@typescript-eslint", "vue"],
  ignorePatterns: [
    "dist",
    "dist/**",
    "test-results",
    "test-results/**",
    "playwright-report",
    "playwright-report/**",
    "public/python-runtime",
    "public/python-runtime/**",
    "public/python-completions",
    "public/python-completions/**",
    ".tmp",
    ".tmp/**",
    ".tmp-*",
    ".tmp-*/**",
  ],
  extends: [
    "eslint:recommended",
    "plugin:vue/essential",
    "plugin:@typescript-eslint/recommended",
  ],
  rules: {
    "vue/multi-word-component-names": "off",
    "@typescript-eslint/no-explicit-any": "error",
    "@typescript-eslint/no-this-alias": "off",
    "@typescript-eslint/no-unused-vars": ["error", { argsIgnorePattern: "^_" }],
  },
  overrides: [
    {
      files: ["src/features/**/*.ts", "src/features/**/*.vue"],
      rules: {
        "no-restricted-imports": [
          "error",
          {
            paths: [
              {
                name: "phaser",
                message: "Only src/game/** may import phaser.",
              },
            ],
            patterns: [
              {
                group: ["phaser/*"],
                message: "Only src/game/** may import phaser.",
              },
              {
                group: [
                  "**/game/world/*",
                  "!**/game/world/types",
                  "!**/game/world/chapterMapRuntime",
                  "!**/game/world/cottageEditorBridge",
                  "!**/game/world/activeSceneSync",
                  "!**/game/world/petCopy",
                  "!**/game/world/atmosphere",
                  "!**/game/world/transition",
                  "**/game/world/transition/*",
                  "!**/game/world/transition/seasons",
                  "!**/game/world/transition/seasonalWindTransition",
                  "!**/game/world/transition/sprites",
                ],
                message:
                  "src/features/** must not import Phaser world internals directly; go through src/game/adapters/** or src/game/config/**.",
              },
            ],
          },
        ],
      },
    },
    {
      files: ["src/shared/**/*.ts", "src/app/**/*.ts", "src/app/**/*.vue"],
      rules: {
        "no-restricted-imports": [
          "error",
          {
            paths: [
              {
                name: "phaser",
                message: "Only src/game/** may import phaser.",
              },
            ],
            patterns: [
              {
                group: ["phaser/*"],
                message: "Only src/game/** may import phaser.",
              },
              {
                group: ["**/game/world", "**/game/world/*", "**/game/world/**"],
                message:
                  "src/shared/** and src/app/** must not import src/game/world/**.",
              },
            ],
          },
        ],
      },
    },
    {
      files: ["src/game/**/*.ts"],
      rules: {
        "no-restricted-imports": [
          "error",
          {
            paths: [
              {
                name: "vue",
                message: "Phaser game layer must not depend on Vue.",
              },
              {
                name: "pinia",
                message: "Phaser game layer must not depend on Pinia.",
              },
              {
                name: "vue-router",
                message: "Phaser game layer must not depend on vue-router.",
              },
            ],
            patterns: [
              {
                group: [
                  "**/features/*",
                  "**/features/**",
                  "**/shared/session",
                  "**/shared/session/*",
                ],
                message:
                  "Phaser game layer communicates via adapter callbacks and must not import Vue features or session store.",
              },
            ],
          },
        ],
      },
    },
  ],
};
