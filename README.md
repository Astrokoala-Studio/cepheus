# Cepheus

Cepheus 是一个“知识即程序”的 Dart runtime：`.cep` 源文件是唯一事实来源，runtime 在内存中编译对象、关系与群体，并对外提供查询、CLI、MCP 和 presentation web 服务。

这个仓库从 Crux2 的 `backend/lib/declarative` 独立出来，目标是让 Cepheus 不再依赖 Crux 应用壳。当前版本是可运行的 v0.1 脚手架，核心 parser / store / query / runtime 已迁入。

## 快速开始

```bash
dart pub get
dart run bin/cepheus.dart status --root examples --project 三国
```

示例项目包含 5 个 `.cep` 文件、10 条记录和 4 条有向关系。

## CLI

```bash
# 编译状态、revision、诊断
dart run bin/cepheus.dart status --root examples --project 三国

# NoSQL 风格查询
dart run bin/cepheus.dart query --root examples --project 三国 \
  --query '{"from":"objects","type":"人物","select":["$id","语言"]}'

# 观察数据 schema（presenceRate / coverageRate）
dart run bin/cepheus.dart describe --root examples --project 三国 \
  --section schema --type 人物

# 邻域探索
dart run bin/cepheus.dart neighbors --root examples --project 三国 \
  --ids 刘备 --depth 1
```

`--query` 也接受 `@path/to/query.json`。所有命令输出 JSON，`--json` 使用紧凑格式。

## MCP

MCP server 使用 stdio + newline-delimited JSON-RPC，stdout 只输出协议消息，日志走 stderr。

```bash
dart run bin/cepheus.dart mcp --root examples --project 三国
```

客户端配置示例：

```json
{
  "mcpServers": {
    "cepheus": {
      "command": "dart",
      "args": [
        "run",
        "/absolute/path/to/cepheus/bin/cepheus.dart",
        "mcp",
        "--root",
        "/absolute/path/to/cepheus/examples",
        "--project",
        "三国"
      ]
    }
  }
}
```

暴露的工具：

| Tool | 作用 |
| --- | --- |
| `cepheus_status` | revision、记录数、诊断 |
| `cepheus_describe` | types / properties / schema |
| `cepheus_query` | objects / relations / groups 查询 |
| `cepheus_get` | 按 ID 读取对象或关系 |
| `cepheus_neighbors` | 有向关系与群体成员邻域 |

所有工具都可以传 `project`，但只能访问 `--root` 以内的目录。

## Presentation web 服务

```bash
dart run bin/cepheus.dart serve --root examples --project 三国 --port 8787
# http://127.0.0.1:8787/
```

首版 `web/` 是一个零依赖的 3D 投影星图壳：节点光晕、直线关系、拖拽旋转、滚轮缩放、hover 卡片、点击聚焦直接邻居、顶部搜索、自动旋转开关。它直接消费 runtime 的 graph API，不把模型数据复制进前端。

HTTP API：

| Route | 说明 |
| --- | --- |
| `GET /api/health` | 服务健康状态 |
| `GET /api/status` | 编译状态与 revision |
| `GET /api/schema?section=schema&type=人物` | 字段覆盖率 |
| `GET /api/graph` | 节点 + 有向边 + revision |
| `POST /api/query` | 直接执行 model_query，body 为 query object |

未来 presentation 仍沿用 Crux2 已确认的分层：

```text
Spec (ViewModel)  ->  Scene (VM 求值结果)  ->  Renderer (View)
```

View 不查数据；VM 只写差异；Scene 与 Spec 共用同一 revision。`web/` 可以被替换为正式 Three.js / Svelte renderer，而不改 runtime、CLI 或 MCP。

## 目录

```text
bin/cepheus.dart           CLI 入口
lib/src/core/              Cepheus parser / store / query / runtime
lib/src/project_host.dart  项目根目录授权与 runtime 缓存
lib/src/cli.dart           status / query / describe / neighbors / serve / mcp
lib/src/mcp_server.dart    MCP stdio server
lib/src/presentation_server.dart  HTTP API + 静态网页
web/                       内置 presentation shell
examples/三国/             可编译示例
tool/smoke.dart            无测试框架的端到端冒烟检查
```

## 验证

```bash
dart analyze
dart run tool/smoke.dart
```

## 当前边界

- 这是独立项目的首个可运行版本，尚未把 Crux2 的正式 `ConstellationView` Svelte renderer 迁入。
- web shell 的布局是确定性的轻量 3D 投影，不是大规模图布局算法；正式 view 迁移后再替换。
- 核心代码目前直接复制自 Crux2，后续可以把 `lib/src/core` 发布成 package，让 Crux2 反过来依赖 Cepheus。
