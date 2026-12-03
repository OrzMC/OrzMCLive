# Camera 子系统（规划）

摄像机客户端和自动摄影编排的逻辑边界。第一阶段优先验证独立 Minecraft Spectator 客户端方案；暂不实现客户端或自动摄影代码。

- `client/`：Minecraft 摄像机客户端适配。
- `automation/`：自动摄影策略与调度。
- `adapters/`：摄像机执行端适配器。
