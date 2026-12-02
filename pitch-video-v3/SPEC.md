# v3 视觉与节奏规范

## 目标
让陌生人在前 15 秒觉得“这说的就是我”，在中段亲眼看见一次理解错位被抓出来，最后理解 Cepheus 的两个价值：与 AI 对齐、更好的文档格式。

## 输出
1920×1080，30 fps。旁白（MiMo 白桦，自信销售）+ 烧录字幕 + 音乐 + 动作音效。时长由旁白和叙事决定，不追求短。

## 视觉
- 底色：冷瓷白 `#F3F5F7`；墨黑 `#111418`；信号橙 `#FF5A36`；成功绿 `#1F9D68`；错误红 `#D93838`。
- 字体：Inter 900 标题，Inter 400/600 正文，JetBrains Mono 代码与数字。
- 材质：纸张、文档、真实 UI 逻辑、极简矢量 mock。不要蓝紫渐变、玻璃、霓虹、无意义粒子。
- 每镜一个主角；关键文案 ≥32px；字幕 64–78px。

## 场景
1. **s1 Hook**：一份超长连续卷轴持续 scroll；点击“开工”后进入“你在赌”的赌博隐喻；AI 代码流与 token 计数器飙升。
2. **s2 Docs**：文档、聊天、评论、旧版本形成动态漩涡；四问弹出；项目理解节点逐渐断开。
3. **s3 MVVM**：M / VM / V 三层；八个精美 view mock；Markdown dissolve 成 CEP；编译冲突与 AI 通知。
4. **s4 Case**：退货退款需求；AI 给出流程图 + 架构图；明确“我按理解画的，你先看”。
5. **s5 Catch**：用户发现退款在质检前；红圈定位；事实顺序改变；流程和架构现场更新。
6. **s6 Cost**：真实样例 token 对比：833→414；1147→52。标注 cl100k_base。
7. **s7 Why**：Markdown+HTML vs CEP+CEPV；stale 对比；AI 不爱布局代码；CEP 改，视图即时变。
8. **s8 Views**：复用 s3 的八个 mock views；一份事实向八个切面广播。
9. **s10 Close**：只讲两件事：与 AI 对齐；更好的文档格式。

## 动效
- 卷轴：连续长文档，单视口滚动，scrollbar 同步；不要分页。
- 文档漩涡：多层文档绕中心旋转，问题标签从文档中弹出。
- MVVM：事实从 Markdown 行拆成字段，飞入 CEP 代码卡。
- View mock：星图、看板、Gantt、Timeline、Cards、Graph、Flow、Infographic。
- 纠错：错误节点红色脉冲，随后节点沿路径移动到正确位置，所有依赖同步重排。
- 对比：数字滚动 + 横向条形；CEP 侧绿色，旧方式侧灰色/红色。
- 转场：对象匹配切换、颜色洪水、横向 whip、点击 iris，至少 4 种。

## 声音
- 音乐沿用已授权曲目，voice 下自动 duck。
- 音效覆盖：scroll、click、coin、code type、error、whoosh、pop、riser、impact、success。
- 响度目标：−16 LUFS 左右，true peak ≤ −1.5 dBTP。

## Benchmark
- Markdown：833 tokens
- CEP：414 tokens（−50.3%）
- HTML：1,147 tokens
- CEPV：52 tokens（−95.5%）
- 计数方式：tiktoken `cl100k_base`；样例位于 `benchmark/`。
- 输出时间如出现，必须标注“按 50 tok/s 估算”。

## QA
- 首屏必须让人感到文档长到读不完。
- S4 暂停帧必须同时看懂流程和架构。
- S5 暂停帧必须一眼看到“退款在质检前”是错的。
- S7 暂停帧必须看懂 Markdown/HTML 两套东西会失步。
- S8 八个视图都来自同一事实，不使用旧版基础 UI。
- 字幕与关键文案在手机宽度可读。
