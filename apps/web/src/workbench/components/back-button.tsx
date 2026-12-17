import { ArrowLeft } from "lucide-react";
import { Button } from "./ui/button";

export interface BackAction {
  label: string;
  onBack: () => void;
}

export function BackButton({ label, onBack }: BackAction) {
  return (
    <Button type="button" variant="ghost" size="sm" onClick={onBack}>
      <ArrowLeft aria-hidden />
      {label}
    </Button>
  );
}
