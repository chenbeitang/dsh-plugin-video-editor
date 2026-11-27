# 快剪辑 · DSH 插件

DeepSeek Harness 的 MP4 剪辑插件：左侧栏全局面板里的「快剪辑」，点击后在主面板打开工作台，导入单个 MP4，按入点/出点拆分片段，单独导出、全部导出，或把多个片段按列表顺序**无损合并**成一个 MP4。

## 目录位置

```
mp4-workbench/            <- 插件包目录（可直接作为本地 bundle 安装）
├─ package.json           <- bundle 清单（dsh.bundle / dsh.client / files）
├─ cordis.patch.yml       <- 插入插件行
├─ index.js               <- Host 半边（空 apply，仅保持 bundle 可激活）
├─ client.js              <- 浏览器半边（由 build.mjs 生成，提交进仓库）
├─ src/
│  ├─ core.js             <- ISO BMFF 解析 + 无损 remux / 多段合并（纯 JS，可单测）
│  ├─ ui.js               <- 主面板 React 界面（createElement，无 JSX）
│  └─ entry.js            <- 中英文字典、样式、slot 注册
├─ locale/{zh,en}.json    <- 插件管理页的标题/描述
├─ docs/                  <- 详情页图片与说明
├─ icon.svg
├─ build.mjs              <- src -> client.js
└─ test/                  <- 测试（不随包发布）
```

## 安装到 DSH

1. 打开 **Plugins** 页 → **添加插件** → 选择本目录（`mp4-workbench/`）。
2. 启用后刷新页面，左侧栏「Markdown笔记」旁会出现剪刀图标。

也可以在会话里让 DSH 执行 `plugin_manager install_bundle` 指向本目录的绝对路径。

## 构建

改了 `src/*.js` 之后：

```bash
node build.mjs      # 生成 client.js
node --check client.js
```

`client.js` 是唯一被浏览器加载的产物，源码拆分只是为了能独立测试核心。

## 测试

```bash
node test/core.test.mjs      # 核心解析/剪切/合并（合成双轨样片，逐字节校验）
node test/client.test.mjs    # client bundle 契约、字典、slot 注册
node test/render.test.mjs    # 组件挂载 + 导入 + 添加片段 + 面板重挂载
```

可选（需要额外安装工具和样片，默认被 .gitignore）：

```bash
npm install --prefix test/tools --no-save mp4box react react-dom react-test-renderer ffmpeg-static
node test/crosscheck.mjs     # mp4box.js 独立解析交叉校验
node test/ffmpeg.test.mjs    # 真实 ffmpeg 解码合并结果（时长/帧数）
node test/real.mjs           # 真实 MP4 样片冒烟测试（需 test/fixtures/*.mp4）
```

`test/fixtures/` 里的样片是测试时临时下载的第三方素材（MDN CC0 与 filesamples），未提交到仓库；需要时自行放入该目录。

## 能力与限制

- 单文件、单轨时间线（源文件里的音视频轨道会一起保留）。
- 无损：直接复制原始音视频样本，不重新编码。
- 单段导出：起点用单条编辑列表（`elst`）精确对齐到所选入点。
- 合并导出：多段拼进同一条媒体时间线，每段一条编辑列表记录，切点精确、顺序按片段列表。
- 分片（fragmented）MP4 不支持；单文件上限约 1.8 GB。
- 合并文件依赖编辑列表表达切点；只支持单条编辑列表的播放器可能解释不准确。

## 命名

插件显示名「快剪辑」来自 `locale/zh.json` 的 `meta.title`；包标识 `@local/mp4-workbench` 用于安装/升级，若发布到 npm 请改成自己的 scope 并同步 `package.json`、`src/entry.js` 的 `id` 与构建输出。
