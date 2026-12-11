import { defineConfig } from "cf/config";

export default defineConfig({
  worker: {
    name: "shoot-call-trainer",
    compatibilityDate: "2026-12-11",
    domains: ["shoot-call-trainer.usbharu.dev"],
  },
});
