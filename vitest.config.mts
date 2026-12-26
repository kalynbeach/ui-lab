import react from "@vitejs/plugin-react"
import { defineConfig } from "vitest/config"

const nodeTests = [
  "{tools,tui}/**/*.test.ts",
  "components/wave-player/{format,look,model,peaks,playlist,queue,status-view}.test.ts",
]

export default defineConfig({
  plugins: [react()],
  resolve: { tsconfigPaths: true },
  test: {
    projects: [
      { test: { name: "node", include: nodeTests } },
      {
        test: {
          name: "dom",
          environment: "jsdom",
          setupFiles: ["./test/setup.ts"],
          include: ["**/*.test.{ts,tsx}"],
          exclude: nodeTests,
        },
      },
    ],
    exclude: ["node_modules/**", ".next/**"],
    css: false,
  },
})
