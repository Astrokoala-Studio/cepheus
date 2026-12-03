# Cepheus 营销片制作规格

成片为 1920 × 1080、30 fps，时长 5 分 49.2 秒。主时间线在 `index.html`，十个场景各自有独立的 HyperFrames 合成。旁白原稿见 `SCRIPT.md`。

## 画面

开场和收尾回到同一间工作室。前一次点击押上整个应用的开发工时，最后一次点击发生在退款顺序已得到确认之后。人物有阅读、疲倦、按键、吃惊、指出问题和放松六个关键姿势。头部、眼睛、肩膀和手腕的动作保存在透明逐帧图集中。原画和生成图集的脚本在 `production/character/`。

3D 赌桌把开发工时做成筹码。筹码、骰子和牌面各用单一实体网格和纹理图集。赌桌采用逐帧软件渲染，以成片的 30 fps 无损读取 270 帧，再编码为 1080p 素材。编译段的冲压机接收两份来源，冲突时亮红灯，修正后送出合并结果。场景的灯光、几何、材质和时间函数在 `production/stage/stage.js`。需要重绘 3D 素材时，在 `production/stage/` 运行 `npm ci` 和 `python record.py`。录制依赖 Chromium、Python Playwright 和 FFmpeg。普通剪辑直接使用 `assets/film/` 下的成品素材。

验收时，开发者发出“改代码，质检通过以后再退款”的指令。左侧代码随即更新，右侧需求文档第十七页的旧条款被划出。下一位 AI 从条款读回代码，退款条件恢复成仓库签收。

开发文档评审段位于空箱退款和重生书封之间。镜头先停在传统 PR 的代码行，再让 AI 生成的变更滚过屏幕。时间线上的评审标记从 PR 退回开工前，停在第十七页的退款条款上，开发者批注“为什么不等质检？”。

## 产品演示

在营销片目录运行 `cepheus serve --root demo/returns --viewmodel 退货流程.cepv` 可查看内置流程图。编译前的问答直接对照退款条件。产品稿写质检通过，旧规则写仓库签收。两条线从各自的文件汇入编译器。成片使用这个样例实际返回的错误码 E_PROPERTY_CONFLICT，随后展示冲突值、对应文件和行号。人确认先验货，AI 修正旧规则并重新编译。改节点名称后，已打开的流程图收到新数据。

`benchmark/return-flow.cepv` 是片中逐行展示的视图模型。它查询“节点”及其关系，选择内置 `flow` 视图，将对象名 `$id` 绑定到标签，并用“说明”作摘要。在营销片目录运行 `cepheus serve --root benchmark --viewmodel return-flow.cepv` 可打开它。实际运行得到九个节点、八条关系，质检分支分别指向退款和关闭申请。 镜头先展示流程图、表格和时间线三种内置呈现模板，再逐行指向模型里的模板名、查询和标签绑定。将事实中的“质检”改名为“开箱质检”后，同一份模型读到新的节点名，两个分支仍各自指向原来的结果。扩展名保留在画面上，旁白称它为视图模型。

在营销片目录运行 `cepheus serve --root demo/progress --presentation 任务手牌.html` 可打开自定义牌桌。浏览器订阅任务名、模块、状态和剩余工时。演示录制使用同一工程的副本，一次保存将“退款接口”从进行中、4 小时改成已完成、0 小时。卡片移入完成区，已完成任务从一项增至两项，总剩余工时从 10 小时减至 6 小时。卡面、排序和进度都从查询结果生成。

## 数字与声音

`benchmark/count_tokens.py` 使用 `cl100k_base` 统计实际文件长度。Markdown 需求文档含背景、范围和验收条款，共 833 token。选取流程事实的 CEP 文件为 424 token。HTML 样图为 1,147 token，内置流程图的绑定文件为 52 token。在下一轮把相应的两份完整文件同时放进上下文时，合计分别为 1,980 和 476 token。绘图输出耗时按相同的 50 token/s 折算，分别为 22.94 秒和 1.04 秒。

小米 MiMo 的模型、音色和创始人口播风格保存在 `tts/mimo-gen.py`。各场文案在 `assets/voice/s*.txt`。生成器从环境变量 `MIMO_API_KEY` 读取凭据。重新配音后，按新 WAV 更新 `assets/voice/cues.json` 的字句起点和主时间线，再运行 `node make-captions.mjs`。生成器会核对字幕全文、音频长度及主时间线的时长。

配乐为秋成的《We Never（若如初见）Vibe 氛围版》。`production/music/score.py` 用相隔 68 小节的同一乐句延展时长，又为文档评审段衔接了八小节，视图模型演示中再衔接四小节。它读取主时间线上的实际旁白，在开口前压低音乐，停顿时缓慢抬起。将用户提供的原曲路径作为参数即可重建 `assets/bgm-v3.mp3`，可用 `--stems` 另存无损对白、音乐和混音。滚轮、筹码、扫码、按键和提示声分别跟随动作。母版目标为 −16 LUFS。

## 导出发布版

在 `pitch-video-v3` 目录中运行以下命令。HyperFrames 渲染画面，FFmpeg 将画面与已发布的中文混音和十个章节合成 MP4。

```sh
npm run render -- . --fps 30 --quality looks --workers 5 -o renders/picture.mp4
ffmpeg -i renders/picture.mp4 -i production/master/mix-zh.m4a \
  -f ffmetadata -i production/master/chapters.ffmeta \
  -map 0:v:0 -map 1:a:0 -map_metadata 2 -map_chapters 2 \
  -c copy -movflags +faststart renders/cepheus-pitch-viewmodel.mp4
```

改动旁白、配乐或音效后，可运行 `python3 production/music/master.py production/master/mix-zh.m4a` 从主时间线重新生成混音。该脚本使用 NumPy、SciPy 和 FFmpeg。剪辑改变章节位置时，相应更新 `production/master/chapters.ffmeta` 中以毫秒计的起止时间。
