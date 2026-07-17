import nextEslint from "eslint-config-next";

const eslintConfig = [
  ...nextEslint,
  {
    rules: {
      "@next/next/no-img-element": "off",
      "react-hooks/exhaustive-deps": "warn",
      "react/no-unescaped-entities": "off",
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
