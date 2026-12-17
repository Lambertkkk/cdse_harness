import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import tailwind from "@tailwindcss/vite";
import { fileURLToPath } from "node:url";

export default defineConfig({
  base: "./",
  plugins: [react(), tailwind()],
  // Cilo 组件源码用 `@/…` 引用（@/components/cilo/…、@/lib/utils），
  // 这里把 @ 映射到 frontend/src，与 tsconfig 的 paths 保持一致。
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./frontend/src", import.meta.url)),
    },
  },
  publicDir: "build",   // build/icon*.png 随构建复制到 dist，供 favicon 使用
  test: {
    environment: "node",
    include: ["frontend/src/**/*.test.{ts,tsx}"],
  },
  server: { port: 5183, strictPort: true },
  build: {
    target: "chrome120",
    outDir: "frontend/dist",
    // three.js 只在打开 3D 查看器时才需要，单独切出去避免拖慢首屏
    rollupOptions: {
      output: {
        manualChunks: {
          three: ["three"],
          // Radix 全家桶体积可观且很少变动，单独切块利于缓存命中
          radix: [
            "@radix-ui/react-dialog",
            "@radix-ui/react-dropdown-menu",
            "@radix-ui/react-scroll-area",
            "@radix-ui/react-select",
            "@radix-ui/react-separator",
            "@radix-ui/react-slot",
            "@radix-ui/react-switch",
            "@radix-ui/react-tabs",
            "@radix-ui/react-tooltip",
          ],
        },
      },
    },
    chunkSizeWarningLimit: 900,
  },
});
