# U5 项目目录默认名称验证

状态：root已独立验证主要功能并批准提交；最终按钮主题子agent已真实浅深核对，root视觉验收待记录。U6尚未开始，native几何及model/effort协议未编码。

## 改动

ProjectClient仅对新建且未人工改名的draft从选定执行设备目录生成basename；后续目录变更继续更新自动名，人工name修改（包括主动清空）后保持该输入。已有项目换默认目录不改名称。自动名trim、控制字符转空格、100 UTF-16安全截断（不切断surrogate），空白回退“项目”，根目录“/”；人工名称继续原Server/共享契约校验，不静默清洗或截断。主/远端共享此逻辑，不调用模型。

ProjectEditor目录优先，Semi Input/Button；目录选定即可创建，name/group可选人工修改。picker等待期间可编辑名称但submit显式检查blocked，不能Enter绕过disabled按钮提交旧目录。原生/primary/remote目录授权、selectionId、CAS、unknown原请求核对不变，不增加生命周期动作。

## 检查

Web目录：`node node_modules/vitest/vitest.mjs run src/workbench/features/projects --maxWorkers=2`，4文件25测试通过；Web类型检查通过。root独立重跑同25测试通过，并实测18985：仅选目录自动name创建成功；先填“Root 手动名称”再选择另一目录，人工名称不被覆盖且创建成功，errors为空。

最终生产构建 `/tmp/cwb-semi-s1/u5-project-accessible/dashboard-ui`，独立Dashboard `http://127.0.0.1:18987`，私有口令 `/tmp/cwb-semi-u1/u5-final-password`；Server18983仍仅使用 `/tmp/cwb-semi-u1/home` 假配置/测试项目，不调用外部模型。旧18985保留root会话记录，未重启。最终18987是tertiary+outline提交按钮；早先solid候选不是通过证据。

真实最终截图 `/tmp/cwb-semi-s1/u5-accessible-{light,dark}.png` 已目视；`u5-accessible-{light,dark}-a11y.json` 两主题均15passes/0violations/0incomplete，浏览器errors空。只审计project-editor，不宣称整个页面无缺陷。既有深色primary token亮蓝使默认light/solid CTA对比度不足，当前用库原生tertiary outline，不加CSS、不改全局palette；此主题组合冲突另列统一检查。

保留fixture/PID/log至root验收结束，不终止用户进程。真实远端项目新流程在本批有回归覆盖，未用本机Dashboard测验冒充真实SSH或原生OS窗口通过。
