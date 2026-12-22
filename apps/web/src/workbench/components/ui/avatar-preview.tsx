/** A large current-image preview for a choice of avatar. */
export function AvatarPreview({ label, image, fallback }: { label: string; image?: string; fallback: string }) {
  return (
    <span
      role="img"
      aria-label={label}
      data-slot="avatar-preview"
      className="grid size-16 shrink-0 place-items-center overflow-hidden rounded-lg border border-border bg-background text-2xl font-semibold text-primary"
    >
      {image ? <img src={image} alt="" className="size-full object-contain" /> : fallback}
    </span>
  );
}
