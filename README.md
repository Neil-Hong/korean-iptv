# Korean IPTV — 韩国国内直播源订阅

一个无外部依赖的 Node.js 24 项目。基于用户的 63 个候选直播源筛选，只保留综合、新闻、地方与公共频道，并在 GitHub Actions 中自动更新 MBN 的公开上游签名地址。

## 已保留什么？

- 30 个固定入口，保留原有来源及备用线路；包含 KBS 1/2 社区动态入口、MBC 新闻和地方台、SBS 地方台与新闻、JTBC FAST/新闻、YTN、TV Chosun、联합뉴스等。
- MBN 原有 1000k 临时 URL 不写入静态配置。自动从原项目取得 1000k/600k 两档候选，验证后最多加 2 条。
- 排除 32 条：国际台（包括 MBC America 和 Arirang 的两条源）、教育/文化教学、购物台、宗教台以及农牧、福利等专题台。见 FILTERING.md。
- 保留地方台与公共台 ABN、KCTV、KTV、TBS，以及 MBC、SBS 地方台；若不需要，可以从 channels.json 删除相应固定入口。

警告：并非每个社区来源都已确认转播授权。KBS/JTBC 的本土节目可能受地域及授权限制。JTBC FAST 和 SBS 新闻不等于全国综合台。请只在获得相应使用及再分发权限时使用或发布网络订阅。项目不伪造签名、不抓取视频分片、不绕过 DRM、不转播视频。GitHub Raw 在中国大陆的可达性、实际播放速度仍需在电视端测试。

## 本地运行（Windows / macOS / Linux）

需要 Node.js 24 或以上；无第三方 npm 包，不需要 npm install。

```sh
npm test
npm run update
```

- `korean_iptv.m3u`：可发布的静态订阅，默认 30 条；仅明确允许动态源发布时才包含有效 MBN。
- `korean_iptv.local.m3u`：始终包含已经验证的有效 MBN（如有），只写本地，已加入 .gitignore，不能 commit。
- `status.json`：自动更新状态，含 MBN 过期时间、是否已验证等，不含签名 URL。
- `npm run check`：对全部固定入口执行 HTTP/HLS 主清单/子清单检测，仅报告结果，不自动删除固定频道。云端失败不等于中国移动网络失败。
- `npm run seed`：重建固定列表，不联网；用于首次初始化（会清除已生成的动态条目，请勿将它作为日常更新命令）。

## MBN 自动更新原理

1. 从配置中的公开上游 M3U 获取地址：
   `https://raw.githubusercontent.com/GoonhoLee/koreaiptv-auto-updater/main/korean_tv.m3u`
2. 只接受 hls-live.mbn.co.kr 的 HTTPS /mbn-on-air/1000k 或 600k/playlist.m3u8 地址，且须包含 Policy、Signature、Key-Pair-Id。
3. 解码 CloudFront 的自定义 Base64 Policy，将 AWS:EpochTime 转换为实际 UTC 过期时间。不是修改签名，也不是自己签名；验签由服务端完成。
4. 每档优先取上游仍有至少 90 分钟有效期的最新候选，检查主/子 HLS 清单，不下载视频分片或密钥。
5. 上游临时异常时，尝试上一版仍满足 90 分钟条件且重新检测通过的 URL；否则从新文件中移除 MBN，固定频道保持不变。
6. 上游恢复后自动重新加入 MBN。若上游项目未及时更新，本项目无法生成新有效签名。
7. 工作流每小时的第 17、47 分钟尝试执行（UTC，北京时间分钟数相同）；也可手动 Run workflow。只有文件或状态变化才提交。GitHub 调度不是严格实时，排队可能延迟。

## 上传到 GitHub

此项目已部署到 Neil-Hong/korean-iptv 公开仓库。以下上传步骤仅用于其他用户自行部署的参考。私有仓库无法通过未认证的 raw URL 直接订阅；不要把 GitHub PAT 写进播放器地址。

解压到项目目录，打开终端：

```sh
git init -b main
git add .
git commit -m "Initial Korean IPTV project"
git remote add origin https://github.com/YOUR_USERNAME/korean-iptv.git
git push -u origin main
```

GitHub 仓库 Settings → Actions → General 检查允许工作流运行及写入仓库，工作流已声明 contents: write。分支保护若禁止 bot 推送，需要按你的仓库策略配置，而不是关闭所有保护。工作流在默认分支执行；手动运行时选择默认分支。

### 动态 MBN 是否发布到仓库

本仓库所有者已确认允许公开再分发，因此部署版默认开启动态地址发布。若需要关闭，请将仓库变量 PUBLISH_DYNAMIC 设置为 false；其他部署请仅在确认授权后开启：

1. Settings → Secrets and variables → Actions → Variables → New repository variable
2. Name: PUBLISH_DYNAMIC
3. Value: true
4. Actions → Update Korean IPTV → Run workflow
5. 检查 status.json 的 mbn 状态，以及 korean_iptv.m3u 是否包含 MBN。

若授权未确认，不要开启。可用本地 `npm run update` 生成未提交的本地列表，在家庭设备上按获准的方式使用；私有签名、账户 token、密码等不得上传到公共仓库。禁用 PUBLISH_DYNAMIC 后下一次生成的公开订阅将不再包含 MBN，但历史提交不会因此清除。

## 电视端订阅

仅在仓库内容允许公开发布的情况下，公开仓库的固定订阅 URL 示例：

```text
https://raw.githubusercontent.com/Neil-Hong/korean-iptv/main/korean_iptv.m3u
```

如果默认分支不是 main，请改用实际分支名。首次将地址粘贴到支持在线 M3U 的电视 IPTV 播放器，打开“启动时更新”和可用的最短合理刷新间隔（建议 30–60 分钟，如版本提供）。若只用 VLC，重新打开网络 M3U 地址读取新文件；旧播放队列不会必然自动刷新。当前观看的已过期直播可能还需要切台再打开。

GitHub Raw 地址无法加载时，先确认网络和 DNS；私有仓库需使用经过授权的访问方式。不要把 PAT 放入链接。GitHub Actions 负责更新清单，不会为电视中继视频，因此无法消除中国移动跨境播放卡顿。

## 项目文件

```
.github/workflows/update.yml    # 30 分钟自动更新、测试、按变化提交
channels.json                   # 30 个固定入口与动态配置
scripts/lib.mjs                  # M3U 解析、过期判断、HLS 清单验证、合并
scripts/update.mjs               # 上游获取、回退、生成
scripts/check.mjs                # 固定源手动检测
test/update.test.mjs             # 10 个离线测试
korean_iptv.m3u                  # 初始订阅文件（无签名地址）
status.json                      # 不含敏感信息的状态
FILTERING.md                     # 筛选记录
```

GitHub 参考文档：
- https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-syntax
- https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows
- https://docs.github.com/en/actions/concepts/security/github_token

GitHub 公共仓库在长时间（60 天）无活动时可能自动停用定时 workflow；需在 Actions 重新启用。电视端播放和上游长期更新频率尚未验证。
