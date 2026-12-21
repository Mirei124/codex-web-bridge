import { useId } from "react";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { Folder } from "lucide-react";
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
        <Button
          type="button"
          variant="outline"
          aria-label="选择工作目录"
          aria-describedby={`${id}-label`}
          disabled={disabled || picking}
          aria-busy={picking}
          onClick={choose}
        >
          <Folder aria-hidden />
          选择目录
        </Button>
        {useDefaults && (
          <Button
            type="button"
            size="sm"

            variant="ghost"
            disabled={disabled || picking}
            onClick={useDefaults}
          >
            重新采用默认目录
          </Button>
        )}
      </div>
    </div>
  );
}
