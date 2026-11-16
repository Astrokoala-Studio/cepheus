# 三国演义：全书模型

这是独立于 `examples/三国` 语法小样的完整小说项目。Runtime 的 root 指向本文件夹，
递归编译全部 `.cep`。这里不要求目录注册，也没有 presentation 目录页。

以维基文库的[毛评本一百二十回正文](https://zh.wikisource.org/zh-hans/三國演義)为底本，
从黄巾起事到晋灭吴。作品对象、人物、势力、地点、战役、事件、文书、物品、谋略、
群体与回目都能查询，并通过显式引用连接。数据描述小说，不将它直接当作正史。

## 当前覆盖

| 内容 | 数量与范围 |
| --- | --- |
| 回目正文 | 120 回，599,145 个 Unicode 字符，含回内诗文 |
| 人物 | 1,096 个有原文姓名或经核实称呼索引的身份 |
| 人物档案 | 其中 320 条有情节简介；其余提供原文例句与命中回目 |
| 阵营 | 35，包括早期诸侯势力与后来建立的政权 |
| 地点 | 140，包括城邑、州郡、关隘、河流、战场与场所 |
| 战役 | 76，包括早期群雄、赤壁、荆益汉中、南征、北伐及三国终局 |
| 重大事件 | 73；战役和事件的回目依据合计覆盖全部 120 回 |
| 专题阶段 | 3；河北专题的阅读归纳，通过显式成员引用关联事件 |
| 物品、文书、计策 | 27，包括兵器、坐骑、玉玺、出师表、木牛流马等 |
| 群体 | 4；保留成员关系，不展开为虚构的两两连线 |
| 有向语义关系 | 11,377，包括人物联系、事件参与、阵营、地点与原文依据 |
| 全部记录 | 12,970，包括对象、群体和有向关系 |

准确机器统计在 [coverage.json](coverage.json)。原文链接、修订号及每回文本校验值在
[source-manifest.json](source-manifest.json)。原文完整收录和结构化注释的完备程度是
两件事：此处完整覆盖 120 回正文，但没有声称每个人物的所有生平细节都已结构化，
也没有声称所有释义已经逐句完成学术校勘。

## 运行

在仓库根目录运行；从其他位置使用这个文件夹的绝对路径：

```powershell
cepheus status --root "examples/三国演义"
cepheus validate --root "examples/三国演义"
cepheus mcp --root "C:\projects\cepheus\examples\三国演义"
```

运行多个示例时也可以 `--root examples --project 三国演义`。不要将 `examples` 本身
当作单一模型根目录，否则递归发现会同时读入相互独立示例里的同名对象。

查询文件已准备好，避免 shell 对 `$id` 和中文的转义差异：

```powershell
cepheus query --root "examples/三国演义" --query "@examples/三国演义/查询/分类概览.json"
cepheus query --root "examples/三国演义" --query "@examples/三国演义/查询/全部战役.json"
cepheus query --root "examples/三国演义" --query "@examples/三国演义/查询/赤壁参战人物.json"
cepheus query --root "examples/三国演义" --query "@examples/三国演义/查询/刘备.json"
cepheus query --root "examples/三国演义" --query "@examples/三国演义/查询/同名人物.json"
cepheus query --root "examples/三国演义" --query "@examples/三国演义/查询/回目目录.json"
cepheus call --root "examples/三国演义" --method model_get --input "@examples/三国演义/查询/第四十九回原文.json"
cepheus neighbors --root "examples/三国演义" --ids 赤壁之战 --depth 1
```

全部人物超过单页 200 条；使用常驻 MCP 的 cursor 分页、缩小筛选或 aggregate，
不要把第一页当作整部小说。不同单次 CLI 进程不能复用会话绑定的 cursor。

## 赤壁专题 presentation

```powershell
cepheus serve --root "examples/三国演义" --viewmodel "赤壁之战.cepv"
```

[赤壁之战.cepv](赤壁之战.cepv) 用 13 行选择九个事件，从江东议战到华容道释曹。
查询字段由映射自动推导；复用紧凑 Timeline，点击展开结果、影响和原文链接。
按小说回目顺序呈现，借东风等保留小说叙事性质。

## 河北专题 presentation

```powershell
cepheus serve --root "examples/三国演义" --viewmodel "曹操平定河北.cepv"
```

[曹操平定河北.cepv](曹操平定河北.cepv) 是一个 ViewModel 文件，
从 runtime 查询七个战事与事件，沿小说第三十至三十三回的顺序呈现。
运行时复用紧凑 Timeline；适合嵌入对话，点击事件展开起因、结果、影响和原文摘录。
没有独立网站外壳。原 HTML 地址保留为跳转。

日期位置使用回目标记，卡片间距不表示时长。补充记录位于
`事件/河北专题.cep`。摘录逐条核对引用回目的原文；全书正文未改动。

## 关系星图 presentation

```powershell
cepheus serve --root "examples/三国演义" --presentation "关系星图.html"
```

[关系星图.html](关系星图.html) 是独立 HTML 文件，使用 `builtin:star-map` view，
从 runtime 的同一 publication 读取 320 条人物档案、35 个阵营、76 场战役、4 个群体，
以及已记述的人物联系。各查询均未截断；重叠人物按 ID 合并。当前合计 441 个节点、
1,045 条联系，其中 6 个关系端点仅展示 ID，并明确标为“未展开”。此图选择有档案的人物，
不将全部姓名索引、全文和事件挤入同一张图。

拖拽旋转、滚轮或按钮缩放，搜索或点击节点聚焦，详情中的关系可继续跳转。实线与箭头
表示有向联系，虚线表示群体成员。颜色和空间位置用于布局；人物的阵营经历跨越不同时期，
不表示同一年的阵营版图。修改 `.cep` 后，browser SDK 会拉取新的 scene 更新视图。

## 文件与语义

- `作品.cep`：作品与来源说明。
- `回目/001.cep` 至 `120.cep`：每回名称、序号、前后回链接、来源与完整正文。
- `人物/`：简传、原文称谓、身份消歧、女性与家庭人物。
- `关系/`：有回目依据的亲属、结义、师承及分阶段主从关系。
- `阵营/`、`地点/`、`战役/`、`事件/`、`事物/`、`群体/`：各类结构化内容。
- `索引/`：从原文生成的姓名检索证据，以及从显式引用派生的有向语义关系。
- `查询/`：直接使用的 JSON 查询，不是另一份事实来源。

`回目`、`相关回目`、`联系依据回目` 是释义或关系的来源依据。`全文姓名命中回目`
仅表示字面姓名或指定别称出现，不等于实际在场、首次登场或所有出场范围。
同姓称谓也不能跨回目自动认定为同一人。

吴将、蜀将马忠分别是 `马忠_吴`、`马忠_蜀`；张南、张温、李丰等同名人物同样
区分。城邑 `许昌` 与人物 `许昌_会稽` 不合并。刘岱的条目注明小说自身叙述中的
身份问题，不能把两个 ID 当作已经解决了版本与史实争议。`人名索引` 类型承载尚不宜
合并身份的字面称呼。

阵营经历与主从列表是小说明确记述的部分关系，不承诺完整履历。建国前的曹操、
刘备和孙氏势力与曹魏、蜀汉、孙吴分别建模；人物档案的概括势力引用带有阶段说明。
有向边的 `语义类型` 保留来源字段名称，具体回目与说明读取源对象；同现不推导友谊、
敌对或亲属。群体也不推导两两关系。

## 来源与复现

`地点.cepv` 是可独立嵌入的地点地图，`默认卡片.cepv` 为地点引用自动配置小地图。
目前 140 个地点中有 9 个带有来源的 WGS84 参照位置（汉中、定军山、长安、成都、
洛阳、许昌、襄阳、涿郡、徐州）；其余地点在打开卡片时自动按名称搜索，
唯一匹配才显示现代参照位置，歧义或查不到则保留文字说明。`地名搜索.cepv`
用没有模型坐标的新野演示此流程。外部匹配只缓存，不写回模型。今城市坐标只作区域参照，
不等于古城址或郡州边界。原始坐标、来源条目与修订号保存在 `地点/定位来源.json`。
坐标来自 [Wikidata](https://www.wikidata.org/wiki/Wikidata:Licensing)，结构化数据使用 CC0；
地图使用 [Natural Earth 公有领域物理底图](https://www.naturalearthdata.com/about/terms-of-use/)，
现代河流与陆地不表示古代疆界或行军路线。这些字段不改变原有小说正文。

古典小说正文属于公有领域。下载只抽取小说正文与诗文，不包含网页导航和现代附录
传记文字。文字采用维基文库简体显示，做字符转换、段落外围空白及空白行的规范化，
不是原刻本的影印转写。

[附录人物表](https://zh.wikisource.org/zh-hans/三國演義/附錄4)只用于候选名称发现。
不复制其现代传记，也不信任它的总人数和登场回目作为结论；名称必须能在原文或
经核实别称中匹配才进入检索层。未匹配候选和同名处理策略保留在 coverage.json。
比如没有把曹冲、孙尚香、马云禄、童渊等未经本底本支持的身份塞入模型。

```powershell
python -m pip install -r tool/sanguo-requirements.txt
python -X utf8 tool/import_sanguo.py
python -X utf8 tool/index_sanguo.py
dart run tool/verify_sanguo.dart
# 检查已安装的原生 MCP 进程也能读取全文项目：
dart run tool/verify_sanguo.dart "C:\Users\wu\AppData\Local\Pub\Cache\bin\cepheus.exe"
```

下载缓存位于仓库 `.dart_tool/sanguo-source`。导入器只生成回目和来源清单；索引器只
生成自己的 `索引/` 文件和覆盖统计，不改写人工编写的简传与事件。修改结构化引用后
重新运行索引器，以同步派生有向边。

验证包括全部 120 回正文校验、名称命中的原文证据、分类与引用正确性、全书叙事覆盖、
人物与地点消歧、关系查询、分页，以及通过真正的 stdio MCP 读取完整单回正文。
