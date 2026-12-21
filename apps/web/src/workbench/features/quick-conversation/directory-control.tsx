import { useId } from "react";
import { IconButton } from "../../components/ui/icon-button";
import { Input } from "../../components/ui/input";
import { Folder, RotateCcw } from "lucide-react";
import "./directory-control.css";

export function QuickDirectoryControl({
  path,
  deviceLabel,
  disabled,
  picking,
  change,
  choose,
  useDefaults,
}: {
  path: string;
  deviceLabel: string;
  disabled: boolean;
  picking: boolean;
  change(path: string): void;
  choose(): void;
  useDefaults?: () => void;
}) {
  const id = useId();
  return (
    <div className="quick-directory-control">
      <label id={`${id}-label`} htmlFor={id} className="quick-directory-label">
        工作目录 · {deviceLabel}
      </label>
      <div className="quick-directory-row">
        <Input
          id={id}
          name="cwd"
          value={path}
          title={path}
          placeholder="请输入执行设备上的绝对目录"
          required
          disabled={disabled || picking}
          aria-invalid={!path.trim()}
          onChange={(event) => change(event.target.value)}
        />
        <IconButton
          type="button"
          variant="outline"
          label="选择工作目录"
          icon={<Folder aria-hidden />}
          aria-describedby={`${id}-label`}
          disabled={disabled || picking}
          aria-busy={picking}
          onClick={choose}
        />
        {useDefaults && (
          <IconButton
            type="button"
            variant="outline"
            label="重新采用默认目录"
            icon={<RotateCcw aria-hidden />}
            disabled={disabled || picking}
            onClick={useDefaults}
          />
        )}
      </div>
    </div>
  );
}
