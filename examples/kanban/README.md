# Kanban example

`board.cep` owns seven tasks and three status records. `任务看板.cepv` binds them
as `items` and `statuses`; there is no board-specific hard-coded workflow. Tasks
also bind `assignee`, `priority` and `tags`, so cards show a small owner avatar,
a priority pill and tag chips. The board header shows the scene title and counts;
search, priority/owner filters, lane collapse and local sorting need no extra
configuration.

Expected result:

- **未开始** — 写规格, 补测
- **进行中** — 实现, 联调, 阻塞项 (WIP 3/2, over the declared limit of 2)
- **已完成** — 验收, 回归

Each card exercises a different binding:

| Card | How it reaches its column |
| --- | --- |
| 写规格 | `status: @todo` is a reference to the `todo` status record |
| 实现 | bare `status: doing` equals the column ID |
| 补测 | `status: 待办` goes through `statusMap` to `todo`; `values: [0, "待办"]` is also declared |
| 验收 | `status: @done` matches the catalog record and column ID |
| 联调 | no status; `when: "progress > 0 && progress < 100"` places it in doing |
| 回归 | no status; the done rule `progress >= 100` places it in done |
| 阻塞项 | `blocked` is not a declared column; the doing rule still classifies its progress 20 |

The `statuses` catalog supplies IDs, labels, order and `doing`'s `wipLimit: 2`.
The board is read-only: review, edit and progress values stay in the model.

Run:

```sh
cepheus validate --root examples/kanban --viewmodel 任务看板.cepv
cepheus scene --root examples/kanban --viewmodel 任务看板.cepv
cepheus serve --root examples/kanban --viewmodel 任务看板.cepv
```

See [Kanban](../../skills/cepheus/references/views.md#kanban) for every option and
the expression grammar.
