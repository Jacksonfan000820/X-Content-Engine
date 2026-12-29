# 在自己的运行环境中采集

## 公开来源

- [Hacker News API](https://github.com/HackerNews/API) 的 topstories 列表前十，顺序以接口返回为准，可能与网页不同。积分不算点赞，外链讨论不把评论转计到原文。
- [GitHub Trending](https://github.com/trending) 全语言日、周、月榜各前十。取原始榜位、项目页链接、同一行的新增星数和累计星数。缩写、缺失或无法辨认的读数留空。网页结构变化会影响解析。
- GitHub 公开仓库搜索。每个主题各查一组近 30 个 UTC 日期内创建、未归档、非派生仓库，按累计星数降序取前十。AI 视频用 `video-generation` 和 `seedance`，小游戏用 `mini-game` 和 `wechat-minigame`，独立开发线索用 `indie-hackers` 和 `saas`。主题由项目维护者填写，覆盖不全，SaaS 标签也不能证明是独立开发者。链接保留查询条件和起始日期。
- 单次扫描按榜源分别报告状态。无认证的搜索接口可能限流，遇到限制等待下一轮。对相同项目优先展示日榜，其他命中见 `contextBoards`。不会把同平台多个榜单计为跨平台。

## 全球垂直领域榜单雷达

| 方向 | 公开核验入口 |
| --- | --- |
| AI 视频 | [文生视频](https://arena.ai/leaderboard/text-to-video) · [图生视频](https://arena.ai/leaderboard/image-to-video) · [效果与价格](https://artificialanalysis.ai/video/leaderboard/text-to-video) · [视频请求份额](https://vercel.com/ai-gateway/leaderboards/video/models) · [开放模型](https://huggingface.co/models?pipeline_tag=image-to-video&sort=trending) |
| 小游戏 | [微信人气](https://www.momorank.com/rankings/popular) · [微信畅销](https://www.momorank.com/rankings/bestseller) · [抖音热门](https://ai.xianjianwendao.com/kb/rank?platform=dy_minigame) · [网页游戏](https://itch.io/games/html5) · [近七天高分](https://itch.io/games/top-rated/html5/last-7-days) |
| 独立开发 | [新品发布](https://www.producthunt.com/leaderboard) · [Show HN](https://news.ycombinator.com/show) · [收入线索](https://trustmrr.com/) · [项目日榜](https://github.com/trending) · [周榜](https://github.com/trending?since=weekly) · [月榜](https://github.com/trending?since=monthly) |
| 通用 AI | [文本偏好](https://arena.ai/leaderboard/text) · [模型使用量](https://openrouter.ai/rankings) |

网页只直接采集 HN。其余入口供手工查阅或交给具备检索能力的 AI。脚本自动采集范围见上节。微信、抖音榜单入口为第三方整理。使用前确认更新日、范围、版本与排序指标。平台累计票数不能当作单个模型的票数。自述、支付平台接入与审计是不同级别的证据。

即时榜、日榜按热度规则筛选。周月榜、能力评测与样本排序用于发现线索，名次本身不触发前十标签。需要其他合格热度证据，才进入写稿。相同项目仅因换榜、涨星或名次变化不重复交稿。

## 使用方式

Node.js 22+。仅使用内置模块。可在私有云工作区运行，不需要把数据推回 GitHub。

```sh
node --test test.mjs
node main.mjs scan
node main.mjs scan "$HOME/.xce-data"
node main.mjs brief "$HOME/.xce-data/scan.json"
node main.mjs report "$HOME/.xce-data/PRIVATE-backup.json"
```

- `scan` 不带目录时将 JSON 输出到标准输出。指定仓库外的绝对目录时原子替换 `scan.json`。请把示例路径换成自己的目录。
- `watch` 使用同一个目录，完成一轮后等一小时。可用 `node main.mjs watch "$HOME/.xce-data"`，按 Ctrl+C 停止。单进程运行，设备休眠或关闭后不再采集。可由外部调度器按时调用 `scan`。两种模式任选一种。
- `brief` 输出候选证据和通用写稿任务。任务要求先做选题策划，按题选择主写法和篇幅。产品题先用可核实的操作和结果交代用途，再分析设计或经营逻辑。新线索尚未核实，缺一手或独立材料时先补证。不会向任何模型发送信息。
- `report` 在私有环境中读取网页导出的备份，输出两个观察窗口的聚合数据。把上面的示例文件名替换为实际名称。

每轮只存最新公开快照。要保留两次快照，请在覆盖前分别导入工作台，或在自己的私有环境另存。掉线或解析失败不代表没有热点。`coverage` 分列来源、可用状态和数量。`partial: true` 表示至少一项请求失败、搜索结果不完整或基础榜单不足 10 条。主题样本允许少于 10 条。全线失败时不覆盖旧文件，单轮命令返回非零。按快照里的 `at` 检查新鲜度。

## 可扩展的接口

`main.mjs` 导出 `candidate`、`heat`、`merge`、`route`、`composePrompt` 和 `recap` 等纯逻辑接口。`test.mjs` 里有构造线索、校验热度、人工审批及回执的完整例子。起草时可用 `route` 的 `draft` 操作传入可选字符串 `plan`，只随私有版本保存。用 `composePrompt(record, voice, true)` 生成包含逻辑校对步骤的独立初校任务。以 ISO 时间传输，网页统一显示北京时间。

导入包采用 `kind` 等于 `xce-scan-v1` 的 JSON。`items` 数组内每项需含 `title, url, platform, scope, proof, at`。排名类另填 `board`（即时 live、日 daily、周 weekly、月 monthly、样本与评测 sample）与 `rank`。原帖另填 `original: true`、`published` 和实际读数。`stars` 仅指日榜当日新增，`totalStars` 为累计星数，`periodStars` 为周榜或月榜对应增量。其他单品可填 `metric` 单位、`dailyCount` 日增和 `totalCount` 累计数。`proof` 是热度证据，`url` 是原始链接。每轮导入上限 500 条，单个工作区最多 1000 条。始终使用可信快照。

仓库没有启用定时任务、公开 Actions 采集或任何 X 写入接口。大范围检索、人工筛选、模型调用、审核以及发布均须另行安排。
