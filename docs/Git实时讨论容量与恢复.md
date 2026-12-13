# Git 实时讨论的容量、归档与恢复

## 先判断服务器能承担哪种负载

本文按 1 个虚拟 CPU 核心、1 GiB 内存估算小型 VPS。仅凭 CPU 主频无法推算容量。要让同一场讨论的 1 万名读者都实时收到消息，现有 1 GiB VPS 不宜直接上线。可先给实时连接设上限，其他读者由浏览器分时补读。需要全员实时的活动，默认 Caddy 建议从 **4 GiB** 的独立实例开始复测。已有独立证书管理的 Nginx 站点可从 **2 GiB** 开始复测。两种规格都需要在实际服务器上验证公网出口、峰值发言频率和系统余量。

普通 GitHub 讨论直接使用 Issue 评论。开启集中结算后，浏览器向登记的公论服务提交签名发言。PostgreSQL 在一笔事务内验证扣费、保存批次和回执。提交成功后，API 按 Issue 读取一次新增批次并通过 SSE 推送。不同 API 实例通过 PostgreSQL 通知唤醒，另有批量游标核对用于补漏。讨论仓库的 GitHub Actions 定时将已结算的原文和签名批量写入 Git。每位读者都无需克隆仓库，也无需为每次发言创建 Git 提交。

- **阅读延迟**取决于实时连接是否有名额。满员时客户端收到带有 `X-Gonglun-Stream-Mode: poll` 的 429，前台每隔 15 到 25 秒按游标补读，每隔约 3 到 4.5 分钟重试推送。普通错误使用退避重连。页面隐藏 15 秒或离开时释放连接，回到前台时补读。
- **同时登录公论网站**的用户打开 Git 讨论时，收起的站内通知栏每隔 45 至 60 秒检查一次，打开通知面板或离开 Git 讨论页时恢复站内通知推送。站内通知与 Git 发言是两项独立服务。下方负载测试只模拟 Git 讨论成员，不含公论主站的通知、积分、其他标签页和普通工作台流量。
- **带宽**取决于平均每条消息的字节数、接收人数和发言频率。同一条约 486 字节的短消息推给 1 万人，每秒一条约需 38.9 Mbit/s，每两秒一条约需 19.4 Mbit/s。另计 HTTP/TLS、心跳、初次补读和其他流量。多场会议按各自接收人数分别计算。定时同步能降低长连接开销，仍然需要传输所有发言。
- **访问 GitHub**时，公开仓库共享可公开读取的元数据，成员权限按各自凭证核验。目前每个 API 进程最多并发 32 个 GitHub 请求。排队、授权、仓库成员查询和[GitHub 的主限额与二级限额](https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api)仍会影响入场和续期。多个实例及浏览器还会产生额外请求。
- **归档延迟**取决于调度、仓库权限和积压。工作流按五分钟计划触发，[繁忙时可能推迟或跳过](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#schedule)。可手动运行贡献点工作流追赶进度。未提交到 Git 的发言、余额、使用时长、扣费回执和去重信息均需独立的 PostgreSQL 备份。

## 本地实测记录

2026 年 12 月 12 日至 13 日在 Docker Desktop 的 Linux 容器中测试。每组都限制为 1 核，目标是同一场讨论的 1 万名模拟登录成员。下表中的内存是全部服务器进程所在容器的活跃内存峰值。基准组从空讨论开始，模拟 GitHub 请求延迟 40 毫秒。完成入场后由一个独立作者每两秒发布一条签名短文本，持续 30 分钟，共 900 条，预期投递 900 万次。提前触发内存保护的组没有进入发言阶段。

| 代理与资源 | 实时连接 | 定时同步 | 活跃内存峰值 | 平均 CPU | p95 延迟 | 结果 |
| --- | ---: | ---: | ---: | ---: | ---: | --- |
| Caddy，1 GiB，默认内存目标 | 全部 | 0 | 928 MiB | — | — | 约 4,350 人入场时超过 89% 保护线，提前停止 |
| Caddy，1 GiB，目标 470 MiB | 250 | 9,750 | 924 MiB | 100% | 20.68 秒 | 全部送达，CPU 饱和 |
| Caddy，1 GiB，目标 635 MiB | 250 | 9,750 | 948 MiB | 90.9% | 20.66 秒 | 全部送达，余量很小 |
| Caddy，3 GiB，默认内存目标 | 10,000 | 0 | 2,520 MiB | 37.4% | 0.465 秒 | 全部送达，p99 为 0.734 秒 |
| Nginx，1 GiB | 全部 | 0 | 987 MiB | — | — | 8,951 人入场时超过 94% 保护线，提前停止 |
| Nginx，768 MiB | 1,000 | 9,000 | 689 MiB | 35.9% | 20.30 秒 | 全部送达，正文约 18.34 Mbit/s |
| Nginx，768 MiB，代理 gzip | 250 | 9,750 | 651 MiB | 41.1% | 20.49 秒 | 全部送达，正文约 3.36 Mbit/s |

表中的全员推送失败点是本轮采样触发的停止位置，不能作为安全人数上限。以上未压缩的 Nginx 两组采用同等连接设置的试验配置。Caddy 另测 740 MiB 内存目标，250 个推送名额，15 分钟内 450 万次投递全部完成，峰值 920 MiB，CPU 平均 54.8%，p95 为 20.50 秒。测试时间较短，不能保证长时间维持该水平。

### 一万名读者和 50 名发言人

进一步用 Nginx 测试已有讨论。1 万名模拟登录成员在 240 秒内分批入场，每人补读 500 条历史记录。另有 50 名作者轮流发言，每两秒同时提交两条签名消息，持续 30 分钟。模拟 GitHub 请求延迟 120 毫秒，允许压缩 JSON。收到全部发言后，读者在 60 秒内分批停止计时并退出。

两种配置均独立运行两次。每次都核对了 500 万次历史读取、1,800 份扣费回执和 1,800 万次新增投递，未发现丢失、重复、乱序或断流。每次 1 万份停止计时请求全部确认，退出后服务端推送连接归零。下表的内存峰值包括入场和离场，正文带宽只统计发言阶段。

| 容器限额与推送名额 | 活跃内存峰值 | 平均 CPU | 读者 p95 | 读者 p99 | 作者回执 p95 | 正文带宽 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 768 MiB，250 人推送，首次 | 676.3 MiB | 39.3% | 20.514 秒 | 23.023 秒 | 133 毫秒 | 7.23 Mbit/s |
| 768 MiB，250 人推送，复测 | 689.6 MiB | 37.1% | 20.530 秒 | 23.040 秒 | 134 毫秒 | 7.23 Mbit/s |
| 1,536 MiB，全部推送，首次 | 1,198.3 MiB | 39.5% | 0.546 秒 | 0.733 秒 | 346 毫秒 | 38.97 Mbit/s |
| 1,536 MiB，全部推送，复测 | 1,195.2 MiB | 38.6% | 0.562 秒 | 0.820 秒 | 370 毫秒 | 38.97 Mbit/s |

每组入场另需传输约 182 MB 的历史正文，分摊到四分钟约为 6.1 Mbit/s。按每秒一条同等长度的短消息估算，全员实时推送每小时约需 17.5 GB 正文流量。若出口只有 10 Mbit/s，这一负载下即使增加内存也无法保持实时。请单独核算公网带宽和月流量限额。

两轮复测分别调用模拟的 GitHub 接口 136,297 和 139,896 次，包含入场、发言、权限刷新和离场。绝大多数用各成员的独立凭证调用用户和仓库接口。GitHub 会分别计算个人授权、未登录请求和 Actions 的额度，也有并发与二级限流。测试中的延迟没有模拟这些限流。公网上线时要分别观测各类凭证的剩余额度、授权排队时间和 403、429 响应。参阅 [GitHub REST API 限额](https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api)。

这些客户端直接访问 API。若 1 万个浏览器均从未缓存的首页进入，按 [Chrome 实测脚本体积](推荐首页与首屏性能.md)还需传输约 1.23 GB。分摊到四分钟，仅首屏脚本就需要约 41 Mbit/s，未计入样式、离线预缓存和讨论工作台。

本次构建的离线清单包含 150 个文件，合计 3,012,376 字节。其中 119 个使用预生成的 Brotli 版本，其余按原文件计算，合计 1,128,632 字节。如果 1 万台新设备各下载清单内所有文件一次，约需 11.3 GB，四分钟内传完约需 376 Mbit/s。清单中包含首屏脚本，不可将两项简单相加。浏览器已有缓存、代理压缩、协议开销和重复请求会改变实际流量。可提前安排分批入场，或用 CDN 分担带内容哈希的静态文件，保留 API 独立鉴权及入口页的更新检查。

### 一百场同时进行的讨论

用同一套 1 核、768 MiB、Nginx 和 250 个实时名额，安排 100 场讨论，每场 100 名登录成员和 5 条历史。100 名独立作者每秒轮流发出 10 条消息，持续三分钟。每条只发给本场的 100 名读者。全部 1,800 份回执、18 万次投递和 1 万次停止计时都已核对，退出后无残留推送连接。活跃内存峰值 664.6 MiB，平均 CPU 40.8%，读者 p95 为 20.517 秒，作者回执 p95 为 130 毫秒，正文带宽约 1.58 Mbit/s。每秒发言数较高，但每条的接收人数更少。

### 一万名在线成员各发言一次

沿用 100 场讨论和 250 个推送名额。每位成员复用自己的 HTTPS 连接发言一次，所有人合计发布 10,000 条短文本。每场的每名读者都应看到 100 条新增发言，总计 100 万次投递。只在入场时预置余额，退出时按每个账号的实际使用时长、应得奖励和发言支出核对结余。此处分别改变容器限额和发言节奏，网络与授权假设不变。

| 容器限额与发言节奏 | 活跃内存峰值 | 平均 CPU | 作者回执 p95 | 读者 p95 | 结果 |
| --- | ---: | ---: | ---: | ---: | --- |
| 768 MiB，每秒集中发 25 条 | 734.0 MiB | — | — | — | 发到 7,700 条时触发 94% 内存保护，提前停止 |
| 1,024 MiB，每秒集中发 25 条 | 735.5 MiB | 73.7% | 277 毫秒 | 20.652 秒 | 全部送达，账目一致 |
| 768 MiB，每 250 毫秒发 5 条 | 702.1 MiB | 68.5% | 129 毫秒 | 20.553 秒 | 全部送达，账目一致 |

两组完成测试的配置均核对了 1 万份发言回执、100 万次投递及 1 万份停止计时结果，没有丢失、重复、乱序或断流，离场后无残留推送连接。每秒 25 条的 1,024 MiB 组在已完成 9,382 人离场时达到内存峰值。每秒 20 条的 768 MiB 组同时降低了单次并发量和平均发言频率，不能据此认定每秒 20 条就是稳定上限。

每秒 25 条的 768 MiB 组触发保护后主动中断，未发生 OOM，也未完成全部投递和离场检查。1 GiB 的容器跑完一次不代表 1 GiB 的整机可以长期承担相同负载。这些测试覆盖上万人分时参与写入，未测试 1 万人同一瞬间提交。

### 同时打开已有讨论

用 1 核、768 MiB 和 Nginx，在 15 秒内安排 1,000 名成员打开同一场已有 500 条签名短文本的讨论。每组均逐条核对 50 万条历史记录和随后 6,000 次推送。对比的是同一测试程序下逐步启用的优化，每轮的签名、发言编号、时间和调度略有差别。

| 读取方式 | 入场结束时消息分页调用数 | 历史响应正文总量 | 预置历史到全部入场耗时 |
| --- | ---: | ---: | ---: |
| 逐人读取，代理按请求压缩 | 6,001 | 24.36 MB | 28.94 秒 |
| 复用完整页，代理按请求压缩 | 995 | 24.32 MB | 19.19 秒 |
| 复用完整页和 gzip 结果 | 895 | 18.27 MB | 19.59 秒 |

每次请求仍独立核验仓库和讨论访问权限。完整的 100 条展示页可在同一进程复用 15 秒，末页仅供定时同步复用最多 1 秒。主动刷新会重新读取末页。缓存最多保留 1,024 页，原文和压缩结果共用 8 MiB 预算。表中调用数统计 `GitLiveStore.messages`，不含权限、余额、游标查询和其他 SQL。归档读取保留完整的签名和凭据。

### 一千名作者集中发言

在 1 核、768 MiB 的 Nginx 测试环境中，1,000 名读者先进入同一场空讨论，随后 1,000 名独立作者同时开始连接、签名和提交，每人发一条。模拟 GitHub 请求延迟 120 毫秒。两组均收齐 1,000 份回执与 100 万次投递。作者和读者延迟均从每次提交请求发出时开始计算，整批耗时从触发并发任务开始计算。

| 阅读模式 | 作者回执 p95 | 读者 p95 | 整批收齐耗时 | 每次投递平均正文 | 平均正文带宽 |
| --- | ---: | ---: | ---: | ---: | ---: |
| 全部实时推送 | 9.54 秒 | 10.88 秒 | 13.95 秒 | 459 字节 | 263.4 Mbit/s |
| 全部定时补读，允许 gzip | 9.60 秒 | 21.46 秒 | 28.39 秒 | 72 字节 | 20.4 Mbit/s |

实时组在本地回环网络上短时间内传输了约 459 MB 的消息正文。如果公网出口为 10 Mbit/s，仅传输这些字节理论上就需约 367 秒。定时补读可把多条记录压缩在一页中。以上只验证一次突发写入，持续发言会增加积压。不能按比例推断万人同时写入时的结果。

### 一万条签名发言实际写入 Git

在本地测试数据库和临时 Git 仓库中，每组共提交 10,000 条短文本，每批最多 300 条触发一次归档。签名、HTTP 接收、扣费、Actions 使用的归档程序、Git 写入和压缩后回读均实际执行。GitHub 身份和 Git 数据接口由本地适配器模拟，未向线上仓库写入数据。

| 模拟账号和签名设备 | JSONL 原文 | 含提交历史的 Git 对象包 | 数据库压缩分段载荷 |
| --- | ---: | ---: | ---: |
| 50 个账号共用一台设备 | 10,778,784 字节 | 2,025,492 字节 | 2,138,155 字节 |
| 10,000 个账号共用一台设备 | 10,882,254 字节 | 2,305,024 字节 | 2,141,262 字节 |
| 10,000 个账号各用一把独立的设备密钥 | 10,882,254 字节 | 3,072,120 字节 | 2,873,742 字节 |

每组生成 34 次归档提交和 34 个 JSONL 分段，再次运行归档没有创建空提交。回读验签 10,000 条全部通过，实际记账 10,000 笔，待归档为零。独立设备组还核对了 1 万把不同的公钥及每个账号的扣费和余额。此处用分批写入测量储存成本。账号、索引、日志、工作副本及备份需要额外存储。测试文本短且格式重复，长文本、不同签名和真实内容的压缩率会有差异。

另测 1 万名作者各使用一把独立密钥，一次追赶 1 万条积压。工作流合并为 3 次 Git 提交，写入 13 个文件，单个文件均不超过 1,000,000 字节。回读验签和逐户记账检查均通过。复测时将下方最后一条命令的 `--perRun` 改为 `10000`。

### 长期运行的仓库

按五分钟一次且每次都有新发言估算，一场讨论每天至少增加 288 个分段。若始终存放在同一个目录，约 11 天就会超过 [GitHub 建议的单目录 3,000 项](https://docs.github.com/en/repositories/creating-and-managing-repositories/repository-limits)。新版按分段起始序号分目录。起始序号 1 至 1,000 仍可直接存入 Issue 目录，此后每一千个起始序号共用一个子目录。例如 `gonglun/live/2/parts-0/1/1001-1300.jsonl`。分段可跨越序号区间，文件名始终给出实际起止位置。已有平铺文件不移动，核验工具会一并检查新旧目录、缺口、重叠和摘要。

每次提交以约 4 MiB 正文、最多 50 个分段为目标，单个文件以 1,000,000 字节为分段目标，完整保留单条签名记录。分目录只能控制目录宽度，不能限制仓库总量。应定期检查 `.git` 实际体积、克隆时长、归档耗时和积压。接近 [GitHub 建议的仓库规模](https://docs.github.com/en/repositories/creating-and-managing-repositories/repository-limits)前，可为后续新活动另建讨论仓库。保留原仓库、已有账目和数据库备份，避免改写已核验的历史。

安装项目依赖、启动本地开发数据库后，可在仓库根目录复测。程序只接受回环地址的测试数据库，使用独立临时 schema，测试结束会清理该 schema 和临时 Git 仓库。

```sh
npm run db:up
npm run test:git-archive -- --messages=10000 --writers=50 --perRun=300
npm run test:git-archive -- --messages=10000 --writers=10000 --perRun=300 --devices=writers
```

## 本地复测

在有 Docker、Linux 容器、cgroup v2 和 Node.js 24 的开发机上执行 `npm ci`。请预留负载客户端的内存和磁盘空间。程序为每轮测试创建独立的 PostgreSQL 16、当前源码构建的 API 和反向代理，使用内部证书，无公网端口，不读取部署用数据库或令牌。构建镜像时需要可用的依赖源或本地缓存。

```sh
# 先用少量用户确认环境
npm run test:git-soak -- --users=100 --members=100 --seconds=30 --streams=25 --githubMs=40

# 1 核 1 GiB，250 条推送，其余读者定时同步
npm run test:git-soak -- --users=10000 --members=10000 --memory=1024 --seconds=1800 --ramp=210 --guard=94 --githubMs=40 --streams=250 --edgeMiB=635

# 1 核 3 GiB，全部推送
npm run test:git-soak -- --users=10000 --members=10000 --memory=3072 --seconds=1800 --ramp=180 --guard=94 --githubMs=40

# 预留部分内存，试验 Nginx 和 1,000 条推送
npm run test:git-soak -- --proxy=nginx --users=10000 --members=10000 --memory=768 --seconds=1800 --ramp=180 --guard=94 --githubMs=40 --streams=1000

# 核对 50 万条已有记录，允许 gzip
npm run test:git-soak -- --proxy=nginx --users=1000 --members=1000 --seconds=12 --ramp=15 --memory=768 --guard=94 --githubMs=40 --streams=1000 --gzip=1 --history=500

# 50 名作者轮流发言，每两秒同时提交两条。换成 --memory=1536 --streams=10000 可测全员推送
npm run test:git-soak -- --proxy=nginx --users=10000 --members=10000 --history=500 --memory=768 --guard=94 --seconds=1800 --ramp=240 --streams=250 --gzip=1 --publishMs=2000 --githubMs=120 --writers=50 --burst=2 --leave=60

# 100 个讨论，每场 100 名读者，合计每秒 10 条发言
npm run test:git-soak -- --proxy=nginx --users=10000 --members=10000 --rooms=100 --history=500 --memory=768 --guard=94 --seconds=180 --ramp=240 --streams=250 --gzip=1 --publishMs=1000 --githubMs=120 --writers=100 --burst=10 --leave=60

# 登录成员复用各自连接，在所在讨论中每人发言一次
npm run test:git-soak -- --proxy=nginx --users=10000 --members=10000 --rooms=100 --history=500 --memory=1024 --guard=94 --seconds=400 --ramp=240 --streams=250 --gzip=1 --publishMs=1000 --githubMs=120 --writers=members --burst=25 --leave=60

# 将同样的发言分成每 250 毫秒 5 条，限 768 MiB
npm run test:git-soak -- --proxy=nginx --users=10000 --members=10000 --rooms=100 --history=500 --memory=768 --guard=94 --seconds=500 --ramp=240 --streams=250 --gzip=1 --publishMs=250 --githubMs=120 --writers=members --burst=5 --leave=60

# 一次集中发言。换成 --streams=0 --seconds=16 可测全部定时补读
npm run test:git-soak -- --proxy=nginx --users=1000 --members=1000 --memory=768 --guard=94 --seconds=1 --ramp=30 --streams=1000 --gzip=1 --publishMs=60000 --githubMs=120 --writers=1000 --burst=1000 --leave=15
```

每个读者保持独立的 TLS/HTTP2 客户端连接，读取钱包和初始历史，登录成员开始计时，首分钟后上报一次，此后约每五分钟上报。`--rooms` 控制 Issue 数，`--members` 控制模拟登录人数，`--history` 指入场前预置的发言总数，`--writers` 指另行预充值的作者数。每隔 `--publishMs` 毫秒有 `--burst` 名作者同时发言，默认每两秒一人发一条。`--gzip=1` 允许压缩 JSON，实时推送始终不压缩。`--leave` 大于零时，按指定秒数分散发送停止计时请求，等到账目确认后再关闭连接。默认直接断开。

使用 `--writers=members` 时，登录成员在自己的阅读连接上轮流发言，成员数应是讨论场数的正整数倍。启用 `--leave` 后，退出时逐户核对初始余额、计时奖励和发言支出。HTTPS 测试在同一设备上签名，独立设备的归档大小使用上面的 Git 测试单独测量。

客户端检查发言编号、序号、作者、房间、扣费回执和实际投递量，所有读者离开后还要检查服务端推送连接归零。若超出内存保护比例、发生 OOM、断流、丢失、重复、乱序或请求失败，测试以非零状态结束。

服务器三个进程共享一个 CPU 配额和内存上限，禁止额外交换空间。客户端在单独容器运行。`highWater` 为采样到的活跃内存峰值，按 `memory.current - inactive_file` 计算，常规每 10 秒采样，可能漏掉瞬时峰值。`cpuPercent` 为入场结束至最后一条投递期间的平均 CPU，`p95` 为作者开始提交至读者收齐该批次所需毫秒数的第 95 百分位。`deliveryMbps` 仅统计应用层消息内容。

测试使用同机回环网络和模拟的公开 GitHub 仓库，所有成员均有仓库写入权限。真实的 GitHub 授权、限流、Actions 调度、浏览器渲染、既有大库、同时打开首页、突发登录和万人同时写入都需要另测。容器限额没有计入整台 VPS 的操作系统和 Docker 服务。API 和代理容器的文件描述符上限设为 65,536，部署前也需核对宿主机的可用资源。

## 部署与回退

1. 按[部署说明](../README/云服务器部署.md)备份生产 PostgreSQL。先将 API 升级至数据库版本 58，迁移会逐房间分批为旧记录补齐摘要。请为升级事务、日志和磁盘预留空间。
2. 在 `deploy/.env.prod` 中配置 `GONGLUN_PUBLIC_ORIGIN`。小内存机器可从 `GONGLUN_GIT_STREAM_LIMIT=250` 开始测试，按实际资源和入场人数调整。推送上限按 API 进程计算，留空不设限，填 `0` 全部定时同步。`GONGLUN_CADDY_MEMORY` 会传给 `GOMEMLIMIT`，属于 [Go 运行时软限制](https://go.dev/doc/gc-guide#Memory_limit)，调得太低可能增加垃圾回收的 CPU 开销。留空沿用运行时默认值。修改后按原部署流程重建相关容器，核对配置、文件描述符上限和健康状态。
3. 各讨论仓库管理员从公论重新下载贡献点工作流，更新默认分支的 `.github/workflows/gonglun-points.yml`，按[仓库设置说明](本地文件阅览.md)配置并运行一次。旧工作流只保存数字进度，需要升级才能核对历史摘要。第一次升级会读取原归档文件，核对完成后写入摘要和服务凭据。已有独立归档工作流的仓库也要同步更新对应文件。
4. 逐步增加真实用户，观察内存、CPU、网络出口、数据库连接、HTTP 429/5xx、授权失败、末尾消息延迟和归档积压。定时同步时仍有大量 HTTPS 会话，遇到资源紧张应限制入场人数或扩容。需要回退限流配置时恢复原环境变量并重新部署。数据库结构已升级后，不要直接切回读不懂压缩分段或暂停标记的旧镜像。

### 核对实际 VPS 的余量

在使用默认部署路径的 Linux 服务器上，从公论仓库根目录执行以下只读检查。小型 VPS 尤其要核对实际可用内存、容器所在磁盘和云服务商的公网出口限额。

```bash
nproc
free -h
df -h "$(docker info --format '{{.DockerRootDir}}')"
stack=(docker compose -f deploy/docker-compose.prod.yml)
if [[ -f deploy/.env.prod.nginx ]]; then
  stack+=(-f deploy/docker-compose.nginx.yml --env-file deploy/.env.prod.nginx)
fi
stack+=(--env-file deploy/.env.prod)
"${stack[@]}" ps
"${stack[@]}" stats --no-stream
"${stack[@]}" exec -T api sh -c 'ulimit -n'
```

分别在空闲、分批入场、持续发言和集中离场时取样。容器统计会包含内部通信，核对公网流量时应使用云服务商的出口监控。若系统可用内存持续下降、交换空间不断增长、消息延迟随时间上升或计时请求超时，应暂停新用户入场，保留健康检查和归档能力。不要在生产 VPS 上同时运行压测客户端。

## 可选的 Nginx 代理

### 从默认 Caddy 切换并自动续签

已按默认方式部署的单域名站点，可以让 Docker 版 [Certbot](https://eff-certbot.readthedocs.io/en/stable/install.html#alternative-1-docker) 单独管理 Nginx 的证书。以下操作只切换代理，不更新前后端镜像，不更改 `deploy/.env.prod`、`deploy/.env.image`、API 或 PostgreSQL。已有独立证书的站点可继续使用下节的手动流程。

要求使用 root、systemd、Docker Compose、curl、OpenSSL、flock 和 timeout。使用默认配置文件，域名须指向这台主机，公网 80 和 443 均可用。若配置了 IPv6，请同时核对 AAAA 记录。脚本要求标准的 Caddy 容器、单个 Compose 网络、项目内的 Caddyfile 和一个小写域名。请勿与更新、恢复或其他证书操作并行执行。

1. 在服务器仓库获取脚本并准备证书。可从已登录的 Bash 终端执行以下两条命令。

```bash
cd /root/projects/public-opinion && git pull --ff-only
bash deploy/nginx.sh prepare
```

先确认显示的域名和实时连接上限。阅读终端链接中的订户协议，同意后输入完整域名，按提示填写证书账户邮箱或回车跳过。准备过程临时让 Caddy 转发 [HTTP-01 验证](https://letsencrypt.org/docs/challenge-types/#http-01) 请求，签发完成或失败后恢复原配置。Caddy 继续提供 HTTPS，脚本不会读取其私钥。脚本在回环地址测试 Nginx 的证书链、首页、健康接口、跳转和验证文件。若准备失败，请先解决提示的问题，勿手动停止 Caddy。

2. 仅在看到“准备完成”后，于连接可以短暂中断时切换。请保持 SSH 会话，直到看到最终结果。

```bash
bash deploy/nginx.sh enable && bash deploy/nginx.sh check
```

切换前再次预检。切换后核对本机和域名访问、在线证书指纹、原 API 和数据库容器，执行 [Certbot 续签演练](https://eff-certbot.readthedocs.io/en/stable/using.html#renewing-certificates)，并启用 `gonglun-nginx-renew.timer`。切换过程出错会尝试自动恢复 Caddy。看到“切换完成”后，请再从外部设备验证登录、发言和消息同步。

3. 需要撤销时，在任意目录执行下列命令。它会重新创建 Caddy 容器，复用原证书卷，停用托管续签定时器，保留 Nginx 的证书和配置副本。

```bash
bash /root/projects/public-opinion/deploy/nginx.sh rollback
```

切换成功后，`deploy/.env.prod.nginx` 会让常规 `deploy/update.sh` 继续部署 Nginx。证书、账户和验证目录放在仓库外的 `/etc/gonglun/nginx/`，请妥善保管，勿提交或分享。定时器每天两次检查到期时间，证书变化时测试配置并[平滑重载](https://nginx.org/en/docs/control.html#reconfiguration)。续签和站点状态可以单独复查。

```bash
bash deploy/nginx.sh check
bash deploy/nginx.sh test-renewal
systemctl list-timers gonglun-nginx-renew.timer
journalctl -u gonglun-nginx-renew.service -n 50 --no-pager
```

### 已有独立证书和续签服务的站点

现有站点可继续使用 Caddy 自动管理证书。已经有独立证书签发和续签服务、想降低长连接内存占用的站点，可在维护窗口选择 Nginx。两种代理不能同时占用同一台机器的 80 和 443 端口。下列操作只涉及代理及常规应用更新，保留 Caddy 数据卷。代理使用 [Docker 网络内置 DNS](https://docs.docker.com/engine/network/#dns-services) 和 [Nginx 动态解析](https://nginx.org/en/docs/http/ngx_http_upstream_module.html#resolve) 跟踪 API 容器地址。生产脚本替换 API 前会先检查证书与模板。

1. 先在测试环境确认配置。`npm run test:production -- --nginx` 用临时自签名证书和隔离数据库运行 HTTPS 冒烟测试，要求本机具备 OpenSSL。日常默认的 `npm run test:production` 使用 Caddy。
2. 在仓库以外准备一个专用目录，里面只有当前站点的 `fullchain.pem` 和 `privkey.pem`。使用目录内的实际文件，避免指向挂载范围外的符号链接。私钥仅允许必要的账户读取。`deploy/.env.prod` 中的 `DOMAIN` 填一个小写域名，不含协议、路径或端口。`GONGLUN_PUBLIC_ORIGIN` 应与它匹配。
3. 新建不提交到 Git 的 `deploy/.env.prod.nginx`，只填写一行 `GONGLUN_NGINX_TLS_DIR=/etc/gonglun/tls`，将路径替换为上一步的绝对目录。使用自定义 `--env-file` 时，在该文件名后追加 `.nginx`。生产部署脚本和更新脚本会读取该配置，演练模式不会启用它。
4. 确保原 API 健康，先验证镜像和证书。以下命令从公论仓库根目录执行，`edge` 为本次 Bash 会话的数组。

```bash
edge=(docker compose -f deploy/docker-compose.prod.yml -f deploy/docker-compose.nginx.yml
      --env-file deploy/.env.prod.nginx --env-file deploy/.env.prod)
"${edge[@]}" run --rm --no-deps -T nginx nginx -t
```

验证成功并确认当前提交可部署后，在维护窗口暂停原 Caddy，运行生产部署。切换会中断已有连接。若使用的是手动维护的镜像，按原流程指定 `--image`。

```bash
docker compose -f deploy/docker-compose.prod.yml --env-file deploy/.env.prod stop caddy
bash deploy/deploy.sh --production
"${edge[@]}" ps
```

5. 用公网域名复查证书链、登录、发言、推送和定时同步。每次续签后，用上面的 `edge` 配置执行 `exec -T nginx nginx -t`，通过后再执行 `exec -T nginx nginx -s reload`。容器仅读取证书，续签和重载需要由站点已有的证书管理程序安排。
6. 回退时先执行 `"${edge[@]}" stop nginx`，将 `deploy/.env.prod.nginx` 移到仓库外保管，再用原来的部署命令启动 Caddy。API 和 PostgreSQL 无需降级。

## 归档检查和压缩

请从可信的讨论仓库默认分支取得最新完整副本，确认 `gonglun/live/index.json`、各 Issue 数字目录及其子目录中的 `起始-结束.jsonl` 均存在。每次检查只处理一个仓库。先确认数据库连接指向目标库，保管好备份与访问凭证，不把令牌写进命令或提交到 Git。

```sh
# 具备源码依赖的维护环境，读取 DATABASE_URL 与 DATABASE_SCHEMA
npm run db:git-archive -- --check /trusted/checkout/gonglun/live
# 核对后可选。每个 Issue 保留最近 1000 个未压缩批次
npm run db:git-archive -- --compact /trusted/checkout/gonglun/live 1000
```

只安装生产镜像的服务器，可在公论仓库根目录运行下列命令。先确认 `deploy/.env.image` 为升级后的镜像，且当前环境没有覆盖 Compose 的目标数据库配置。将 `/trusted/checkout` 换成实际绝对路径。容器中的 `node` 用户需可读挂载目录。

```sh
docker compose -f deploy/docker-compose.prod.yml \
  --env-file deploy/.env.prod --env-file deploy/.env.image \
  run --rm --no-deps -v /trusted/checkout/gonglun/live:/archive:ro \
  --entrypoint node api apps/migrate/dist/git-archive-cli.js --check /archive
```

`--check` 在只读快照中逐段核对 Git 文件、数据库原文和摘要链。`verified` 是已核对的批次数，`pending` 是数据库尚未归档的批次数，`paused` 表示是否暂停发言和计时。`pending` 大于零时，先检查工作流和仓库权限。若文件损坏、游标缺失或摘要不同，请保留现场并查找匹配的备份。

`--compact` 只处理已核对、超出保留窗口的批次，每段最多 100 条、原文最多 4 MiB。压缩后回读核验，通过后才在同一事务中替换原文存储。原始签名、顺序、摘要、发言编号和账目仍在库内，历史分页可跨越压缩区。中断后可重新执行，已压缩的分段会跳过。`rawBytes` 与 `gzipBytes` 仅表示本次处理的原文和压缩载荷，不代表数据库文件立刻缩小。

## 从备份恢复

1. 停止有问题的写入并保留当前库、归档和日志。用 `bash deploy/manage.sh` 的恢复功能将备份恢复到新库。脚本会暂停新库中已登记仓库的发言和计时，不切换网站。旧库和未登记的仓库不受这个标记控制。不要让旧版 API 接入恢复库。
2. 在隔离环境将恢复库升级至版本 58 或更新版本，确认目标库名、业务 schema 和访问模式。对每个仓库用最新完整的 `gonglun/live` 运行 `--check`。如果数据库领先且原文可信，在保留暂停的情况下通过对应服务完成归档，再获取最新副本。若数据库落后或出现分叉，恢复包含完整账目的较新备份。仅凭 Git 文件不能恢复余额、时长和未归档发言。
3. 对照备份时间、仓库编号、服务登记时间、发言数量和余额，核对所有已知冲突。只有已登记仓库的全部讨论都与归档一致、`pending` 为零时，才能对该仓库执行 `npm run db:git-archive -- --resume /trusted/checkout/gonglun/live`。生产镜像用上面的 Docker 命令，将最后的 `--check /archive` 换成 `--resume /archive`。再执行 `--check` 确认 `paused` 为 `false`，按部署说明完成停写、最终备份与切换。
4. 如果仓库未生成归档、旧备份没有该仓库，或缺少此前的服务凭据，请先人工核验完整性。新版归档任务发现历史倒退或分叉会停止。服务验证过旧进度凭据且确认不一致时，会记录冲突并暂停该仓库写入。无法验证旧凭据时需要管理员干预。切勿删除进度文件、强推归档分支或直接清除暂停标记来跳过检查。
