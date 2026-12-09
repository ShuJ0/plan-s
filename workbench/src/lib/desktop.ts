const browserCapabilities: DesktopCapabilities = {
  host: {
    platform: "other",
    label: "Browser",
    session: "unknown",
    packaged: false,
  },
  windowChrome: "native",
  screenPreview: {
    available: false,
    interaction: "none",
    reasonCode: "desktop-app-required",
  },
  dictation: {
    available: false,
    engine: "none",
    onDevice: false,
    reasonCode: "desktop-app-required",
  },
  localComputer: {
    available: false,
    support: "unsupported",
    enabled: false,
    status: "unavailable",
    reasonCode: "desktop-app-required",
  },
};

/** The bridge the Electron preload injects; absent in the browser. */
export type DesktopBridge = NonNullable<Window["ogb"]>;

let fake: { bridge: Window["ogb"] } | null = null;

/** This page's desktop bridge, or undefined in the browser. All renderer code reads the bridge through this port. */
export function desktop(): Window["ogb"] {
  if (fake) return fake.bridge;
  return typeof window === "undefined" ? undefined : window.ogb;
}

/** Tests only: stand in a bridge (null for none) until resetFakeDesktop(). */
export function installFakeDesktop(bridge: Partial<DesktopBridge> | null): void {
  fake = { bridge: (bridge ?? undefined) as Window["ogb"] };
}

/** Tests only: return desktop() to the page's own bridge. */
export function resetFakeDesktop(): void {
  fake = null;
}

let cached: DesktopCapabilities | null = null;
let cacheRevision = 0;

export function initialDesktopCapabilities(): DesktopCapabilities {
  const platform = desktop()?.platform;
  if (!platform) return browserCapabilities;
  const isMac = platform === "darwin";
  const isWindows = platform === "win32";
  const fishListening = platform === "linux";
  const dictation: DesktopCapabilities["dictation"] = {
    available: isMac || isWindows || fishListening,
    engine: isMac ? "apple-speech" : isWindows ? "windows-speech" : fishListening ? "fish-audio" : "none",
    onDevice: isMac || isWindows,
  };
  if (!dictation.available) dictation.reasonCode = "unsupported-platform";
  return {
    ...browserCapabilities,
    host: {
      ...browserCapabilities.host,
      platform: platform === "darwin" || platform === "linux" || platform === "win32" ? platform : "other",
      label: platform === "darwin" ? "macOS" : platform === "linux" ? "Linux" : platform === "win32" ? "Windows" : "Desktop",
    },
    windowChrome: isMac ? "mac-inset" : platform === "win32" ? "win-caption" : "native",
    dictation,
  };
}

export async function loadDesktopCapabilities(): Promise<DesktopCapabilities> {
  if (cached) return cached;
  const bridge = desktop();
  if (!bridge?.getCapabilities) return browserCapabilities;
  const revisionAtStart = cacheRevision;
  let loaded: DesktopCapabilities;
  try {
    loaded = await bridge.getCapabilities();
  } catch {
    loaded = browserCapabilities;
  }
  // An IPC push may have delivered newer readiness meanwhile; never let this older response replace it.
  if (cacheRevision !== revisionAtStart && cached) return cached;
  cached = loaded;
  return cached;
}

export function desktopCapabilitiesNow(): DesktopCapabilities {
  return cached ?? initialDesktopCapabilities();
}

export function cacheDesktopCapabilities(capabilities: DesktopCapabilities): DesktopCapabilities {
  cacheRevision += 1;
  cached = capabilities;
  return capabilities;
}

/** The desktop bridge that saves a switch with its approval reset to Ask. A paired desktop has none: its own app runs no
 * server behind that bridge, so the host takes the switch over HTTP. */
export function askResetBridge() {
  const bridge = desktop();
  return bridge?.remoteClient?.active ? undefined : bridge?.approvals;
}
