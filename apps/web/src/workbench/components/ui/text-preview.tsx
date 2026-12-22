/** Read-only, keyboard-scrollable raw text. */
export function TextPreview({ label, text }: { label: string; text: string }) {
  return (
    <pre
      data-slot="text-preview"
      className="min-w-0 max-w-full overflow-auto whitespace-pre rounded-md border border-input bg-card p-3 font-mono text-sm text-card-foreground"
      role="region"
      aria-label={label}
      tabIndex={0}
    >
      <code>{text}</code>
    </pre>
  );
}
