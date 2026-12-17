import { useId } from "react";
import { Button } from "../../components/ui/button";
import { Folder } from "lucide-react";
import "./directory-control.css";

export function QuickDirectoryControl({
  path,
  deviceLabel,
  disabled,
  picking,
  choose,
  useDefaults,
}: {
  path: string;
  deviceLabel: string;
  disabled: boolean;
  picking: boolean;
  choose(): void;
  useDefaults?: () => void;
}) {
  const id = useId();
  return (
    <div className="quick-directory-control">
      <span id={`${id}-label`} className="quick-directory-label">
        工作目录 · {deviceLabel}
      </span>
      <div className="quick-directory-row">
        <Button
          type="button"
          className="quick-directory-select"

          variant="outline"

          aria-label="选择工作目录"
          aria-describedby={`${id}-label ${id}-path`}
          title={path}
          disabled={disabled || picking}
          aria-busy={picking}
          onClick={choose}
        >
          <Folder aria-hidden />
          <span id={`${id}-path`} className="quick-directory-path">
            {path || "尚未选择目录"}
          </span>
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
