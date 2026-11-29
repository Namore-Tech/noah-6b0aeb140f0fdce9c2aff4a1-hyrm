import { defineConfig } from "vitest/config";
import path from "node:path";

export default defineConfig({
  resolve: { alias: { "@": path.resolve(__dirname, "src"), "@shared": path.resolve(__dirname, "shared") } },
  test: {
    include: ["tests/**/*.test.ts"],
    environment: "node",
    // Program ID baked into contracts/target/deploy/buildproof.so (declare_id!) for the LiteSVM client test.
    env: { VITE_BUILDPROOF_PROGRAM_ID: "F5qCCSXiZTGX8yaWsrZNbpSudVguS86skQBS4QHg3Qd4" },
  },
});
