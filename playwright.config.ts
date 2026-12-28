import { defineConfig } from "@playwright/test";

export default defineConfig({ testDir: "./browser", workers: 1 });
