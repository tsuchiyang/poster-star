# Poster-Star

海报、原创绘画、照片重绘和图内文字设计工具。这个仓库提供基于 **2.0.2** 的公开运行代码。可单独使用 Node.js CLI，也可以作为兼容 `SKILL.md` 的代理技能加载。

准备器把可见文案、素材保护要求、构图方向和待核查项写成一份图像任务。实际绘画或重绘在你选择的宿主图像工具中完成。可编辑海报另有本地渲染入口，可直接生成 HTML 和 PNG。公开版使用内置示例、自定义风格和使用者明确给出的图片，启动时无需账户、图像 API 或 Wiki 服务。

## 安装与第一次运行

需要 **Node.js 22 或更新版本** 和 npm。以下命令在仓库根目录执行。技能宿主可将仓库安装为名为 `poster-star` 的技能目录，仍在该目录执行一次 `npm ci`。之后在宿主中调用 `$poster-star`。

```sh
npm ci
npm test
node scripts/poster-star.mjs prepare examples/poster.json .work/poster
node scripts/poster-star.mjs handoff .work/poster/image-job.json
```

打开 `.work/poster/prompt.txt` 查看可用于生图的完整提示词。`image-job.json` 给出有序附件及 SHA-256，`execution-contract.json` 保存选中的方向和检查项，`review-required.json` 供出图后填写。写入新目录可以保留先前版本。

要在本机直接制作可编辑海报，请安装 Chrome、Edge 或 Chromium，或用 `--browser` 指定浏览器可执行文件。示例的文字、形状和颜色都在 JSON 内。

```sh
node scripts/poster-star.mjs editable examples/editable-brief.json examples/editable-plan.json .work/editable
```

打开 `.work/editable/poster.html` 查看文字和形状，`preview.png` 是浏览器真实渲染的 600 × 800 图。修改 `examples/editable-plan.json` 的副本可调整字距、层次和色面，再用新输出目录重画。`layout-review.json` 记录实际字体、文字和溢出检查。字形含义与视觉效果由看图者确认。

## 任务与输入

| 任务 | 输入 | 产物 |
| --- | --- | --- |
| 海报 | 画幅、受众、逐项批准文案、可选参考图 | 提示词、字图关系和逐项校字表 |
| 原创绘画 | 题材、形式约束和风格方向 | 以形体、材料和空间组织的图像任务 |
| 照片重绘 | 实际看过的源图、允许改变的范围、保留项 | 携带源图摘要和可见锚点的编辑任务 |
| 确定性排版 | 明确的文字、图层几何和字体策略 | 可编辑 HTML、PNG、实际浏览器测量 |
| 图片评审 | 实际输出及转录，或成对比较计划 | 字形/文案检查、离线比较页面、可导入的结果 |

```sh
node scripts/poster-star.mjs prepare examples/original-art.json .work/art
node scripts/poster-star.mjs prepare examples/poster.json .work/direction --route D
node scripts/poster-star.mjs style list
node scripts/poster-star.mjs style packet painting parallel-ink
node scripts/poster-star.mjs --help
```

A 交给图像工具自由构图。B 以布局图约束位置，C 只传达布局图的主次关系。D 增加可追溯的方向、参考观察和待验证内容。B/C 使用 `--layout-ref layout.json`，文件中提供 `{"path":"grid.png","sha256":"…"}`，路径相对于该 JSON。

照片重绘使用 `task: "photo_redraw"`，无新增文字时用 `copy: []`。先查看本次实际图像，再运行 `node scripts/poster-star.mjs inspect-image subject.png`。将得到的 SHA-256 填入 `assets`，例如：

```json
[{
  "id": "subject",
  "role": "edit_target",
  "path": "subject.png",
  "observed": true,
  "sha256": "<64 位 SHA-256>",
  "required_anchors": ["碗口的椭圆轮廓", "靠左的把手"]
}]
```

源图位于简报目录或其子目录中。角色也可以是 `subject`、`reference` 或 `supporting_insert`。PNG 的读取使用 Node.js。其余可解码图像使用 Windows 图像组件，macOS/Linux 上需要本机 Python 与 Pillow。原生像素保护适用于不缩放、整数位移的全不透明区域。可用 `image.protected_source_composite` 和最终渲染的像素比对验证。

## 使用自己的风格和参考图

[样例风格文件](examples/styles.json) 展示两种独立编写的视觉方向和一个纯简报模式。可直接在简报的 `style_goals` 里用自然语言写出任何风格方向。需要可检索的固定方向时，将自写条目放入另一个同格式 JSON，用 `--styles my-styles.json` 加载。每条可提供模式专属 `modes`、失败边界 `avoid`、检查项 `checks` 和可选 `variants`。变体可定义输入要求、单独生成的组件及后置排字步骤。指南和示例均可直接阅读。[输入格式](references/architecture/brief.schema.json)

`prepare` 只处理简报中列出的图。需要从自有参考图中挑选时，显式传 `--references my-references.json`。下例中的路径相对于该清单。每张候选图须有当前 SHA-256、实看观察和允许送入模型的标志。

```json
{
  "schema_version": 1,
  "references": [{
    "id": "my-paper-study",
    "path": "my-images/paper.png",
    "sha256": "<64 位 SHA-256>",
    "roles": ["composition", "treatment"],
    "tags": ["fold"],
    "observation": "上层纸片的一条边与折痕共线。",
    "observed": true,
    "allow_model_input": true
  }]
}
```

`art_direction.reference_needs` 可以指定如 `[{"role":"composition","tags":["fold"]}]` 的筛选条件。可用角色为 `composition`、`typography`、`style`、`treatment` 和 `detail`。先保留用户指定的附件，再为各用途选择匹配图片。附件总数最多五张。可选的 `--history DIR` 在条件相同的候选图之间优先使用近期较少出现的图片，统计最近 14 天内至多 24 次已记录的调用。

宿主完成真实生成后，可运行 `record-use IMAGE_JOB.json RECEIPT.json HISTORY_DIR`。调用凭据填写 `job_id`、`actual_image_generated: true`、ISO 时间 `completed_at`、相对路径 `output`、输出摘要 `sha256`，以及 `calls` 数组。对应的调用项应记录实际 `tool`、`mode`（`edit` 或 `generate`）、`status: "succeeded"`、`handoff_checked_at`、`prompt_sha256` 和 `ordered_inputs`。`ordered_inputs` 使用交接返回的 `references` 原顺序。使用记录留在指定目录，重复提交同一凭据可安全重试。

## 精确几何与评审

```sh
node scripts/poster-star.mjs methods list
node scripts/poster-star.mjs plan compile examples/creative-plan.json examples/creative-request.json .work/plan
node scripts/poster-star.mjs actions list
node scripts/poster-star.mjs render examples/design.json examples/design-request.json .work/render
node scripts/poster-star.mjs actions verify .work/render
node scripts/poster-star.mjs design select 中英混排
node scripts/poster-star.mjs typography categories
```

同一份创作计划若含 `optional_recipes`，可传 `--recipes FILE`，其 `recipes` 数组按 `id` 给出自写的 `guidance` 和 `limits`。

创作计划保留 32 个决策处理器，构图语法实现 14 个几何与图像动作。排印审查支持 30 类字形、字库元数据检查和 Unicode 逐字比对。公开的演示风格和自有图集接口用于承接用户自己的审美资料。实际工作目录、凭据、参考图、字体和作品均由使用者管理。

`review create PLAN.json NEW_FOLDER` 接受 `study_id`、`briefs` 和 `pairs`。每对包含 `brief_id`、`left` 和 `right`，两边各自指定图片 `path` 和可选 `sha256`。打开生成目录的 `index.html` 可离线浏览、选择、暂存和导出。用 `import-image` 导入已有成图，用 `copy check` 对照实际看图后填写的转录。具体命令和审查数据结构可在[测试](test/public-workflows.test.mjs)和[字形审查格式](references/typography/input.schema.json)中查看。

项目代码按 MIT 分发。上游著作权、字体术语参考和依赖许可在[权利说明](THIRD-PARTY.md)与 [LICENSE](LICENSE) 中列出。
