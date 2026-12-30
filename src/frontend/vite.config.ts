import { defineConfig } from "vite";
import react from "@vitejs/plugin-react-swc";
import { VitePWA } from "vite-plugin-pwa";
import path from "path";
import { fileURLToPath } from "url";
import { thirdPartyLicenses } from "./scripts/third-party-licenses";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const getPackageName = (id: string) => {
  const normalizedId = id.replace(/\\/g, "/");
  const nodeModulesIndex = normalizedId.lastIndexOf("/node_modules/");

  if (nodeModulesIndex === -1) {
    return undefined;
  }

  const packagePath = normalizedId.slice(nodeModulesIndex + "/node_modules/".length);
  const segments = packagePath.split("/");

  return packagePath.startsWith("@") ? `${segments[0]}/${segments[1]}` : segments[0];
};

// https://vitejs.dev/config/
export default defineConfig({
  server: {
    host: "::",
    port: 8080,
  },
  plugins: [
    react(),
    thirdPartyLicenses(__dirname),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['favicon.ico', 'favicon.svg', 'apple-touch-icon.png', 'robots.txt'],
      manifest: {
        name: 'Budgeting Dashboard',
        short_name: 'Budget',
        description: 'Personal budgeting and expense tracking dashboard',
        start_url: '/dashboard',
        display: 'standalone',
        background_color: '#0b0c0e',
        theme_color: '#0b0c0e',
        orientation: 'portrait-primary',
        icons: [
          { src: '/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: '/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
          { src: '/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,ico,png,svg,woff,woff2}'],
        // The licence notices are long and nobody needs them offline.
        globIgnores: ['**/LicencesPage-*.js'],
        navigateFallback: 'index.html',
        // A plain file, not an app route: opening it must not give the app instead.
        navigateFallbackDenylist: [/^\/third-party-licenses\.txt$/],
        // Don't cache authenticated API responses — SW only handles the app shell
        runtimeCaching: [],
      },
    }),
  ],
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes("commonjsHelpers")) {
            return "vendor-common";
          }

          const packageName = getPackageName(id);

          if (!packageName) {
            return;
          }

          if (["react", "react-dom", "react-router-dom", "scheduler"].includes(packageName)) {
            return "vendor-react";
          }

          if (packageName === "@tanstack/react-query") {
            return "vendor-query";
          }

          if (
            packageName === "recharts" ||
            packageName === "react-smooth" ||
            packageName === "react-resize-detector" ||
            packageName === "recharts-scale" ||
            packageName === "victory-vendor" ||
            packageName.startsWith("d3-")
          ) {
            return "vendor-charts";
          }

          if (packageName.startsWith("@radix-ui/") || packageName === "cmdk") {
            return "vendor-radix";
          }

          if (packageName === "framer-motion") {
            return "vendor-motion";
          }

          if (packageName === "lucide-react") {
            return "vendor-icons";
          }
        },
      },
    },
  },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
    extensions: [".mjs", ".js", ".mts", ".ts", ".jsx", ".tsx", ".json"],
  },
});
