import { defineConfig } from "vite";
import { viteSingleFile } from "vite-plugin-singlefile";

export default defineConfig({
  base: "./",
  build: { modulePreload: { polyfill: false } },
  plugins: [viteSingleFile()],
});
