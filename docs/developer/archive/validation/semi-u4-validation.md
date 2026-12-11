# U4 / M1–M3 实现与独立验收

本批仅改普通主/远端会话共用前端，群聊仍使用独立消息组件。没有修改trace transport/runtime、固定Agent/engine、执行串行与unknown规则、U2/U3几何或原生browser bounds；原生OS物理遮挡仍未验收。

## 三个独立实现批次

- M1 `2c40597`：当前执行设备与工作目录常显于首条消息输入上方，点击路径沿原picker/授权选择。完整路径由aria-describedby关联；Agent首发选择保留。默认目录读取按generation、原draft.id及最新目录意图fence，较新手选/换实例/abandon新draft不被旧回执覆盖。readDefaults仅返回本次成功读，失败可见、不用retained缓存冒充成功。相关6文件31测试及root独立回归通过。
- M2 `ee85c09`：共享ConversationExchange仅正文与下方Semi复制/引用；普通speaker、完成态元数据与内联工具详情移出消息流，必要执行/追加风险状态仍可见，追加消息保留用户样式。原剪贴板HTTP fallback与引用草稿逻辑保留。相关5文件31测试，root独立exchange9/trace5/options2通过。
- M3本checkpoint：Semi Collapse按原用户消息开头显示摘要，展开原始输入/输出/追加、安全公开推理与工具输入/输出/截断、历史effective model与具体resolved effort、带来源的时间。缺失明确未记录；引擎/观察时间分开，start-only不补finish，观察区间不冒充主回合总耗时。系统续接始终是友好系统通知，不暴露内部占位输入。关闭行仍可见状态/请求数量/未收尾标题。新增边界5与原view5通过，相关7文件35项绿；root独立trace10及client等回归通过。

M3收尾同时修正独立实际验收发现的两处feature CSS：Semi Button的content/right槽正确收缩并省略长路径，icon留在按钮内；Collapse摘要与状态分行，避免单字竖排。仅feature CSS，旧workbench.css共删除207行，本批无新增全局规则。

## 最终检查

完整Web最终重跑：`cd apps/web && node ../../node_modules/vitest/vitest.mjs run --maxWorkers=1`，91文件471测试全通过（134秒）。初轮为470/471：旧BrowserPage回归发现M2缺少可见“系统通知”标识，已恢复该系统类别标识，普通消息仍仅正文+动作；未通过修改断言掩盖回归。修正后完整重跑通过。首次M3提交hook还发现漏掉StoredSteering类型import，已补，fresh Web tsc通过；没有绕过hook提交坏状态。

fresh privateproduction在 `/tmp/cwb-worker-u4/ui-refined`：677项source、35项asset、25个原始依赖声明与notices验证通过；Semi ui/icons/foundation均2.105.0/MIT。验证脚本 `/tmp/cwb-worker-u4/check-provenance.mjs`，没有复用旧provenance或用户Vite环境值。

## 真实Dashboard与HTTP来源

隔离fixture为一个primary19010与一个worker19011，Dashboard19012；真实RuntimeService、SQLite、HTTP读写，管理SSH与模型执行受控，非真实SSH/供应商能力证明。两个实例复用相同会话/执行ID，含多行正文、原始双空格、公开reasoning/tool及截断、accepted追加、缺历史配置记录，以及独立running。历史effective为historical/u4-model/high，当前会话设置为current/u4-model/low。

root独立实际操作通过：

- 主/远端目录分别选各自专用/tmp目录，草稿保留且无首发；同ID不混来源。主引用保留原草稿和多行，远端引用为Worker原文。
- 实际复制后Control+v到可见输入框，得到含双空格的完整多行原文。消息区域浅色axe violations0/incomplete0。
- Enter/Space展开正确历史model/high；缺失明确未记录，只读刷新可用；running状态可发现。主/远端execution POST仍各3、cancel0，running未被筛选/展开/引用/复制改变，浏览器errors空。
- 修正版360目录浅深截图目视通过，icon/path bounds在按钮内部，真实ellipsis，两主题目录axe0/0。1280轨迹摘要/状态分行浅深截图通过，收起两主题axe0/0、展开浅色axe0/0，360展开无溢出。

root最终证据为 `/tmp/cwb-root-u4-final-*.png`、对应axe/metrics JSON；实现者证据在 `/tmp/cwb-worker-u4/worker-*.png`。实现者360实测按钮[68,342]、icon[81,97]、path[105,329]，path client224/scroll1763且text-overflow:ellipsis，未用document width代替子内容边界验证。早期深360展开axe存在离屏contrast incomplete，不冒称全矩阵axe无incomplete。

## fixture收尾

root结束最终截图/指标后，使用本批Server既有graceful handler先正常完成受控native completion，再严格停止服务。两实例的3条执行最终均completed、cancelRequests0；两个进程cmdline归属核验后退出，19010/19011/19012均ECONNREFUSED。只关闭实现者浏览器semi-worker-u4，未动更早测试环境或root会话。

primary-token、worker-token、dashboard-password已删除。无密SQLite/截图/`metrics-evidence.json`与`cleanup-evidence.json`保留在 `/tmp/cwb-worker-u4`；首次创建steering误用update接口的退出代保留failed-before-running，新代使用新ID，没有重放旧任务。上述HTTP入口现已关闭，文档路径不代表在线服务。root master仅由root维护。
