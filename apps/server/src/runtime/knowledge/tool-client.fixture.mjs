export async function callKnowledgeFixture(url, headers, input) {
  let id = 0;
  const rpc = async (method, params) => {
    const response = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify({ jsonrpc: "2.0", id: ++id, method, params }),
    });
    if (!response.ok) throw Error("Knowledge MCP fixture failed HTTP");
    const body = await response.json();
    if (body.error || body.result?.isError) throw Error("Knowledge MCP fixture failed RPC");
    return body.result;
  };
  await rpc("initialize", {
    protocolVersion: "2025-11-25",
    capabilities: {},
    clientInfo: { name: "fixture", version: "1" },
  });
  const listed = await rpc("tools/list", {});
  if (!listed.tools.some((tool) => tool.name === "search") || !listed.tools.some((tool) => tool.name === "read"))
    throw Error("Knowledge tools absent");
  if (input.startsWith("读取保存的测试结论")) {
    if (!input.includes("fixture-durable-conclusion") || !input.includes("fixture-external-edit"))
      throw Error("Missing saved Agent background in the native input");
    return [];
  }
  const call = async (name, args) => ({
    name,
    input: args,
    output: JSON.parse((await rpc("tools/call", { name, arguments: args })).content[0].text),
  });
  if (input.startsWith("每天早上 9 点")) {
    const args = { id: "fixture-daily", name: "检查部署", input: "请检查部署状态", expression: "0 9 * * *" };
    const original = await call("cron_create", args);
    const repeated = await call("cron_create", args);
    if (
      original.output.action?.payload?.conversationId !== "c" ||
      JSON.stringify(original.output) !== JSON.stringify(repeated.output)
    )
      throw Error("Daily reminder was not bound or was replayed differently");
    const edited = await call("cron_edit", {
      id: args.id,
      expectedRevision: original.output.revision,
      name: "检查部署状态",
    });
    if (edited.output.revision !== 2) throw Error("Daily reminder edit did not preserve its identity");
    return [original, edited];
  }
  if (input.startsWith("把本项目的部署步骤")) {
    const found = await call("search", { pattern: "部署步骤", literal: true });
    const path = found.output.matches[0]?.path;
    if (!path) throw Error("Shared deployment notes were not found");
    const read = await call("read", { path });
    const args = {
      action: "update",
      intent: "project",
      path,
      expectedVersion: read.output.version,
      text: "# 部署步骤\n运行合成检查。",
      copyPath: "部署步骤-项目副本.md",
      requestId: "a0000000-0000-4000-8000-000000000001",
    };
    const proposed = await call("write", args);
    const checked = await call("write_status", { requestId: args.requestId });
    if (proposed.output.state !== "pending" || checked.output.state !== "pending")
      throw Error("Shared deployment changes must wait for a human choice");
    return [found, read, proposed, checked];
  }
  const search = { pattern: "Protocol Token", literal: true };
  const found = JSON.parse((await rpc("tools/call", { name: "search", arguments: search })).content[0].text);
  const path = found.matches.find((hit) => hit.line === 2)?.path;
  if (!path) throw Error("Knowledge fixture search failed");
  const read = { path, startLine: 2, endLine: 2 };
  const section = JSON.parse((await rpc("tools/call", { name: "read", arguments: read })).content[0].text);
  if (section.lines[0]?.text !== "Protocol Token") throw Error("Knowledge fixture range failed");
  const write = { action: "create", path: "fixture-new.md", text: "# fixture created", intent: "explicit" };
  const written = JSON.parse((await rpc("tools/call", { name: "write", arguments: write })).content[0].text);
  if (written.state !== "applied" || written.document.pins.agentIds.join(",") !== "a")
    throw Error("Knowledge fixture creation failed");
  const actions = [];
  if (input.startsWith("请记住 fixture")) {
    if (!listed.tools.some((tool) => tool.name === "remember")) throw Error("Memory tool absent");
    const name = "remember";
    const args = { key: "fixture-key", conclusion: "fixture-durable-conclusion" };
    const stored = await call(name, args);
    const repeated = await call(name, args);
    if (stored.output.state !== "saved" || repeated.output.state !== "unchanged")
      throw Error("Memory did not confirm write and deduplication");
    actions.push(stored);
  }
  return [
    ...actions,
    { name: "write", input: write, output: written },
    { name: "search", input: search, output: found },
    { name: "read", input: read, output: section },
  ];
}
