import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../../components/ui/select";

export function ExecutionOptionsSelect({
  labelledBy,
  value,
  disabled,
  choices,
  onChange,
  onOpenChange,
}: {
  labelledBy: string;
  value: string;
  disabled?: boolean;
  choices: readonly { value: string; label: string }[];
  onChange(value: string): void;
  onOpenChange(open: boolean): void;
}) {
  return (
    <Select value={value} disabled={disabled} onOpenChange={onOpenChange} onValueChange={onChange}>
      <SelectTrigger aria-labelledby={labelledBy}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent className="execution-options-select-content">
        {choices.map((choice) => (
          <SelectItem key={choice.value} value={choice.value}>
            {choice.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
