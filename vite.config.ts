import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig(({ command }) => ({
  base: process.env.VITE_BASE || (command === "build" ? "/schedule/" : "/"),
  plugins: [react()],
  server: {
    host: "127.0.0.1",
    port: 5173,
    strictPort: true,
    fs: { strict: false },
    watch: { ignored: ["**/_peek.mjs"] },
    proxy: {
      "/api": "http://127.0.0.1:3001",
    },
  },
}));
