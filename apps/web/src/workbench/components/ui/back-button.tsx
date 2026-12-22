import { ArrowLeft } from "lucide-react";
import { Button } from "./button";

export interface BackAction {
  label: string;
  onBack: () => void;
  disabled?: boolean;
}

export function BackButton({ label, onBack, disabled }: BackAction) {
  return (
    <Button className="self-start" type="button" variant="ghost" size="sm" disabled={disabled} onClick={onBack}>
      <ArrowLeft aria-hidden />
      {label}
    </Button>
  );
}
