/** Rename only the entry's graph identity; asset paths and original bytes stay unchanged. */
export function desktopValidationManifest(manifest) {
  if (
    !manifest ||
    typeof manifest !== "object" ||
    Array.isArray(manifest) ||
    !Object.hasOwn(manifest, "desktop.html") ||
    Object.hasOwn(manifest, "dashboard.html")
  )
    throw Error("Invalid Desktop UI entry identity");
  return Object.fromEntries(
    Object.entries(manifest).map(([key, value]) => [
      key === "desktop.html" ? "dashboard.html" : key,
      value && typeof value === "object" && !Array.isArray(value)
        ? Object.fromEntries(
            Object.entries(value).map(([field, data]) => [
              field,
              ["imports", "dynamicImports"].includes(field) && Array.isArray(data)
                ? data.map((entry) => (entry === "desktop.html" ? "dashboard.html" : entry))
                : data,
            ]),
          )
        : value,
    ]),
  );
}
