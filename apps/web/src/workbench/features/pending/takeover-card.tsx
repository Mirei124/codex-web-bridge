import { createContext, useContext } from "react";
import Button from "@douyinfe/semi-ui/lib/es/button";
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
    <section
      className="request-block"
      ref={ref}
      tabIndex={-1}
      data-pending-target={item.key}
      data-pending-source={active ? item.source : undefined}
      data-pending-conversation={item.conversationId}
    >
      <h3>浏览器接管请求</h3>
      <p>
        {item.device} · {item.agent} · {item.conversation}
      </p>
      <p>{item.detail}</p>
      {item.offline ? (
        <p>设备离线。等待原浏览器宿主重连后核对。</p>
      ) : browse ? (
        <Button htmlType="button" onClick={() => browse(item.takeoverAgentId!)}>
          打开浏览器处理
        </Button>
      ) : (
        <p>待接管。请在提供浏览器宿主的同机 Electron 中处理。</p>
      )}
    </section>
  );
}
