/** Display-only preferences. No Server identity, credentials or execution state. */
export interface BrowserChromePreferences {
  railWidth: number;
  sidebarWidth: number;
  sidebarCollapsed: boolean;
}
export interface BrowserChromeViewport {
  width: number;
  height: number;
  zoom: number;
}
export interface CanonicalBrowserChrome {
  sidebarVisible: boolean;
  generation: number;
  preferences: BrowserChromePreferences;
  effective: BrowserChromePreferences & { left: number; top: number; workspaceHidden: boolean };
  viewport: BrowserChromeViewport;
}
export interface ConfigureBrowserChrome {
  sidebarVisible: boolean;
  requestId: string;
  expectedGeneration: number;
  preferences: BrowserChromePreferences;
}
export const browserChromePolicy = {
  railCollapsed: 50,
  railExpandedMin: 160,
  railMax: 200,
  railSnap: 105,
  sidebarMin: 196,
  sidebarMax: 420,
  centralMin: 240,
  narrowContent: 900,
  top: 224,
  narrowTop: 304,
} as const;
export const defaultBrowserChrome: BrowserChromePreferences = {
  railWidth: 50,
  sidebarWidth: 228,
  sidebarCollapsed: false,
};
const invalid = (): never => {
  throw Object.assign(Error("布局尺寸或字段无效。"), { statusCode: 400 });
};
/** Shared finite policy; main independently owns the authoritative generation/viewport. */
export function normalizeBrowserChrome(value: BrowserChromePreferences): BrowserChromePreferences {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    Object.keys(value).length !== 3 ||
    Object.keys(value).some((key) => !["railWidth", "sidebarWidth", "sidebarCollapsed"].includes(key)) ||
    ![value.railWidth, value.sidebarWidth].every((n) => Number.isSafeInteger(n) && n >= 0 && n <= 4096) ||
    typeof value.sidebarCollapsed !== "boolean"
  )
    invalid();
  const policy = browserChromePolicy;
  return {
    railWidth:
      value.railWidth < policy.railSnap
        ? policy.railCollapsed
        : Math.max(policy.railExpandedMin, Math.min(policy.railMax, value.railWidth)),
    sidebarWidth: Math.max(policy.sidebarMin, Math.min(policy.sidebarMax, value.sidebarWidth)),
    sidebarCollapsed: value.sidebarCollapsed,
  };
}
export function canonicalBrowserChrome(
  preferences: BrowserChromePreferences,
  viewport: BrowserChromeViewport,
  generation: number,
  sidebarVisible = true,
): CanonicalBrowserChrome {
  if (
    typeof sidebarVisible !== "boolean" ||
    !Number.isSafeInteger(generation) ||
    generation < 1 ||
    ![viewport.width, viewport.height, viewport.zoom].every(Number.isFinite) ||
    viewport.width < 0 ||
    viewport.height < 0 ||
    viewport.zoom <= 0 ||
    viewport.zoom > 8
  )
    invalid();
  const preferred = normalizeBrowserChrome(preferences),
    policy = browserChromePolicy;
  const collapsed = preferred.sidebarCollapsed || !sidebarVisible;
  let railWidth = preferred.railWidth;
  if (
    (collapsed && viewport.width - railWidth < policy.centralMin) ||
    (!collapsed && viewport.width - railWidth < policy.sidebarMin)
  )
    railWidth = policy.railCollapsed;
  railWidth = Math.min(railWidth, Math.max(0, Math.floor(viewport.width)));
  const navigationOnly = !collapsed && viewport.width - railWidth - preferred.sidebarWidth < policy.centralMin;
  const sidebarWidth = collapsed
    ? 0
    : navigationOnly
      ? Math.max(0, viewport.width - railWidth)
      : preferred.sidebarWidth;
  const left = Math.min(viewport.width, railWidth + sidebarWidth);
  const top = Math.min(viewport.height, viewport.width - left < policy.narrowContent ? policy.narrowTop : policy.top);
  return {
    generation,
    sidebarVisible,
    preferences: preferred,
    effective: {
      railWidth,
      sidebarWidth,
      sidebarCollapsed: collapsed,
      workspaceHidden: navigationOnly || viewport.width - left < 32,
      left,
      top,
    },
    viewport: { ...viewport },
  };
}
export function validateConfigureBrowserChrome(value: ConfigureBrowserChrome): ConfigureBrowserChrome {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    Object.keys(value).length !== 4 ||
    typeof value.sidebarVisible !== "boolean" ||
    Object.keys(value).some(
      (key) => !["requestId", "expectedGeneration", "preferences", "sidebarVisible"].includes(key),
    ) ||
    typeof value.requestId !== "string" ||
    !/^[a-zA-Z0-9_-]{1,100}$/.test(value.requestId) ||
    !Number.isSafeInteger(value.expectedGeneration) ||
    value.expectedGeneration < 1
  )
    invalid();
  return {
    sidebarVisible: value.sidebarVisible,
    requestId: value.requestId,
    expectedGeneration: value.expectedGeneration,
    preferences: normalizeBrowserChrome(value.preferences),
  };
}
