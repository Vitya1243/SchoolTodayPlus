import { defineConfig } from "@playwright/test";

const sizes = [
  ["phone", 390, 844, true, "dark"],
  ["tablet", 820, 1180, true, "light"],
  ["desktop", 1440, 900, false, "light"],
];

export default defineConfig({
  testDir: "./test",
  testMatch: "*.browser.mjs",
  outputDir: "dist/browser",
  workers: 2,
  timeout: 45_000,
  use: { trace: "retain-on-failure", screenshot: "only-on-failure" },
  projects: ["chromium", "webkit"].flatMap((browserName) =>
    sizes.map(([size, width, height, hasTouch, colorScheme]) => ({
      name: browserName + "-" + size,
      use: {
        browserName,
        viewport: { width, height },
        isMobile: hasTouch,
        hasTouch,
        colorScheme,
        // Exercise the full macOS Chromium compositor in headless mode too.
        ...(browserName === "chromium" &&
        process.platform === "darwin" &&
        !process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE
          ? { channel: "chromium" }
          : {}),
        launchOptions:
          browserName === "chromium" &&
          process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE
            ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE }
            : {},
      },
    })),
  ),
});
