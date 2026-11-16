# 用 Cepheus 了解 Cepheus

三份 `.cep` 记录项目概念、模块职责与数据流；`工作原理.cepv` 直接复用 flow。
不需要单独的 HTML 或前端代码。仓库根 `.cepignore` 排除 `examples/`，根目录就是自身模型。

在仓库根运行：

```sh
cepheus status --root .
cepheus describe --root . --section schema --type 模块
cepheus serve --root . --viewmodel knowledge/cepheus/工作原理.cepv
```

流程图中的箭头表示数据流向，点击节点查看它的职责。CLI 和 MCP 查询也直接使用同一个
内存模型；它们不需要经过浏览器呈现。模型按需从文件重建，没有持久数据库。

也可以独立选择此目录：

```sh
cepheus serve --root knowledge/cepheus --viewmodel 工作原理.cepv
```

`概念.cep` 区分事实、选择绑定、发现范围和高级 HTML；`模块.cep` 给出职责及真实代码入口；
`数据流.cep` 连接输入、增量模型、查询、Scene 和呈现。实现变化时应一并更新这些事实。
