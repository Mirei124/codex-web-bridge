import { useState } from "react";
import { previewAddressKind, type DesktopBridge } from "@cwb/desktop-contracts";
import Button from "@douyinfe/semi-ui/lib/es/button";
import { copyMessage } from "../traces/message-actions";
import "./preview-addresses.css";

export interface PreviewAddressSource {
  label: string;
  open?: DesktopBridge["openPreviewAddress"];
  localPrimaryId?: string;
}

export function replyPreviewAddresses(text: string): string[] {
  const addresses = new Set<string>();
  for (const match of text.matchAll(/https?:\/\/[^\s<>"`“”‘’。，；、！？）（]+/giu)) {
    let parentheses = 0;
    let brackets = 0;
    const candidate = match[0];
    let end = candidate.length;
    for (let index = 0; index < candidate.length; index++) {
      switch (candidate[index]) {
        case "(":
          parentheses++;
          break;
        case ")":
          if (--parentheses < 0) end = index;
          break;
        case "[":
          brackets++;
          break;
        case "]":
          if (--brackets < 0) end = index;
          break;
      }
      if (end !== candidate.length) break;
    }
    const start = match.index;
    const prefix = text.slice(Math.max(0, start - 2), start);
    const wrapped = prefix === "](" || /[<"`'“‘（]$/.test(prefix);
    const content = candidate.slice(0, end);
    const address = prefix.endsWith("'")
      ? content.replace(/'$/, "")
      : wrapped
        ? content
        : content.replace(/[.,;!?]+$/, "");
    if (previewAddressKind(address)) addresses.add(address);
  }
  return Array.from(addresses);
}

function PreviewAddress({ address, source }: { address: string; source: PreviewAddressSource }) {
  const [status, setStatus] = useState("");
  const kind = previewAddressKind(address);
  const local = !!source.open && !!source.localPrimaryId;
  const canOpen = kind === "client" || (kind === "loopback" && local);
  return (
    <li className="preview-address">
      <code>{address}</code>
      {canOpen &&
        (source.open ? (
          <Button
            htmlType="button"
            size="small"
            theme="outline"
            type="tertiary"
            onClick={() => {
              setStatus("");
              void source.open!({ address, ...(local && { primaryInstanceId: source.localPrimaryId }) }).catch(() =>
                setStatus("无法打开预览，请复制原地址。"),
              );
            }}
          >
            打开预览
          </Button>
        ) : (
          <a href={address} target="_blank" rel="noopener noreferrer">
            打开预览
          </a>
        ))}
      <Button
        htmlType="button"
        size="small"
        theme="borderless"
        type="tertiary"
        onClick={() =>
          void copyMessage(address).then(
            () => setStatus("已复制原地址"),
            () => setStatus("请选中原地址手动复制。"),
          )
        }
      >
        复制地址
      </Button>
      <span className="muted">
        {source.label}
        {kind === "listener" ? " · 监听地址，仅可复制" : kind === "loopback" && !local ? " · 设备回环，仅可复制" : ""}
      </span>
      <span role="status">{status}</span>
    </li>
  );
}

export function ReplyPreviewAddresses({ text, source }: { text: string; source: PreviewAddressSource }) {
  const addresses = replyPreviewAddresses(text);
  if (!addresses.length) return null;
  return (
    <ul className="preview-addresses" aria-label="预览地址">
      {addresses.map((address) => (
        <PreviewAddress key={address} source={source} address={address} />
      ))}
    </ul>
  );
}
