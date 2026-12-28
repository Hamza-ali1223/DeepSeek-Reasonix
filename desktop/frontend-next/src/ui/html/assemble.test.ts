import { describe, expect, it } from "vitest";
import { assembleHtmlDocument, buildCsp, type StudioThemeTokens } from "./assemble";
import { CDN_ALLOWLIST } from "./spec";

const TOKENS: StudioThemeTokens = {
  theme: "dark",
  bg: "#161618",
  surface: "#1E1E21",
  ink: "#ECECE8",
  muted: "#9A9A94",
  border: "#2E2E32",
  accent: "#F59E0B",
  brand: "#60A5FA",
  fontSans: "Inter, sans-serif",
  fontMono: "ui-monospace, monospace",
};

describe("assembleHtmlDocument", () => {
  it("wraps fragments with doctype, CSP, theme tokens, and auto base layer", () => {
    const out = assembleHtmlDocument({
      html: "<div>Hello</div>",
      title: "Greeting",
      nonce: "nonce123",
      themeMode: "auto",
      allowCdn: false,
      returnInput: false,
      tokens: TOKENS,
    });
    expect(out).toContain("<!doctype html>");
    expect(out).toContain('http-equiv="Content-Security-Policy"');
    expect(out).toContain("default-src 'none'");
    expect(out).toContain("connect-src 'none'");
    expect(out).toContain("--rx-bg:#161618");
    expect(out).toContain("@layer reasonix-base");
    expect(out).not.toContain("window.reasonix=");
    expect(out).toContain("<div>Hello</div>");
  });

  it("injects CSP inside existing <head> of full documents without duplicating html/head", () => {
    const full = "<!doctype html><html><head><title>App</title></head><body><main>Hi</main></body></html>";
    const out = assembleHtmlDocument({
      html: full,
      title: "App",
      nonce: "nonce123",
      themeMode: "standalone",
      allowCdn: false,
      returnInput: true,
      tokens: TOKENS,
    });
    const headStart = out.indexOf("<head>");
    const cspIdx = out.indexOf("Content-Security-Policy");
    const titleIdx = out.indexOf("<title>App</title>");
    expect(headStart).toBeGreaterThan(-1);
    expect(cspIdx).toBeGreaterThan(headStart);
    expect(cspIdx).toBeLessThan(titleIdx);
    expect(out).toContain("--rx-bg:#161618");
    expect(out).not.toContain("@layer reasonix-base");
    expect(out).toContain("window.reasonix=Object.freeze({sendInput:");
  });

  it("handles <head>-less documents cleanly", () => {
    const html = "<html><body><h1>No head</h1></body></html>";
    const out = assembleHtmlDocument({
      html,
      title: "NoHead",
      nonce: "n1",
      themeMode: "auto",
      allowCdn: false,
      returnInput: false,
      tokens: TOKENS,
    });
    expect(out).toContain("<html><head><meta charset=\"utf-8\"><meta http-equiv=\"Content-Security-Policy\"");
    expect(out).toContain("<body><h1>No head</h1></body>");
  });

  it("does not get tricked by literal </head> or <head> inside <script> or <template>", () => {
    const tricky = [
      "<!doctype html><html><head><title>Safe</title></head><body>",
      "<script>const x = '<head>fake</head>';</script>",
      "<template><head>fake2</head></template>",
      "</body></html>",
    ].join("");
    const out = assembleHtmlDocument({
      html: tricky,
      title: "Safe",
      nonce: "n2",
      themeMode: "auto",
      allowCdn: false,
      returnInput: false,
      tokens: TOKENS,
    });
    expect(out).toContain("const x = '<head>fake</head>';");
    expect(out).toContain("<template><head>fake2</head></template>");
    const realHeadIdx = out.indexOf("<head>");
    const cspIdx = out.indexOf("Content-Security-Policy");
    const scriptIdx = out.indexOf("<script>const x");
    expect(cspIdx).toBeGreaterThan(realHeadIdx);
    expect(cspIdx).toBeLessThan(scriptIdx);
  });

  it("widens only script-src, style-src, and font-src to the 4 curated CDN hosts when approved", () => {
    const offline = buildCsp(false);
    const cdn = buildCsp(true);
    for (const host of CDN_ALLOWLIST) {
      expect(offline).not.toContain(host);
      expect(cdn).toContain(host);
    }
    expect(cdn).toContain("connect-src 'none'");
    expect(cdn).toContain("img-src data:");
    expect(cdn).toContain("base-uri 'none'");
    expect(cdn).toContain("form-action 'none'");
    expect(cdn).toContain("object-src 'none'");
  });
});
