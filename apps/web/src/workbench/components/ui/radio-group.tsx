// Radix Radio Group supplies single selection and roving keyboard focus.
import * as RadioGroupPrimitive from "@radix-ui/react-radio-group";
import { forwardRef, type ComponentProps, type ElementRef } from "react";

export const RadioGroup = forwardRef<
  ElementRef<typeof RadioGroupPrimitive.Root>,
  ComponentProps<typeof RadioGroupPrimitive.Root>
>(({ onKeyDownCapture, loop = true, ...props }, ref) => (
  <RadioGroupPrimitive.Root
    ref={ref}
    loop={loop}
    onKeyDownCapture={(event) => {
      onKeyDownCapture?.(event);
      const group = event.currentTarget;
      // Radix defers focus until after keydown. A quick keyup can suppress selection.
      // Keep focus and activation together in the owning window.
      if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End"].includes(event.key)) return;
      const items = Array.from(group.querySelectorAll<HTMLElement>('[role="radio"]')).filter(
        (item) => item.closest('[role="radiogroup"]') === group && !item.matches(':disabled, [aria-disabled="true"]'),
      );
      const index = items.indexOf(event.target as HTMLElement);
      if (index < 0) return;
      event.preventDefault();
      event.stopPropagation();
      const rtl = group.ownerDocument.defaultView?.getComputedStyle(group).direction === "rtl";
      const nextKey = rtl ? "ArrowLeft" : "ArrowRight";
      const direction = event.key === nextKey || event.key === "ArrowDown" ? 1 : -1;
      const nextIndex = event.key === "Home" ? 0 : event.key === "End" ? items.length - 1 : index + direction;
      const next = items[loop ? (nextIndex + items.length) % items.length : nextIndex];
      next?.focus();
      if (event.key !== "Home" && event.key !== "End") next?.click();
    }}
    {...props}
  />
));
RadioGroup.displayName = "RadioGroup";
export const RadioGroupItem = RadioGroupPrimitive.Item;
