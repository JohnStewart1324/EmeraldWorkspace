import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  // Routes such as /admin/analytics must load assets from the site root.
  // A relative base would resolve ./assets to /admin/assets on nested routes.
  base: "/",
  plugins: [react()],
  server: {
    host: "127.0.0.1",
    port: 5173,
    strictPort: true
  }
});
