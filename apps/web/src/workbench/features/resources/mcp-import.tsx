import { useEffect, useId, useState, useSyncExternalStore } from "react";
import { Field, FieldContent } from "../../components/ui/field";
import { FieldDescription } from "../../components/ui/field-description";
import { PanelHeader } from "../../components/ui/panel";
import { FormError } from "../../components/ui/status";
import { Confirmation, ConfirmationDisclosure, ConfirmationSummary } from "../../components/ui/confirmation";
import { RadioGroup, RadioGroupItem } from "../../components/ui/radio-group";
import { ItemButton, ItemTitle } from "../../components/ui/item";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { Label } from "../../components/ui/label";
import { McpImportClient, type McpImportIntent } from "./mcp-import-client";
import { Textarea } from "../../components/ui/textarea";
import { maxPastedMcpLength } from "@cwb/runtime-core";
const sourceNames = { codex: "Codex", claude: "Claude", json: "粘贴 JSON" };
const reasons = {
  unsupported: "包含尚不支持的限制或字段，未导入",
  invalid: "定义无效，未导入",
  "missing-variable": "执行设备缺少所需环境变量，未导入",
  disabled: "原生定义已停用，未导入",
  "name-conflict": "设备上已有同名 MCP，跳过。请在已有登记中编辑。",
};
export function McpImportSection({
  client,
  ready,
  originals = [],
  instanceId,
  headingLevel = 2,
}: {
  client: McpImportClient;
  ready: boolean;
  originals?: readonly McpImportIntent[];
  instanceId?: string;
  headingLevel?: 2 | 3;
}) {
  const [json, setJson] = useState("");
  const Heading = headingLevel === 2 ? "h2" : "h3";
  const state = useSyncExternalStore(client.subscribe, client.getState),
    prefix = useId(),
    locked = client.locked();
  useEffect(() => {
    if (ready) void client.refreshRecords();
  }, [client, ready]);
  const history = new Map<string, McpImportIntent>();
  for (const record of state.records) history.set(record.id, { previewId: record.id, source: record.source });
  for (const record of state.archives) history.set(record.previewId, record);
  for (const record of originals) history.set(record.previewId, record);
  return (
    <section className="grid min-w-0 grid-cols-1 gap-3 wrap-anywhere">
      <PanelHeader>
        <Heading id={`${prefix}-title`}>MCP 来源预览</Heading>
      </PanelHeader>
      <p>粘贴 JSON 或选择当前执行设备的原生文件。预览后确认登记，同名项目跳过。登记时不会连接 MCP。</p>
      <FieldDescription>
        Codex 通常为 ~/.codex/config.toml；Claude 用户配置通常为 ~/.claude.json，项目配置为 .mcp.json。不会执行
        headersHelper 或其他命令。
      </FieldDescription>
      <form
        className="grid min-w-0 grid-cols-1 gap-3"
        aria-labelledby={`${prefix}-title`}
        onSubmit={(event) => {
          event.preventDefault();
          void client.preview(json).then((accepted) => {
            if (accepted) setJson("");
          });
        }}
      >
        <fieldset className="relative grid min-w-0 gap-2" disabled={!ready || !!state.busy || locked}>
          <legend>导入来源</legend>
          <RadioGroup
            aria-label="导入来源"
            className="flex flex-wrap gap-2"
            disabled={!ready || !!state.busy || locked}
            value={state.source}
            onValueChange={(source) => {
              setJson("");
              client.selectSource(source as keyof typeof sourceNames);
            }}
          >
            {(["codex", "claude", "json"] as const).map((source) => (
              <RadioGroupItem asChild key={source} value={source}>
                <ItemButton size="compact" className="w-auto" data-selected={state.source === source}>
                  <ItemTitle>{sourceNames[source]}</ItemTitle>
                </ItemButton>
              </RadioGroupItem>
            ))}
          </RadioGroup>
        </fieldset>
        {state.source === "json" ? (
          <Field>
            <Label htmlFor={`${prefix}-json-text`}>MCP JSON</Label>
            <Textarea
              id={`${prefix}-json-text`}
              value={json}
              onChange={(event) => {
                setJson(event.target.value);
                if (state.preview) client.clearPreview();
              }}
              maxLength={maxPastedMcpLength}
              spellCheck={false}
              autoComplete="off"
              disabled={!ready || locked || !!state.busy}
              placeholder={'{"mcpServers":{"示例":{"command":"my-mcp"}}}'}
            />
          </Field>
        ) : (
          <Field>
            <Label htmlFor={`${prefix}-path`}>已授权的 MCP 来源文件</Label>
            <FieldContent>
              <Input
                id={`${prefix}-path`}
                name="sourceFile"
                readOnly
                value={state.path}
                placeholder="通过专用文件选择器授权来源"
              />
              <Button
                type="button"
                variant="outline"

                disabled={!ready || locked || (!!state.busy && state.busy !== "choose")}
                onClick={() => void client.choose()}
              >
                {state.busy === "choose" ? "正在选择…" : "选择 MCP 来源文件"}
              </Button>
            </FieldContent>
          </Field>
        )}
        <div className="flex flex-wrap gap-2">
          <Button
            type="submit"
            disabled={!ready || locked || !!state.busy || !(state.source === "json" ? json.trim() : state.path)}
          >
            {state.busy === "preview" ? "正在预览…" : "预览 MCP 导入"}
          </Button>
        </div>
      </form>
      {state.error && <FormError>{state.error}</FormError>}
      {state.notice && <p role="status">{state.notice}</p>}
      {state.unknown ? (
        <Confirmation>
          <PanelHeader>
            <Heading>原确认待核对</Heading>
          </PanelHeader>
          <p>
            {sourceNames[state.unknown.source]} 原预览：{state.unknown.previewId}
          </p>
          {state.unknown.instanceId && (
            <p>
              原实例：{state.unknown.instanceId}；当前查询实例：{instanceId ?? "当前主 Server"}。只读核对，不重发。
            </p>
          )}
          <Button
            type="button"
            variant="outline"

            disabled={!ready || !!state.busy}
            onClick={() => void client.verify()}
          >
            {state.busy === "verify" ? "正在只读核对…" : "只读核对原确认"}
          </Button>
          <Button
            type="button"
            variant="ghost"

            disabled={!!state.busy || !state.checked}
            onClick={() => client.endUnknown()}
          >
            结束此编辑（不撤销原确认）
          </Button>
        </Confirmation>
      ) : (
        state.preview && (
          <Confirmation>
            <PanelHeader>
              <Heading>{sourceNames[state.preview.source]} MCP 预览</Heading>
            </PanelHeader>
            <ul className="grid min-w-0 grid-cols-1 gap-1">
              {state.preview.items.map((item) => (
                <li key={item.ordinal}>
                  #{item.ordinal}：
                  {item.supported
                    ? `${item.resource.name} · ${item.resource.transport} · 将创建新副本`
                    : reasons[item.reason]}
                </li>
              ))}
            </ul>
            {!state.preview.items.length && <p>此来源没有可预览的 MCP 定义。</p>}
            <Button
              type="button"
              disabled={!ready || !!state.busy || !state.preview.items.some((item) => item.supported)}
              onClick={() => void client.confirm()}
            >
              {state.busy === "confirm" ? "正在确认…" : "确认创建 MCP 副本"}
            </Button>
            <Button
              type="button"
              variant="ghost"

              disabled={!!state.busy}
              onClick={() => client.clearPreview()}
            >
              结束当前预览
            </Button>
          </Confirmation>
        )
      )}
      {state.readError && <FormError>{state.readError}</FormError>}
      <ConfirmationDisclosure>
        <ConfirmationSummary>原 MCP 导入确认记录（{history.size}）</ConfirmationSummary>
        <Confirmation>
          <FieldDescription>
            只枚举已开始或完成的确认。未查到成功回执不代表原请求未执行，核对不会重新发送确认。
          </FieldDescription>
          <Button
            type="button"
            variant="outline"

            disabled={!ready || state.loadingRecords}
            onClick={() => void client.refreshRecords()}
          >
            读取确认记录
          </Button>
          <ul className="grid min-w-0 grid-cols-1 gap-1">
            {[...history.values()].map((item) => (
              <li key={item.previewId}>
                <Button
                  type="button"
                  variant="ghost"

                  disabled={!ready || !!state.busy || locked}
                  onClick={() => client.inspect(item)}
                >
                  只读核对 {sourceNames[item.source]} {item.previewId.slice(0, 8)}
                </Button>
                {item.instanceId && <small> 原实例 {item.instanceId}</small>}
              </li>
            ))}
          </ul>
        </Confirmation>
      </ConfirmationDisclosure>
    </section>
  );
}
