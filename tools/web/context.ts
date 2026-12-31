import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium, type Browser, type BrowserContext, type Request, type Route } from "playwright";

// Browser processes receive no writer environment, task home or persistent profile.
export async function launchObserver(timeoutMs = 30_000) {
  const home = mkdtempSync(join(tmpdir(), "hecue-browser-"));
  const cleanup = () => rmSync(home, { recursive: true, force: true });
  try {
    const browser = await chromium.launch({
      timeout: timeoutMs,
      chromiumSandbox: true,
      env: { HOME: home, TMPDIR: home, PATH: "/usr/bin:/bin" },
      args: [
        "--host-resolver-rules=MAP * ~NOTFOUND",
        "--force-webrtc-ip-handling-policy=disable_non_proxied_udp",
        "--disable-quic",
      ],
    });
    browser.once("disconnected", cleanup);
    return browser;
  } catch (error) {
    cleanup();
    throw error;
  }
}

export function observerContext(browser: Browser, viewport: { width: number; height: number }, downloads: boolean) {
  return browser.newContext({
    viewport, acceptDownloads: downloads, locale: "en-US", deviceScaleFactor: 1,
    offline: true, serviceWorkers: "block", permissions: [],
  });
}

type Reply = Parameters<Route["fulfill"]>[0];

// Mock responses are the only network inputs for either single-page example.
export async function serveExample(
  context: BrowserContext, origin: string, html: Buffer, downloads: boolean,
  resource: (path: string, request: Request) => Promise<Reply | undefined>,
  blocked: () => void,
) {
  await context.routeWebSocket(/.*/, socket => {
    blocked();
    return socket.close();
  });
  await context.route("**/*", async route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.href === origin + url.pathname) {
      if (url.pathname === "/" && request.method() === "GET") {
        return route.fulfill({
          contentType: "text/html; charset=utf-8", body: html,
          headers: {
            "content-security-policy": "default-src 'none'; img-src 'self'; connect-src 'self'; "
              + "style-src 'unsafe-inline'; script-src 'unsafe-inline'; worker-src 'none'; "
              + "form-action 'none'; base-uri 'none'; frame-ancestors 'none'; "
              + "sandbox allow-scripts allow-same-origin " + (downloads ? "allow-downloads" : "allow-forms"),
            "permissions-policy": "geolocation=(), camera=(), microphone=(), clipboard-read=(), clipboard-write=(), "
              + "display-capture=(), payment=(), usb=(), serial=(), hid=()",
            "x-dns-prefetch-control": "off",
          },
        });
      }
      const reply = await resource(url.pathname, request);
      if (reply) return route.fulfill(reply);
    }
    blocked();
    return route.abort("blockedbyclient");
  });
}
