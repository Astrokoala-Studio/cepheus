import base64
import json
import os
import urllib.request
import wave
from pathlib import Path

KEY = os.environ["MIMO_API_KEY"]
OUT = Path(r"C:\Projects\cepheus\pitch-video-v3\assets\voice")
OUT.mkdir(parents=True, exist_ok=True)

STYLE = (
    "你是一个对自己的产品非常有信心的销售，也是资深创始人。"
    "不是喊麦，不是纪录片旁白，而是一个人在白板前把一件他真正相信的事讲清楚。"
    "笃定、干脆、有画面感，语速正常偏快，重音落在关键词，句尾落地，偶尔停顿。"
)

TEXTS = {
    "s1": "你让 AI 做一个需求。它很快交来一份八千字的文档。你很认真，从第一页翻到最后。可它太长了，长到你已经忘了第一页在说什么。你告诉自己，先开工吧，AI 应该懂了。你其实不是在开工，你是在赌。赌它读懂了你的言外之意，赌它没有漏掉那条关键规则。然后它开始写代码，一行又一行。Token 一路烧到几亿。等它停下来，你才发现，它把一件你从没想过的事，做得非常认真。问题不在 AI 不够聪明。问题是，你从来没有亲眼看过，它到底理解成了什么。",
    "s2": "你不是不爱读文档。真的。是文档经常不给你读下去的理由。哪份是最新的？哪条决定覆盖了上一条？这条关系，从哪来的？为什么这段写着暂缓，下一段又像已经上线？信息散在聊天、需求、评论和旧版本里。你读得越多，越不确定。最后你放弃的不是阅读，你放弃的是对项目的理解。而 AI 那边呢？它只能继续猜。你失去理解，它失去对齐。然后，你们一起返工。",
    "s3": "Cepheus 把这件事拆成了一个很简单的结构：M、VM、V。M 是事实。事实不应该过时，也不应该自相矛盾。它是订单、状态、负责人、规则和关系。V 是视图。没人爱读一整页文字，所以事实可以变成星图、看板、甘特图、时间线、卡片、关系网、流程图，或者一张信息图。VM 不创造事实，它只负责把事实查询出来，绑定到你想要的视图上。你改的是事实，视图自己会变。更关键的是，事实会被编译。少了一个引用，编译失败；两个文件写出两个冲突值，编译也失败。AI 不能假装没看见，它会收到错误，然后回来通知你。一份 Markdown 被拆开，段落变成字段，句子变成关系，最后落成 CEP。这就是我们想要的：不是让 AI 写得更像人，而是让它和你看同一个事实。",
    "s4": "看一个更具体的例子。我说：我要改退货退款。七天无理由，仓库收货并质检通过后，才能退款；拒收和质检不通过，要关闭申请并通知用户。AI 没有先给我写一篇长文。它说：我按我的理解，画了流程图和架构图，你先看。左边是流程：申请、审核、寄回、收货、质检、退款。右边是架构：售后工单连到订单、仓储、质检、支付和通知。它把理解摊开给我看。我不用读八千字，我只需要看三十秒。",
    "s5": "我一眼就发现，流程不对。它把退款放在了质检前面。钱还没验货就退了。如果我是让它写一篇 Markdown，我大概率会扫一眼，觉得结构挺完整，就让它继续。但流程图把顺序摆在那里，我没法忽略。我说：退款必须移到质检通过之后。AI 改的不是一句描述，它改的是事实之间的顺序。流程图现场就变了，架构图里的支付依赖也跟着变。这就是视图的价值：它不是装饰，它是你和 AI 之间的一次对账。",
    "s6": "而且，这次对账很便宜。同一份需求，写成 Markdown 是八百三十三个 token，整理成 CEP 是四百一十四个，少了一半。一个 HTML 流程图要一千一百四十七个 token，而 CEPV 只写查询和绑定，五十二个。为什么差这么多？因为布局、样式、交互，本来就是内置的。AI 不需要每次重新画一遍。它只需要告诉系统：查哪些事实，用哪个视图，字段怎么映射。省下来的不只是 token，还有它重新理解需求的时间。",
    "s7": "你可能会问，那我直接让 AI 给我画一个流程图，不就行了？行。但每次你都得把需求再讲一遍，它再读一遍，再写一遍 HTML。Markdown 改了，HTML 不会自己改。HTML 里又全是布局和美化代码，AI 不爱看，人也懒得维护。最后你发现，AI 看的是 Markdown，你看的是 HTML，你们看的根本不是同一个东西。CEP 和 CEPV 把这两件事拆开：CEP 存事实，CEPV 负责查询和绑定。事实一改，视图现场就变，刷新都不用点。你改的是同一个东西，AI 和你，终于站在同一边。",
    "s8": "同一个事实，可以长成很多种样子。经理想看星图，快速看到业务全貌；运营看看板，知道每件事卡在哪；项目经理想看甘特图，知道先后和依赖；测试看时间线，知道每一步什么时候发生；开发可以看卡片，也可以看关系网；流程负责人看流程图；汇报的人看信息图。它们不是八份文档，它们是同一个事实的八个切面。你不需要在八个文件之间来回找。因为数据只有一份，看法可以有很多种。",
    "s10": "Cepheus 最后只做两件事。第一，让你和 AI 对齐。在开工之前，让它把理解变成你能看、能查、能验证的东西。第二，给知识一个更好的格式。不是一堆写完就过期的文字，而是可编译、可查询、可呈现的事实。下次让 AI 开工前，先让它给你看。看得见，才能对齐；对得齐，才不会返工。Cepheus。先看见，再开工。",
}


def synthesize(text, path):
    body = {
        "model": "mimo-v2.5-tts",
        "messages": [
            {"role": "user", "content": STYLE},
            {"role": "assistant", "content": text},
        ],
        "audio": {"format": "wav", "voice": "白桦"},
    }
    req = urllib.request.Request(
        "https://api.xiaomimimo.com/v1/chat/completions",
        data=json.dumps(body, ensure_ascii=False).encode("utf-8"),
        headers={"api-key": KEY, "Content-Type": "application/json"},
    )
    with urllib.request.urlopen(req, timeout=300) as response:
        payload = json.load(response)
    audio = base64.b64decode(payload["choices"][0]["message"]["audio"]["data"])
    with open(path, "wb") as handle:
        handle.write(audio)
    with wave.open(str(path)) as wav:
        return wav.getnframes() / wav.getframerate()


for scene, text in TEXTS.items():
    txt_path = OUT / f"{scene}.txt"
    wav_path = OUT / f"{scene}.wav"
    txt_path.write_text(text, encoding="utf-8")
    duration = synthesize(text, wav_path)
    print(f"{scene}: {len(text)} chars, {duration:.2f}s", flush=True)
