# 在自己的运行环境中采集

## 公开来源

- [Hacker News API](https://github.com/HackerNews/API) 的 topstories 列表前十，顺序以接口返回为准，可能与网页不同。积分不算点赞，外链讨论不把评论转计到原文。
- [GitHub Trending](https://github.com/trending?since=daily) 的全语言日榜前十。仅提取页面明确写出的日增星数，缺读数则留空。HTML 结构变化可能导致部分结果缺失。
- 网页仅直接读取 HN。其他平台可手工补充，也可把脚本生成的快照导入网页。榜单不代表全网覆盖。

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
- `brief` 输出候选证据和通用写稿任务。新线索尚未核实，缺一手或独立材料时先补证。不会向任何模型发送信息。
- `report` 在私有环境中读取网页导出的备份，输出两个观察窗口的聚合数据。把上面的示例文件名替换为实际名称。

每轮只存最新公开快照。要保留两次快照，请在覆盖前分别导入工作台，或在自己的私有环境另存。两个榜单同时请求，掉线或解析失败不代表没有热点。输出 `partial: true` 表示至少一个榜单不足 10 条。全线失败时不覆盖旧文件，单轮命令返回非零。按快照里的 `at` 检查新鲜度。

## 可扩展的接口

`main.mjs` 导出 `candidate`、`heat`、`merge`、`route`、`composePrompt` 和 `recap` 等纯逻辑接口。`test.mjs` 里有构造线索、校验热度、人工审批及回执的完整例子。以 ISO 时间传输，网页统一显示北京时间。

导入包采用 `kind` 等于 `xce-scan-v1` 的 JSON。`items` 数组内每项需含 `title, url, platform, scope, proof, at`。排名类另填 `board`（live 或 daily）与 `rank`。原帖另填 `original: true`、`published` 和实际读数。`proof` 是热度证据，`url` 是原始链接。每轮导入上限 500 条，单个工作区最多 1000 条。始终使用可信快照。

仓库没有启用定时任务、公开 Actions 采集或任何 X 写入接口。大范围检索、人工筛选、模型调用、审核以及发布均须另行安排。
