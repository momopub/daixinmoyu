# 《带薪摸鱼：福报科技回本计划》AI 分批派单提示词手册

> **配套真相源**：`docs/GAME_DESIGN_V2.md`（V2.1 精炼版）+ `docs/开发规范.md`（V1.2 定稿）  
> **使用原则**：每次新开一个 AI 对话，**只复制对应 1 个 Batch 的提示词**发给 AI；验收通过并 `git commit` 后，再派下一批。

---

## 每批结束后的 30 秒收口核对清单

每完成 1 个 Batch，立刻执行以下 3 步：
1. **查越界**：核对改动文件列表——确认未越界、未修改 `.scene` / `.prefab` / `.meta`、`assets/scripts/domain/` 下无任何 `import 'cc'`。
2. **查验收**：确认 `npm run test:logic` 100% 通过（Batch 0 / 2 / 3 / 4 / 5 / 6 同步确认 `npm run build:web` 通过）。
3. **打存档点**：
   ```bash
   git add . && git commit -m "feat: complete Batch X"
   ```
   关键里程碑（Batch 1 / 3 / 5 / 6）顺手打标签：`git tag batch-X`。

---

## Batch 0：地基修复与全局契约搭架

```text
请先完整阅读 docs/GAME_DESIGN_V2.md 和 docs/开发规范.md。
本次【只执行 Batch 0】，严格遵守“全局工程红线”与 Batch 0 文件范围，不要提前实现后续 Batch 的任何业务或 UI。

本批核心要求：
1. 新增契约与基础模块：Types.ts、MathUtil.ts、Clock.ts、IncomeCalc.ts、LevelContract.ts、ViewContract.ts、AudioManager.ts，严格对齐开发规范第二章的 6 份契约（注意：已无 Movie/Banner/recentlyCheckedLevels，采用 3+1 关与 hotspotLevel；IncomeCalc 中翻车统一 0.4x，不与 <15s 撤离的 0.5x 叠乘）。
2. 修改 assets/scripts/platform/Platform.ts：解除对 StallLevel 的依赖；新增 bindLifecycle(onHide, onShow, onResize) 修复 onShow/window.focus 误调 pause() 的 Bug，同时暂时保留旧 bind(pause, layout) 兼容包装（内部同样修掉误调 pause）确保现有 AppRoot.ts 不报错；补齐 Storage、vibrateShort、showRewardedAd 桩并保留微信胶囊 insets 避让。
3. 严禁 domain/ 下导入任何 'cc'、window、wx 或外层模块；严禁修改 .scene/.prefab/.meta 文件。

完成后必须运行并贴出以下结果：
- npm run test:logic
- npm run build:web
- 本批改动文件清单
```

---

## Batch 1：核心数值配置 + 经济/存档/股市刮卡纯逻辑 + 1000 局模拟

```text
请先完整阅读 docs/GAME_DESIGN_V2.md 和 docs/开发规范.md，并检查 Batch 0 已落地的 domain 契约文件。
本次【只执行 Batch 1】，严格遵守“全局工程红线”与 Batch 1 文件范围（纯 domain/ 逻辑与 tests/logic/ 测试，不写任何 UI）。

本批核心要求：
1. 新增 assets/scripts/domain/GameConfig.ts：100% 映射 V2.1 全部数值（4 阶段倍率 1/5/35/750、14 项精简商店与咖啡、3 关基础秒薪、热点 1.5x 收益 / 0.85x 巡逻、3 件生活物件每件 -5% 翻车怀疑度、刮卡概率表、股票区间、各关参数配置段）。
2. 新增 assets/scripts/domain/StockMarket.ts：3 只股票 0 EV 区间、摸鱼传媒丝滑撤离偏移、有效回合与首次买人脉纸条发放（75% 命中率）、1.12x 期望好运刮卡（导出概率表供 UI 公示），全程注入 IRng，禁用裸 Math.random()。
3. 新增 assets/scripts/domain/GameProfile.ts：严格实现契约 D 字段与第三章 8 步结算管线（仅承接 PlayableLevelId；含锁趟阶段倍率、总资产含在途股票本金、刮卡与 N+1 均调 checkEndingTrigger()、终局优先于 N+1、触发 N+1 时跳过股市盈亏结算并原路退回本金防双杀、正向热点轮换、v1→v2 存档损坏兜底迁移）。
4. 新增单测 tests/logic/profile.test.ts、market.test.ts，以及模拟脚本 tests/logic/monte_carlo.ts（常规/保守/激进策略跑 1000 局）。

完成后必须运行并贴出以下结果：
- npm run test:logic（100% 通过）
- node .test-out/tests/logic/monte_carlo.js（确认常规策略平均通关落在 16~20 趟、阶段 4 局内摸鱼收益占比 ≥ 60%、0 死锁、0 NaN）
- 本批改动文件清单
```

---

## Batch 2：第 1 关（带薪如厕）V2.1 完全体升级 + AppRoot 最小适配

```text
请先完整阅读 docs/GAME_DESIGN_V2.md 和 docs/开发规范.md，并检查现有 StallLevel.ts、StallView.ts、AppRoot.ts 与 stall.test.ts。
本次【只执行 Batch 2】，严格遵守“全局工程红线”与 Batch 2 文件范围，不提前做工位 DeskView 或第 2~3 关。

本批核心要求：
1. 升级 assets/scripts/domain/StallLevel.ts：实现 ILevelSession，接入 LevelStartContext、FixedStepClock、IncomeCalc、时间倍率分段积分（0~15s 1.0x / 15~30s 1.6x / 30s+ 2.5x）、IRng 与 handleAction；输出标准 LevelResult（含 rawIncome 与 flawless）。
2. 修复原型 3 大痛点：活动脚踝增加 3 秒冷却；门缝只画鞋子视觉特征去掉身份文字剧透；3 类访客各 3 组话术、真随机访客、每次随机打乱正确答案位置。
3. 对齐 V2.1 精简道具（自带抽纸、防窥膜耳机套装、前台小妹自动放行保洁）。
4. 升级 assets/scripts/presentation/StallView.ts 实现 IScreenView，并对 AppRoot.ts 做最小适配确保现有第 1 关可编译运行；同步升级 tests/logic/stall.test.ts。

完成后必须运行并贴出以下结果：
- npm run test:logic（100% 通过）
- npm run build:web（编译通过）
- 本批改动文件清单
```

---

## Batch 3：垂直切片跑通 + 微信小游戏包体首次冒烟

```text
请先完整阅读 docs/GAME_DESIGN_V2.md 和 docs/开发规范.md，并检查 Batch 0~2 已落地代码。
本次【只执行 Batch 3】，严格遵守“全局工程红线”与 Batch 3 文件范围，不要提前实现第 2~3 关逻辑。

本批核心要求：
1. 新增 PauseOverlay.ts、DeskView.ts、EndingView.ts（含终极二选一与占位结局页），升级 UiSpec.ts 与 AppRoot.ts（绑定 TOUCH_START/MOVE/END/CANCEL、5 态全局状态机、存档自动持久化、PauseOverlay 恢复），并在 Platform.ts 切换至 bindLifecycle 后移除旧 bind。
2. DeskView.ts 完整实现：极简 3 条开场通知、顶部状态栏（严格避让微信右上角胶囊）、黄色便签 4 阶段切换、3 关入口与 🔥 黄金档 1.5x 高亮（第 2~3 关暂标“开发中”）、14 项精简商店弹窗、电脑角落股市迷你窗、一键刮卡弹窗（明示完整概率表）、新模块一次性 Spotlight 气泡；确保单趟工位操作尽量少点、清爽顺手。
3. 提供仅开发模式生效的隐藏调试面板（支持加钱/切阶段，方便本批验证阶段 1→4 与终局主干管线）。
4. View 层严禁直接修改 domain 状态或写死数值，所有操作通过构造函数注入回调上抛给 AppRoot；严禁修改 .scene/.prefab/.meta。

完成后必须运行并贴出以下结果：
- npm run test:logic（100% 通过）
- npm run build:web（编译通过）
- 说明验证“开场→工位→第 1 关→结算→商店/股市/刮卡→阶段跃迁→终局二选一→刷新保存档”主干路径的方法
- 本批改动文件清单
```

> **⚠️ 强制停顿点（Playtest Checkpoint）**：Batch 3 完成后不要立刻派 Batch 4！请先亲自完成以下 2 项验证：
> 1. 用 Cocos Creator 3.8.8 构建面板执行一次微信小游戏构建，确认主包体积 ≤ 2MB（红线 4MB）；
> 2. 在浏览器/真机上用调试开关完整玩满 2 局，重点检验“单趟工位操作是否 ≤ 10 秒、弹窗是否繁琐、跳钱与反馈是否解压”。如有手感或数值需要微调，集中改完 `GameConfig.ts` / `DeskView.ts` 并 commit 后再开 Batch 4。

---

## Batch 4：第 2 关——带薪打游戏（工位极限切屏）

```text
请先完整阅读 docs/GAME_DESIGN_V2.md 和 docs/开发规范.md，并参考 StallLevel.ts / StallView.ts 的实现范式。
本次【只执行 Batch 4】，严格遵守“全局工程红线”与 Batch 4 文件范围。

本批核心要求：
1. 先编写一页纸单关细案 docs/levels/L2_GAME_WORK.md，并在 GameConfig.ts 补齐第 2 关参数段（含连击峰值 +30%、老板靠近速度、假 Excel 状态防挂机计时/收益规则）。
2. 新增 assets/scripts/domain/GameWorkLevel.ts（实现 ILevelSession，纯 TS 零 cc 依赖，使用 IRng / FixedStepClock / IncomeCalc）与 assets/scripts/presentation/GameWorkView.ts（实现 IScreenView）。
3. 严格实现单手手感：按住/连点上方游戏区打怪攒连击，松手或点下方大键秒切假 Excel 报表；工位水杯/玻璃反光呈现老板影子靠近预警；接入静音鼠标垫（-30% 靠近速度）、自动切屏脚本（切回 Excel 连击衰减减半）、前台小妹（提前 1.5s 红灯）。
4. 在 AppRoot.ts 注册 game_work 关卡工厂，并在 tests/logic/levels.test.ts 补齐第 2 关单测（含连击、切屏、防挂机、装备/人脉生效、flawless 与有效趟次边界）。

完成后必须运行并贴出以下结果：
- npm run test:logic（100% 通过）
- npm run build:web（编译通过）
- 本批改动文件清单
```

---

## Batch 5：第 3 关——带薪买咖啡（下楼放风 + 错峰突发反应）+ 真实参数复验

```text
请先完整阅读 docs/GAME_DESIGN_V2.md 和 docs/开发规范.md，并参考已有两关实现。
本次【只执行 Batch 5】，严格遵守“全局工程红线”与 Batch 5 文件范围。

本批核心要求：
1. 先编写一页纸单关细案 docs/levels/L3_COFFEE.md，并在 GameConfig.ts 补齐第 3 关参数段（含推进防原地白嫖规则、遇老板躲避窗口、工作群催表 QTE 窗口与两类事件的互斥冷却间隔）。
2. 新增 assets/scripts/domain/CoffeeLevel.ts（实现 ILevelSession）与 assets/scripts/presentation/CoffeeView.ts（实现 IScreenView）：点击推进下楼买咖啡，严格错峰穿插“电梯/街角遇老板限时二选一躲避”与“工作群突发催表‘马上发’快速敷衍 QTE”（单手竖屏绝不同时并发冲突）。
3. 接入 AI 敷衍回复插件（催表缓冲 +2s）、冰美式包月卡（每趟自带 1 次免死金牌挡抓包）、前台小妹（提前 1.5s 预警）、保安大叔（遇老板高亮最优躲避项）。
4. 在 AppRoot.ts 注册 coffee 工厂，补齐 tests/logic/levels.test.ts 单测；并将第 1~3 关真实代码采样出的翻车率、失误率、丝滑撤离率回填进 tests/logic/monte_carlo.ts 重新跑 1000 局验证（若偏离 16~20 趟目标或阶段 4 摸鱼占比 < 60%，仅微调 GameConfig.ts 校准）。

完成后必须运行并贴出以下结果：
- npm run test:logic（100% 通过）
- node .test-out/tests/logic/monte_carlo.js（贴出真实参数 1000 局复验数据）
- npm run build:web（编译通过）
- 本批改动文件清单
```

---

## Batch 6：终极反转关 + 4 结局定格页 + 战报卡 + 质感与合规收口

```text
请先完整阅读 docs/GAME_DESIGN_V2.md 和 docs/开发规范.md，并检查现有全局状态机与 EndingView.ts。
本次【只执行 Batch 6（最终收口批）】，严格遵守“全局工程红线”与 Batch 6 文件范围。

本批核心要求：
1. 先编写 docs/levels/L4_BOSS_PATROL.md 并在 GameConfig.ts 补齐老板巡逻关参数；新增 BossPatrolLevel.ts（实现 ILevelSession，限时 45 秒、刷 10 次抓人机会覆盖 1 号隔间/打游戏工位/买咖啡电梯口且含老周；抓 >=4 进 evil_boss，<=3 进 gentle_breaker）与 BossPatrolView.ts，注册至 AppRoot.ts（不走 settleLevelResult 管线），补齐 levels.test.ts 单测。
2. 完善 EndingView.ts：实现 4 张结局定格画面（支持动态加载 resources/images/ending_*.jpg 压缩插画，且必须具备加载失败时的纯代码色块兜底）与文案（含买满 3 件生活物件暖心彩蛋）+ 《赎回人生账单》战报卡；严格区分终局 1~3（“再开一局”重置 run 并 meta.totalRuns++）与 n_plus_one 彩蛋页（“换家公司继续摸”返回当前局 DESK）。
3. 完善 DeskView.ts 中 3 件桌面疗愈物件（多肉、窗边小猫、相框体检卡）视觉表现；补齐全部音效触发与 wx.vibrateShort 短震动反馈；关闭 AppRoot.ts 中的开发调试面板开关。
4. 执行平台合规全库 grep 自检：确保玩家可见文案严禁出现“提现 / 领现金 / 分享解锁 / 刮刮乐”等违规或旧称词（统一为“摸鱼金 / 好运刮卡”）；确认好运刮卡概率公示、适龄提示与隐私协议入口到位。

完成后必须运行并贴出以下结果：
- npm run test:logic（100% 通过）
- npm run build:web（编译通过）
- 合规关键词 grep 排查结果
- 本批改动文件清单
```
