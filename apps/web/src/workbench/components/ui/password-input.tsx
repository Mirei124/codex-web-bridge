// Composes Radix Password Toggle Field with the shadcn Input Group (MIT).
import * as PasswordToggleField from "@radix-ui/react-password-toggle-field";
import { Eye, EyeOff } from "lucide-react";
import { useEffect, useRef, useState, type ComponentPropsWithoutRef } from "react";
import { IconButton } from "./icon-button";
import { InputGroup, InputGroupAddon, InputGroupInput } from "./input-group";

export function PasswordInput({
  id,
  showLabel,
  hideLabel,
  ...props
}: Omit<ComponentPropsWithoutRef<typeof InputGroupInput>, "type"> & {
  id: string;
  showLabel: string;
  hideLabel: string;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const form = input.current?.form;
    const ownerWindow = input.current?.ownerDocument.defaultView;
    if (!form || !ownerWindow) return;

    const hide = () => setVisible(false);
    const hideAfterLeaving = (event: FocusEvent) => {
      const next = event.relatedTarget;
      if (!(next instanceof ownerWindow.Node) || !form.contains(next)) hide();
    };
    form.addEventListener("focusout", hideAfterLeaving);
    form.addEventListener("submit", hide);
    ownerWindow.addEventListener("blur", hide);
    return () => {
      form.removeEventListener("focusout", hideAfterLeaving);
      form.removeEventListener("submit", hide);
      ownerWindow.removeEventListener("blur", hide);
    };
  }, []);

  const label = visible ? hideLabel : showLabel;
  return (
    <PasswordToggleField.Root visible={visible} onVisibilityChange={setVisible}>
      <InputGroup layout="single-line">
        <PasswordToggleField.Input id={id} asChild>
          <InputGroupInput {...props} ref={input} />
        </PasswordToggleField.Input>
        <InputGroupAddon align="inline-end">
          <PasswordToggleField.Toggle asChild aria-label={label} aria-controls={id} disabled={props.disabled}>
            <IconButton
              size="icon-sm"
              label={label}
              icon={<PasswordToggleField.Icon visible={<EyeOff />} hidden={<Eye />} />}
            />
          </PasswordToggleField.Toggle>
        </InputGroupAddon>
      </InputGroup>
    </PasswordToggleField.Root>
  );
}
