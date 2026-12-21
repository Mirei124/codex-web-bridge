export async function copyMessage(
  text: string,
  document = globalThis.document,
  native?: (text: string) => Promise<void>,
) {
  if (native) return native(text);
  const window = document.defaultView;
  const clipboard = window?.navigator.clipboard;
  if (clipboard?.writeText) {
    try {
      await clipboard.writeText(text);
    } catch {
      throw Error("剪贴板写入被拒绝。请选中文字后使用系统复制快捷键，或检查浏览器的站点权限。");
    }
    return;
  }
  // Explicit HTTP support: keep this fallback synchronous within the user's click activation.
  const active = document.activeElement,
    selection = window?.getSelection(),
    ranges = selection
      ? Array.from({ length: selection.rangeCount }, (_, index) => selection.getRangeAt(index).cloneRange())
      : [];
  const field = document.createElement("textarea");
  field.value = text;
  field.readOnly = true;
  field.style.cssText = "position:fixed;inset:0;opacity:0;pointer-events:none";
  document.body.append(field);
  field.select();
  try {
    if (typeof document.execCommand !== "function" || !document.execCommand("copy"))
      throw Error("剪贴板不可用，请选中文字手动复制，或使用 HTTPS 访问。");
  } finally {
    field.remove();
    if (active instanceof (window?.HTMLElement ?? HTMLElement)) active.focus({ preventScroll: true });
    if (selection) {
      selection.removeAllRanges();
      for (const range of ranges) selection.addRange(range);
    }
  }
}
/** Native clipboard for trusted workbench renderers, browser fallback otherwise. */
export function copyWorkbenchMessage(text: string, owner: Document) {
  const native = globalThis.window.workbench?.copyWorkbenchText;
  return copyMessage(
    text,
    owner,
    native &&
      (async (value) => {
        if (!(await native(value)).ok) throw Error("复制失败，请选中文字后使用系统复制快捷键。");
      }),
  );
}
