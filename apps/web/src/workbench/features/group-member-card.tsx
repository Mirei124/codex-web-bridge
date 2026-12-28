import { useId } from "react";
import { AgentAvatar } from "./agent-profile";
import { ComposerFloating } from "../components/composer-floating";
import { Button } from "../components/ui/button";
import { FloatingPanelBody } from "../components/ui/floating-panel";
import { FieldDescription } from "../components/ui/field-description";

export function GroupMemberCard({
  anchor,
  name,
  avatar,
  status,
  device,
  engine,
  cwd,
  close,
  onMention,
  onDetails,
  onPrivate,
}: {
  anchor: HTMLElement;
  name: string;
  avatar?: string | null;
  status: string;
  device?: string;
  engine?: string;
  cwd?: string;
  close(restoreFocus: boolean): void;
  onMention?: () => void;
  onDetails?: () => void;
  onPrivate?: () => void;
}) {
  const heading = useId();
  return (
    <ComposerFloating anchor={anchor} close={close} focusOnOpen>
      <FloatingPanelBody role="dialog" aria-labelledby={heading} className="shrink-0 wrap-anywhere">
        <div className="flex min-w-0 items-center gap-2">
          <AgentAvatar size="small" agent={{ name, avatar: avatar ?? undefined }} />
          <div className="min-w-0">
            <h3 id={heading}>{name}</h3>
            <FieldDescription>{status}</FieldDescription>
          </div>
        </div>
        <dl className="grid min-w-0 gap-1">
          {[
            ["执行设备", device],
            ["引擎", engine],
            ["工作目录", cwd],
          ].map(([label, value]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>
                <FieldDescription>{value ?? "不可用"}</FieldDescription>
              </dd>
            </div>
          ))}
        </dl>
        <div className="flex flex-wrap gap-1">
          {onMention && (
            <Button type="button" size="sm" variant="ghost" onClick={onMention}>
              提及该成员
            </Button>
          )}
          {onDetails && (
            <Button type="button" size="sm" variant="ghost" onClick={onDetails}>
              成员详情
            </Button>
          )}
          {onPrivate && (
            <Button type="button" size="sm" variant="outline" onClick={onPrivate}>
              与该 Agent 私聊
            </Button>
          )}
          <Button type="button" size="sm" variant="ghost" onClick={() => close(true)}>
            关闭名片
          </Button>
        </div>
      </FloatingPanelBody>
    </ComposerFloating>
  );
}
