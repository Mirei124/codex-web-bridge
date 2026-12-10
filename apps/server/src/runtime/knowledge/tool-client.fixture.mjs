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
    const result = await rpc("tools/call", { name, arguments: args });
    actions.push({ name, input: args, output: JSON.parse(result.content[0].text) });
  }
  return [
    ...actions,
    { name: "write", input: write, output: written },
    { name: "search", input: search, output: found },
    { name: "read", input: read, output: section },
  ];
}
