import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  base: "/caderno-de-expressoes/v2/",
  plugins: [react()],
  server: { port: 5173, strictPort: true, fs: { allow: [".."] } },
});
