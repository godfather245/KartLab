/// <reference types="vitest/config" />
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  build: {
    // opencv.js ships as a single ~10MB wasm-inlined module; the warning is expected
    chunkSizeWarningLimit: 16000,
  },
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts"],
  },
});
