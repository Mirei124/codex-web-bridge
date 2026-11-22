# 文档索引与维护规则

| 查找内容             | 归档位置与维护方式                                                                                                        |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| 启动、使用、构建     | [项目 README](../README.md) 提供公共入口。单个应用、包或流水线的命令和限制随对应源码维护。                                |
| 架构和工程约束       | [架构](architecture.md)、[源码索引](source-map.md)、[工程约定](engineering-conventions.md) 描述当前职责、入口和回归风险。 |
| 产品取舍与设计       | [产品决定](product/README.md) 按日期保留原始需求和决定，冲突处指向后续结论。界面设计依据归入 design/。                    |
| 模块实现和未完成工作 | implementation/ 按功能维护。原位更新每项的结论、限制与下一步，删除已被覆盖的待办、派工和重复进度。                        |
| 独立验收             | validation/ 按主题保留环境、验证范围、结果与未覆盖项。新环境或范围的结果仅覆盖同一条件下的旧结论。                        |
| 演变历史             | history/ 保存已结束且有解释价值的方案和阶段盘点。临时日志、过期操作步骤和重复的任务单由 Git 历史追溯。                    |

## 当前入口

- [交付状态与平台边界](implementation/delivery-runtime.md)
- [工作台重构进度](implementation/semi-refactor-master-todo.md)
- [同机浏览器宿主](implementation/embedded-browser.md)
- [Linux 桌面与发行包实测](validation/desktop-actual-validation-2026-11-21.md)
- [参考界面 Demo](../apps/web/reference/demo/README.md)
