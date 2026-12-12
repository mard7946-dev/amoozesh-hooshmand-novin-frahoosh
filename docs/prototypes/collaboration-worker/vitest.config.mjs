import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [
    cloudflareTest({
      wrangler: { configPath: "./wrangler.toml" },
      remoteBindings: false,
    }),
  ],
  test: {
    include: ["test/**/*.spec.mjs"],
    testTimeout: 15_000,
    hookTimeout: 15_000,
  },
});
