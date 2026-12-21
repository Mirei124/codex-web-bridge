import { createContext, useContext } from "react";
import { Confirmation, ConfirmationTitle, ConfirmationText } from "../../components/ui/confirmation";
import { Button } from "../../components/ui/button";
import { usePendingFocus } from "./focus";
import type { PendingItem } from "./items";

export const BrowserTakeoverContext = createContext<{
  items: PendingItem[];
  browse?: (agentId: string) => void;
}>({ items: [] });

export function BrowserTakeoverCards({
  source,
  conversationId,
  groupId,
  active,
}: {
  source?: string;
  conversationId?: string;
  groupId?: string;
  active: boolean;
}) {
  const { items, browse } = useContext(BrowserTakeoverContext);
  return items
    .filter(
      (item) =>
        item.source === source &&
        (conversationId
          ? item.conversationId === conversationId
          : item.route.kind === "groups" && item.route.groupId === groupId),
    )
    .map((item) => (
      <TakeoverCard
        key={item.key}
        item={item}
        active={active}
        browse={item.route.kind === "devices" ? undefined : browse}
      />
    ));
}

function TakeoverCard({
  item,
  active,
  browse,
}: {
  item: PendingItem;
  active: boolean;
  browse?: (agentId: string) => void;
}) {
  const ref = usePendingFocus(item, item.key, active);
  return (
    <Confirmation
      className="request-block"
      ref={ref}
      tabIndex={-1}
      data-pending-target={item.key}
      data-pending-source={active ? item.source : undefined}
      data-pending-conversation={item.conversationId}
    >
      <ConfirmationTitle>浏览器接管请求</ConfirmationTitle>
      <ConfirmationText>
        {item.device} · {item.agent} · {item.conversation}
      </ConfirmationText>
      <p>{item.detail}</p>
      {item.offline ? (
        <p>设备离线。等待原浏览器宿主重连后核对。</p>
      ) : browse ? (
        <Button type="button" onClick={() => browse(item.takeoverAgentId!)}>
          打开浏览器处理
        </Button>
      ) : (
        <p>待接管。请在提供浏览器宿主的同机 Electron 中处理。</p>
      )}
    </Confirmation>
  );
}
