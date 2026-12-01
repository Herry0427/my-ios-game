my-ios-game — PWA 街机壳 + Supabase 云端。

数据库（自动建表 / 改表，与代码联动）:
  重要：同一页 API 里有两类密钥，勿混用 ——
    · Management Token（常 sbp_...）：仅用于 python supabase_migrate.py 建表
    · anon public（常 eyJ...）：必须给 index.html / PWA 与集成测试（tests/test_supabase_profiles.py）
    只配第一种不配第二种 → 迁移成功但网页永远不会写入 profiles。
  1) 密钥仅放本机：复制 supabase_local.env.example 为 supabase_local.env，或见 README_SECRETS.txt 使用 .secrets/supabase.env（均 gitignore）
  2) 执行: python supabase_migrate.py
  后续表结构变更：在 migrations/ 下新增 002_xxx.sql，再运行上述命令
  AI 侧约定见仓库 .cursor/rules/ios-game-supabase-db.mdc（处理 ios_game 时会自动跟迁移同步）

自测：配置 SUPABASE_ANON_KEY 后执行 python tests/test_supabase_profiles.py（写库后自动删测试行）

贪吃蛇已移除：大厅仅保留记账簿、备忘清单、好孕食谱、RPA 和听书。旧数据库使用 python supabase_migrate.py migrations\021_remove_snake.sql 清理游戏分数、皮肤及经济字段，保留昵称登录档案和其他模块数据。历史迁移保留用于追溯；已有数据库不要重放全部历史迁移。

好孕食谱：pregnancy_user_config、pregnancy_recipes（007）；种子「山药滋补红烧牛腩」；首页「好孕食谱」。006 为序号占位；勿再往 profiles 写孕期字段。

云端首次建表 / 增量迁移：填好 supabase_local.env 后双击 after_env_fill_run.bat，或见 MIGRATE_ONE_STEP.txt。

记账簿跨设备：使用同一昵称登录后，账单先保存在当前浏览器，并同步到 Supabase 的 receipt_days 表；新设备进入记账簿时拉取。页面底部显示“已同步到云端”才表示本次同步成功。断网时保留本机数据，联网后重新进入记账簿重试；同步成功前不要清除浏览器数据。
旧版 receipt_day_* 数据不会自动删除或绑定任何昵称。在原设备确认当前昵称就是旧账单的主人后，点击“导入此浏览器的旧账单”并确认；原始本地数据仍保留。只会允许认领一次，避免切换昵称后串账。
部署前需确保 migrations/016_receipt_days.sql 已应用到目标 Supabase 数据库。昵称只是标识而非安全认证；当前表禁用了 RLS，任何知道公开密钥的人理论上都能读写账单，不应存储敏感财务信息。需要真正私密的跨设备账单时，必须改用 Supabase Auth 并启用按用户隔离的 RLS。
RPA 看板地址跨设备：先运行 migrations/017_rpa_dashboard_settings.sql，再在原设备同一昵称下打开 RPA 模块，等提示“本机地址已同步到云端”；新设备用同一昵称进入模块后自动拉取。填写新的 HTTPS 地址并点击“连接”也会上传；提示“地址已保存到云端”才表示成功。此表 RLS 同样关闭，网址如含 token 可被他人读取，请勿存储敏感令牌；穿透地址变动时需重新保存。

听书跨设备：先应用 migrations/018_listenbook_items.sql。同一昵称进入听书后自动读取文本；新增和删除自动上传，页面显示“文本已同步到云端”才算成功。模块打开时每 15 秒及重新回到前台时刷新，也可点“同步文本”。断网保留按昵称隔离的本机副本和待同步操作，恢复联网后重试。仅同步文本列表，不上传音频；朗读调用设备的 speechSynthesis，音色和语速保留为本机设置。
旧版听书文本不会自动绑定昵称；在原设备确认当前账号后点“导入本机旧文本”，保留旧数据，仅允许同一账号认领。删除使用云端标记，避免旧设备复活已删除文本。昵称不构成身份认证，表沿用现有 anon 权限且 RLS 关闭，请勿存储敏感文本。
听书验证：node tests/test_listenbook_module.js；py -3 tests/test_listenbook_cloud_e2e.py（模拟网络故障、换账号及本机语音调用）；py -3 tests/test_listenbook_supabase.py（真实库双设备新增/读取/删除，自动清理测试行）。

教材导入：先应用 migrations/019_listenbook_titles.sql。scripts/import_listenbook_catalog.py --owner Herry 默认只预览，加 --apply 导入资源/catalog 四个年级；稳定 ID 避免重复，存在的记录不覆盖。每个文件一条，title 使用子文件名去掉 .md，category 使用年级目录，text 保存清理后的朗读版：去掉 Markdown、角色标签、神态动作提示，保留明确的板书标题、公式、定义和数学解释。三年级 38、四年级 52、五年级 55、六年级 47，共 192 篇。回读核验报告位于 output/catalog_import_report.json（本机产物，不入库）。py -3 tests/test_listenbook_catalog.py 只读核验真实云端在手机尺寸页面显示的全部文件名和年级。

朗读清理：py -3 scripts/import_listenbook_catalog.py --owner Herry --apply --clean-existing。先确认数据库原文仍与源文件一致或已是本次清理结果，备份到 output/catalog_before_reading_cleanup.json，仅比较并更新这 192 篇正文；不改原始 Markdown、文件名、分类和删除状态。分批写入避免请求过大，完成后全部回读校验。py -3 tests/test_catalog_reading_cleanup.py 验证板书公式、多引号定义、普通数学括号和 192 篇全文规则。

教材归属修复：migrations/020_listenbook_catalog_owner.sql 将 Herry 历史 UUID 下误导入的 catalog_ 教材移到规范昵称 Herry，与 getReceiptOwnerKey() 一致；原 UUID 仅在目标存在完整相同副本后清除。导入工具只使用 profiles.nickname，不使用 profiles.id。教材回归测试必须走真实昵称登录、点击听书及刷新恢复登录，不允许覆盖 getReceiptOwnerKey 绕过验证。

部署与旧版清理：GitHub Pages 使用 main 分支根目录，公网地址 https://herry0427.github.io/my-ios-game/ 。旧版 Student Evolution Farm 已从当前版本移除；根目录 sw.js 是旧 Service Worker 的退出清理脚本，必须保留，不能再删除。旧设备检测到更新后会清理 student-evolution-farm-* 缓存、注销旧 worker 并重新加载当前页面，不清除 localStorage 或其他应用缓存。
回归测试：node tests/test_legacy_farm_cleanup.js；py -3 tests/test_legacy_farm_cleanup_e2e.py（真实浏览器复现旧农场缓存后恢复私人空间，不写数据库）。

一键拉取并推送：双击 run_push.bat
仅同步逻辑：sync-to-github.ps1 / push_once.ps1
