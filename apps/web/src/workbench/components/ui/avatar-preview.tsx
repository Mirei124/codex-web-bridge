import { cn } from "../../lib/utils";

export type AvatarSize = "small" | "default" | "title" | "large";

export function AvatarDisplay({
  label,
  image,
  fallback,
  size = "default",
  contain = false,
  className,
  animal,
}: {
  label?: string;
  image?: string;
  fallback: string;
  size?: AvatarSize;
  contain?: boolean;
  className?: string;
  animal?: boolean;
}) {
  return (
    <span
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      data-slot={size === "large" ? "avatar-preview" : "avatar"}
      data-size={size}
      data-animal={animal || undefined}
      className={cn(
        "grid shrink-0 place-items-center overflow-hidden rounded-lg border border-border bg-muted text-primary font-semibold",
        size === "small"
          ? "size-6 text-xs"
          : size === "title"
            ? "size-12 text-lg"
            : size === "large"
              ? "size-16 text-2xl bg-background"
              : "size-8 text-sm",
        className,
      )}
    >
      {image ? (
        <img
          src={image}
          alt=""
          className={cn("size-full rounded-[inherit]", contain ? "object-contain" : "object-cover")}
        />
      ) : (
        fallback
      )}
    </span>
  );
}

/** A large current-image preview for a choice of avatar. */
export function AvatarPreview({ label, image, fallback }: { label: string; image?: string; fallback: string }) {
  return <AvatarDisplay label={label} image={image} fallback={fallback} size="large" contain />;
}
