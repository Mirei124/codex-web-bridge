import { useState } from "react";
import { previewAddressKind, type DesktopBridge } from "@cwb/desktop-contracts";
import { Button } from "../../components/ui/button";
import { copyWorkbenchMessage } from "../../components/clipboard";
import {
  Attachment,
  AttachmentGroup,
  AttachmentContent,
  AttachmentTitle,
  AttachmentDescription,
  AttachmentActions,
} from "../../components/ui/attachment";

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
    <Attachment asChild>
      <li>
        <AttachmentContent>
          <AttachmentTitle>
            <code>{address}</code>
          </AttachmentTitle>
          <AttachmentDescription>
            {source.label}
            {kind === "listener"
              ? " · 监听地址，仅可复制"
              : kind === "loopback" && !local
                ? " · 设备回环，仅可复制"
                : ""}
          </AttachmentDescription>
          {!!status && <AttachmentDescription role="status">{status}</AttachmentDescription>}
        </AttachmentContent>
        <AttachmentActions>
          {canOpen &&
            (source.open ? (
              <Button
                type="button"
                size="sm"
                variant="outline"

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
              <Button asChild size="sm" variant="outline">
                <a href={address} target="_blank" rel="noopener noreferrer">
                  打开预览
                </a>
              </Button>
            ))}
          <Button
            type="button"
            size="sm"
            variant="ghost"

            onClick={(event) =>
              void copyWorkbenchMessage(address, event.currentTarget.ownerDocument).then(
                () => setStatus("已复制原地址"),
                () => setStatus("请选中原地址手动复制。"),
              )
            }
          >
            复制地址
          </Button>
        </AttachmentActions>
      </li>
    </Attachment>
  );
}

export function ReplyPreviewAddresses({ text, source }: { text: string; source: PreviewAddressSource }) {
  const addresses = replyPreviewAddresses(text);
  if (!addresses.length) return null;
  return (
    <AttachmentGroup asChild className="flex-wrap">
      <ul aria-label="预览地址">
        {addresses.map((address) => (
          <PreviewAddress key={address} source={source} address={address} />
        ))}
      </ul>
    </AttachmentGroup>
  );
}
