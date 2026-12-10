import Radio from "@douyinfe/semi-ui/lib/es/radio";
import Checkbox from "@douyinfe/semi-ui/lib/es/checkbox";
import { randomId } from "../../random-id";
import { useEffect, useRef, useState } from "react";
import Button from "@douyinfe/semi-ui/lib/es/button";
import Input from "@douyinfe/semi-ui/lib/es/input";
import { Label } from "../../components/ui/label";
import Textarea from "@douyinfe/semi-ui/lib/es/input/textarea";
import { Badge } from "../../components/ui/badge";
import type { PrivateRow, ResourceClient, ResourceDraft, ResourceSummary } from "./client";
export function ResourceEditor({
  client,
  draft,
  summary,
  agents,
  ready,
  headingLevel = 2,
}: {
  client: ResourceClient;
  draft: ResourceDraft;
  summary?: ResourceSummary;
  agents: readonly { id: string; name?: string }[];
  ready: boolean;
  headingLevel?: 2 | 3;
}) {
  const Heading = headingLevel === 2 ? "h2" : "h3";
  const [deleting, setDeleting] = useState(false),
    errorRef = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (draft.error) errorRef.current?.focus();
  }, [draft.error]);
  const [impact, setImpact] = useState<Awaited<ReturnType<ResourceClient["resourceRemovalImpact"]>>>();
  const [impactError, setImpactError] = useState(false);
  const impactRead = useRef(0);
  const openRemoval = async () => {
    setDeleting(true);
    setImpact(undefined);
    setImpactError(false);
    const read = ++impactRead.current;
    try {
      const result = await client.resourceRemovalImpact(draft.id, agents);
      if (read === impactRead.current) setImpact(result);
    } catch {
      if (read === impactRead.current) setImpactError(true);
    }
  };
  const locked = !ready || draft.busy || !!draft.unknown || !!draft.picking;
  const patch = (value: Partial<ResourceDraft>) => client.patch(draft.id, value);
  return (
    <div className="resource-editor">
      <form
        aria-labelledby="resource-editor-title"
        onSubmit={(event) => {
          event.preventDefault();
          void client.save(draft.id);
        }}
      >
        <header className="resource-editor-heading">
          <div>
            <Badge variant="outline">
              {draft.kind === "skill" ? "Skill" : draft.transport === "stdio" ? "MCP · stdio" : "MCP · HTTP"}
            </Badge>
            <Heading id="resource-editor-title">
              {draft.revision ? "编辑登记" : "登记"}
              {draft.kind === "skill" ? " Skill" : " MCP"}
            </Heading>
          </div>
          {draft.revision && (
            <Button
              htmlType="button"
              theme="borderless"
              type="tertiary"
              disabled={locked}
              onClick={() => void openRemoval()}
            >
              删除登记
            </Button>
          )}
        </header>
        <fieldset disabled={locked} className="resource-fields">
          {draft.kind === "mcp" && (
            <div className="resource-field">
              <Label htmlFor="mcp-description">简介</Label>
              <Input
                id="mcp-description"
                value={draft.description ?? ""}
                maxLength={1024}
                onChange={(value) => patch({ description: value })}
              />
            </div>
          )}
          <legend className="sr-only">资源配置</legend>
          <div className="field">
            <Label htmlFor="resource-name">名称</Label>
            <Input
              id="resource-name"
              name="name"
              required
              maxLength={200}
              value={draft.name}
              onChange={(value) => patch({ name: value })}
            />
          </div>
          {draft.kind === "skill" ? (
            <>
              <div className="field">
                <Label htmlFor="skill-source-path">来源目录</Label>
                <p id="skill-source-help" className="muted">
                  引用原目录；外部修改在下一轮读取。原目录不会被工作台改写。
                </p>
                <Input
                  id="skill-source-path"
                  name="sourceRoot"
                  readOnly
                  aria-describedby="skill-source-help"
                  value={draft.sourceRoot || (summary?.kind === "skill" ? summary.sourceRoot : "")}
                  placeholder="使用下方目录选择器"
                />
                <Button
                  htmlType="button"
                  theme="outline"
                  type="tertiary"
                  onClick={() => void client.chooseSource(draft.id)}
                >
                  {draft.picking ? "正在选择…" : draft.revision ? "更换来源目录" : "选择 Skill 目录"}
                </Button>
              </div>
            </>
          ) : (
            <>
              {!draft.revision && (
                <fieldset className="resource-transport">
                  <legend>传输方式</legend>
                  <Radio.Group
                    name="mcp-transport"
                    aria-label="传输方式"
                    value={draft.transport}
                    onChange={(event) => {
                      const value = event.target.value;
                      if (value === "stdio" || value === "http") client.create("mcp", value);
                    }}
                  >
                    <Radio value="stdio">执行设备进程（stdio）</Radio>
                    <Radio value="http">HTTP 服务</Radio>
                  </Radio.Group>
                </fieldset>
              )}
              {draft.transport === "stdio" ? (
                <>
                  <div className="field">
                    <Label htmlFor="mcp-command">命令{draft.revision ? "（留空保留）" : ""}</Label>
                    <Input
                      id="mcp-command"
                      name="command"
                      required={!draft.revision}
                      autoComplete="off"
                      spellCheck={false}
                      value={draft.command}
                      placeholder="node / npx / 绝对路径"
                      onChange={(value) => patch({ command: value })}
                    />
                  </div>
                  <fieldset className="resource-arguments">
                    <legend>参数</legend>
                    {draft.revision && (
                      <Checkbox
                        checked={draft.replaceArgs}
                        onChange={(event) => patch({ replaceArgs: event.target.checked })}
                      >
                        替换全部已保存参数
                      </Checkbox>
                    )}
                    <p className="muted">
                      每项是一个独立参数，支持多行脚本。
                      {draft.revision ? "不选择替换时保留原参数；选择后可保存空列表。" : ""}
                    </p>
                    {draft.replaceArgs && (
                      <>
                        {draft.args.map((item, index) => (
                          <div className="resource-argument-row" key={item.id}>
                            <div className="field">
                              <Label htmlFor={"argument-" + item.id}>参数 {index + 1}</Label>
                              <Textarea
                                id={"argument-" + item.id}
                                name={"argument-" + index}
                                rows={2}
                                value={item.value}
                                spellCheck={false}
                                onChange={(value) =>
                                  patch({
                                    args: draft.args.map((row) =>
                                      row.id === item.id ? { ...row, value: value } : row,
                                    ),
                                  })
                                }
                              />
                            </div>
                            <Button
                              htmlType="button"
                              theme="borderless"
                              type="tertiary"
                              aria-label={`删除参数 ${index + 1}`}
                              onClick={() => patch({ args: draft.args.filter((row) => row.id !== item.id) })}
                            >
                              删除
                            </Button>
                          </div>
                        ))}
                        <Button
                          htmlType="button"
                          theme="outline"
                          type="tertiary"
                          onClick={() => patch({ args: [...draft.args, { id: randomId(), value: "" }] })}
                        >
                          添加参数
                        </Button>
                      </>
                    )}
                  </fieldset>
                  <PrivateMap client={client} draft={draft} field="env" rows={draft.env} />
                </>
              ) : (
                <>
                  <div className="field">
                    <Label htmlFor="mcp-url">HTTP 地址{draft.revision ? "（留空保留）" : ""}</Label>
                    <p id="mcp-url-help" className="muted">
                      Streamable HTTP；认证放在私密请求头中，地址不含账号或查询参数。
                      {summary?.kind === "mcp" && summary.endpointOrigin ? ` 当前站点：${summary.endpointOrigin}` : ""}
                    </p>
                    <Input
                      id="mcp-url"
                      name="url"
                      type="url"
                      required={!draft.revision}
                      spellCheck={false}
                      autoComplete="off"
                      aria-describedby="mcp-url-help"
                      value={draft.url}
                      placeholder="http://127.0.0.1:3000/mcp"
                      onChange={(value) => patch({ url: value })}
                    />
                  </div>
                  <PrivateMap client={client} draft={draft} field="headers" rows={draft.headers} />
                </>
              )}
              <p className="muted">
                登记和编辑不会启动 MCP。Agent 启用后，在实际执行时连接。已保存的运行参数与私密值不回显。
              </p>
            </>
          )}
        </fieldset>
        {draft.error && (
          <p ref={errorRef} tabIndex={-1} role="alert" className="form-error">
            {draft.error}
          </p>
        )}
        {draft.latest && (
          <div className="resource-conflict" role="status">
            <strong>登记已由其他操作更新</strong>
            <p>
              当前版本 {draft.latest.revision} · 名称：{draft.latest.name}
              。草稿已保留。私密字段不回显，未修改项会保留服务端值。
            </p>
            <Button
              htmlType="button"
              theme="outline"
              type="tertiary"
              disabled={locked}
              onClick={() => client.rebase(draft.id)}
            >
              已比较，保留草稿
            </Button>
          </div>
        )}
        {draft.unknown ? (
          <div className="resource-conflict" role="status">
            <strong>操作结果未确认</strong>
            <p>先重新读取当前登记，确认后再继续编辑。</p>
            <div className="form-actions">
              <Button htmlType="button" theme="outline" type="tertiary" onClick={() => void client.reconcile(draft.id)}>
                重新读取核对
              </Button>
              <Button
                htmlType="button"
                theme="borderless"
                type="tertiary"
                disabled={!draft.checked}
                onClick={() => client.abandon(draft.id)}
              >
                结束本次未确认编辑
              </Button>
            </div>
          </div>
        ) : (
          <div className="form-actions">
            <Button htmlType="submit" disabled={locked || !!draft.latest}>
              {draft.busy ? "正在保存…" : draft.revision ? "保存登记" : "完成登记"}
            </Button>
            {!draft.revision && (
              <Button
                htmlType="button"
                theme="borderless"
                type="tertiary"
                disabled={locked}
                onClick={() => client.discard(draft.id)}
              >
                丢弃草稿
              </Button>
            )}
          </div>
        )}
        {draft.notice && (
          <p role="status" className="muted">
            {draft.notice}
          </p>
        )}
      </form>
      {deleting && !draft.unknown && (
        <div className="resource-delete" role="group" aria-label="删除登记确认">
          <p>
            删除“{draft.name}”的登记？
            {draft.kind === "skill" ? "原目录与文件会保留。" : "原生配置文件会保留。"}
          </p>
          {impactError ? (
            <p role="alert">无法读取受影响 Agent，请重新打开删除确认。</p>
          ) : impact === undefined ? (
            <p role="status">正在读取受影响 Agent…</p>
          ) : impact.length ? (
            <>
              <p>删除会解除以下 Agent 的关联：</p>
              <ul>
                {impact.map((agent) => (
                  <li key={agent.id}>{agent.name ?? agent.id}</li>
                ))}
              </ul>
            </>
          ) : (
            <p>没有已关联的 Agent。</p>
          )}
          <Button
            htmlType="button"
            theme="solid"
            type="danger"
            disabled={locked || !impact}
            onClick={() =>
              void client.remove(
                draft.id,
                impact?.map((agent) => agent.id),
              )
            }
          >
            确认删除登记
          </Button>
          <Button
            htmlType="button"
            theme="borderless"
            type="tertiary"
            disabled={draft.busy}
            onClick={() => {
              impactRead.current++;
              setDeleting(false);
            }}
          >
            取消
          </Button>
        </div>
      )}
    </div>
  );
}
function PrivateMap({
  client,
  draft,
  field,
  rows,
}: {
  client: ResourceClient;
  draft: ResourceDraft;
  field: "env" | "headers";
  rows: PrivateRow[];
}) {
  const label = field === "env" ? "环境变量" : "请求头";
  const update = (id: string, patch: Partial<PrivateRow>) =>
    client.patch(draft.id, { [field]: rows.map((row) => (row.id === id ? { ...row, ...patch } : row)) });
  return (
    <fieldset className="resource-private-map">
      <legend>{label}</legend>
      <p className="muted">值写入后不可读回。保留已有值，或明确选择替换；移除字段在保存后生效。</p>
      {rows.map((row, index) => (
        <div key={row.id} className="resource-private-row">
          <div className="field">
            <Label htmlFor={"key-" + row.id}>
              {label}名称 {index + 1}
            </Label>
            <Input
              id={"key-" + row.id}
              name={field + "-key-" + index}
              required
              value={row.key}
              readOnly={row.existing}
              autoComplete="off"
              spellCheck={false}
              onChange={(value) => update(row.id, { key: value })}
            />
          </div>
          {row.intent === "remove" ? (
            <p role="status" className="muted">
              将在保存时移除
            </p>
          ) : (
            <div className="field">
              <Label htmlFor={"value-" + row.id}>
                {label}值 {index + 1}
              </Label>
              <Input
                id={"value-" + row.id}
                name={field + "-value-" + index}
                type="password"
                autoComplete="off"
                disabled={row.intent === "keep"}
                value={row.value}
                placeholder={row.intent === "keep" ? "已保存，无法读回" : "输入要写入的值"}
                onChange={(value) => update(row.id, { value: value })}
              />
            </div>
          )}
          <div className="resource-map-actions">
            {row.existing && row.intent !== "remove" && (
              <Checkbox
                checked={row.intent === "set"}
                onChange={(event) => update(row.id, { intent: event.target.checked ? "set" : "keep", value: "" })}
              >
                替换值
              </Checkbox>
            )}
            <Button
              htmlType="button"
              theme="borderless"
              type="tertiary"
              aria-label={row.intent === "remove" ? `撤销移除 ${row.key}` : `移除${label} ${row.key || index + 1}`}
              onClick={() =>
                row.existing
                  ? update(row.id, { intent: row.intent === "remove" ? "keep" : "remove", value: "" })
                  : client.patch(draft.id, { [field]: rows.filter((item) => item.id !== row.id) })
              }
            >
              {row.intent === "remove" ? "撤销移除" : "移除"}
            </Button>
          </div>
        </div>
      ))}
      <Button htmlType="button" theme="outline" type="tertiary" onClick={() => client.addPrivate(draft.id, field)}>
        添加{label}
      </Button>
    </fieldset>
  );
}
