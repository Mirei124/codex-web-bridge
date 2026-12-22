import { useEffect, useState } from "react";
import type { McpResourceDetails, McpResourceSummary, McpResourceTestResult } from "@cwb/runtime-core";
import { PanelHeader } from "../../components/ui/panel";
import { FieldDescription } from "../../components/ui/field-description";
import { FormError } from "../../components/ui/status";
import { Confirmation } from "../../components/ui/confirmation";
import { Button } from "../../components/ui/button";
import { errorMessage } from "../../client";
import { knownResourceRejection, type ResourceClient } from "./client";
const failed = {
  connection: "连接或读取工具失败。",
  timeout: "连接测试超时。",
  cleanup: "工具已读取，但未能确认远端会话已断开。",
};

export function McpDetails({
  client,
  summary,
  ready,
  headingLevel,
}: {
  client: ResourceClient;
  summary: McpResourceSummary;
  ready: boolean;
  headingLevel: 2 | 3;
}) {
  const [details, setDetails] = useState<McpResourceDetails>();
  const [lastTest, setLastTest] = useState<McpResourceTestResult>();
  const [testing, setTesting] = useState(false);
  const [readFailed, setReadFailed] = useState(false);
  const [testError, setTestError] = useState<string>();
  const [testUnknown, setTestUnknown] = useState(false);
  const [reload, setReload] = useState(0);
  const Heading = headingLevel === 2 ? "h2" : "h3";
  const { id, revision } = summary;
  useEffect(() => {
    if (!ready) return;
    let active = true;
    setReadFailed(false);
    void client.mcpDetails(id).then(
      (value) => {
        if (!active || value.id !== id || value.revision !== revision) return;
        setDetails(value);
        setTestUnknown(false);
        setLastTest((current) =>
          current && current.testedAt > (value.lastTest?.testedAt ?? "") ? current : value.lastTest,
        );
      },
      () => {
        if (active) setReadFailed(true);
      },
    );
    return () => {
      active = false;
    };
  }, [client, id, revision, ready, reload]);

  return (
    <section className="grid min-w-0 grid-cols-1 gap-3 py-3 wrap-anywhere">
      <PanelHeader>
        <Heading>MCP 登记详情</Heading>
      </PanelHeader>
      <dl className="grid min-w-0 grid-cols-1 gap-2 wrap-anywhere @min-field-horizontal:grid-cols-[var(--field-columns)]">
        <dt>连接方式</dt>
        <dd>{summary.transport === "stdio" ? "执行设备进程（stdio）" : (summary.endpointOrigin ?? "HTTP")}</dd>
        {summary.transport === "stdio" && (
          <>
            <dt>命令</dt>
            <dd>已遮蔽</dd>
          </>
        )}
        {summary.transport === "stdio" && details?.argumentCount !== undefined && (
          <>
            <dt>进程参数</dt>
            <dd>{details.argumentCount} 项，值已遮蔽</dd>
          </>
        )}
        {summary.transport === "http" && (
          <>
            <dt>请求地址</dt>
            <dd>路径已遮蔽</dd>
          </>
        )}
        <dt>{summary.transport === "stdio" ? "环境变量" : "请求头"}</dt>
        <dd>
          {(summary.transport === "stdio" ? summary.environmentKeys : summary.headerNames).join("、") || "未设置"}
        </dd>
      </dl>
      <Button
        className="justify-self-start"
        type="button"
        variant="outline"

        disabled={!ready || testing || testUnknown}
        onClick={async () => {
          if (testing || testUnknown) return;
          setTesting(true);
          setTestError(undefined);
          try {
            setLastTest(await client.testMcp(id, revision));
          } catch (error) {
            if (knownResourceRejection(error)) setTestError(errorMessage(error, "无法开始 MCP 测试。"));
            else setTestUnknown(true);
          } finally {
            setTesting(false);
          }
        }}
      >
        {testing ? "正在测试…" : "测试连接并列出工具"}
      </Button>
      {testError && <FormError>{testError}</FormError>}
      {(testUnknown || readFailed) && (
        <Confirmation>
          <FieldDescription role="status">
            {testUnknown ? "测试结果未确认，请读取上次结果。" : "暂时无法读取登记详情。"}
          </FieldDescription>
          <Button
            type="button"
            variant="outline"
            className="self-start"
            disabled={!ready || testing}
            onClick={() => {
              setReload((value) => value + 1);
            }}
          >
            读取最新测试结果
          </Button>
        </Confirmation>
      )}
      {lastTest && (
        <Confirmation role="status">
          <p>
            上次测试 <time dateTime={lastTest.testedAt}>{new Date(lastTest.testedAt).toLocaleString()}</time>
            {lastTest.revision !== revision && " · 适用于先前登记版本"}
          </p>
          {lastTest.state === "failed" ? (
            <p>{failed[lastTest.reason]}</p>
          ) : (
            <>
              {lastTest.incomplete && <p>工具清单未列全。仅显示已读取且可公开的名称。</p>}
              {lastTest.tools.length ? (
                <ul>
                  {lastTest.tools.map((tool) => (
                    <li key={tool}>{tool}</li>
                  ))}
                </ul>
              ) : (
                <p>{lastTest.incomplete ? "未取得可显示的工具名称。" : "连接成功，服务未提供工具。"}</p>
              )}
            </>
          )}
        </Confirmation>
      )}
    </section>
  );
}
