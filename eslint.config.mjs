import nextEslint from "eslint-config-next";

const eslintConfig = [
  ...nextEslint,
  {
    rules: {
      "@next/next/no-img-element": "off",
      "react-hooks/exhaustive-deps": "warn",
      "react/no-unescaped-entities": "off",
      // React Compiler rules enabled by eslint-config-next 16.5. They flag
      // pre-existing patterns across hooks/ and pages/ that are outside this
      // change's scope; kept visible as warnings instead of blocking CI.
      "react-hooks/set-state-in-effect": "warn",
      "react-hooks/refs": "warn",
      "react-hooks/immutability": "warn",
    },
  },
  {
    files: ["public/workers/*.js", "public/sw.js"],
    languageOptions: {
      ecmaVersion: 2020,
      sourceType: "script",
    },
  },
];

export default eslintConfig;
