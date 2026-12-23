import { defineConfig } from "vitest/config";

// Root test run: both app projects (server node env, web jsdom).
export default defineConfig({
  test: {
    projects: ["apps/server", "apps/web"],
  },
});
