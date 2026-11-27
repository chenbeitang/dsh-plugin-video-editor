/*!
 * mp4-workbench client entry: locale dictionaries, stylesheet, and slot registrations.
 * Inlined with src/core.js and src/ui.js by build.mjs.
 */

const NS = "mp4.workbench";

const dicts = {
  zh: {
    open: "快剪辑",
    "open.short": "快剪辑",
    title: "快剪辑",
    subtitle: "导入一个 MP4，标记分段并导出",
    close: "关闭",
    replace: "更换文件",
    "empty.title": "把 MP4 拖到这里",
    "empty.hint": "单轨时间线：一次处理一个 MP4 文件，视频与音轨一起保留；剪切无损，不重新编码。",
    "empty.pick": "选择 MP4 文件",
    loading: "正在解析文件…",
    dismiss: "关闭提示",
    play: "播放",
    pause: "暂停",
    setIn: "入点",
    setOut: "出点",
    setInHint: "把当前播放位置设为片段起点（快捷键 I）",
    setOutHint: "把当前播放位置设为片段终点（快捷键 O）",
    "timeline.in": "入点",
    "timeline.out": "出点",
    "timeline.ticks": "竖线是关键帧位置；无损剪切会从入点之前最近的关键帧开始取数据",
    "preview.unavailable": "浏览器无法预览这个编码，但导出仍然是无损的",
    "segments.title": "片段",
    "segments.empty": "还没有片段",
    "segments.hint": "在时间线上拖动入点/出点，或按 I/O 标记，再点“添加片段”。",
    "segment.add": "添加片段",
    "segment.addHint": "把当前选区加入片段列表",
    "segment.name": "片段 {index}",
    "segment.length": "时长 {duration}",
    "segment.fileName": "片段{index}",
    "segment.preview": "在预览中定位到片段起点",
    "segment.export": "导出这个片段",
    "segment.remove": "移除片段",
    "segment.tooShort": "片段太短：至少 0.05 秒",
    "export.all": "导出全部（{count}）",
    "export.merge": "合并导出（{count}）",
    "export.mergeHint": "按片段列表顺序合并成一个 MP4",
    "export.merging": "正在合并片段…",
    "export.mergedName": "合并",
    "export.mergedDone": "已合并导出 {name}（共 {count} 段）",
    "export.building": "正在生成片段…",
    "export.writing": "正在写入文件…",
    "export.progress": "正在导出 {done}/{total}…",
    "export.doneOne": "已导出 {name}",
    "export.doneAll": "已导出 {count} 个片段",
    "export.partial": "只保存了 {saved}/{count} 个片段，浏览器拦截了其余下载",
    "export.fileType": "MP4 视频",
    "note.lossless": "无损剪切：直接复制原始音视频样本，不重新编码；起点会回退到最近关键帧，播放从所选入点开始。",
    "note.merge": "合并导出：按列表顺序拼成一个 MP4，片段顺序与切点都保留，不重新编码。",
    "meta.tracks": "视频 {video} · 音频 {audio}",
    "meta.otherTracks": "其他轨道 {count}",
    "error.notMp4": "这不是 MP4 文件",
    "error.fragmented": "暂不支持分片（fragmented）MP4，请先转换为普通 MP4",
    "error.noMoov": "MP4 缺少 moov 信息，文件可能不完整",
    "error.noTrack": "没有找到可用的音视频轨道",
    "error.corrupt": "MP4 结构损坏，无法读取",
    "error.emptyDuration": "视频时长为 0",
    "error.emptyRange": "选区为空",
    "error.noMedia": "还没有导入文件",
    "error.tooLarge": "文件太大（超过 1.8 GB），请先分割后再导入",
    "error.buildFailed": "生成片段失败",
    "error.downloadFailed": "下载被浏览器拦截，未能保存文件",
    "error.readFailed": "读取文件失败",
    "error.detail": "{message}（{detail}）",
    "error.generic": "操作失败",
  },
  en: {
    open: "Quick cut",
    "open.short": "Quick cut",
    title: "Quick cut",
    subtitle: "Import one MP4, mark segments, and export",
    close: "Close",
    replace: "Replace file",
    "empty.title": "Drop an MP4 here",
    "empty.hint": "Single-track timeline: one MP4 at a time; its video and audio tracks are kept together. Cuts are lossless and never re-encoded.",
    "empty.pick": "Choose MP4 file",
    loading: "Reading the file…",
    dismiss: "Dismiss",
    play: "Play",
    pause: "Pause",
    setIn: "In",
    setOut: "Out",
    setInHint: "Set the segment start to the playhead (shortcut I)",
    setOutHint: "Set the segment end to the playhead (shortcut O)",
    "timeline.in": "In",
    "timeline.out": "Out",
    "timeline.ticks": "Vertical lines are keyframes; a lossless cut starts from the closest keyframe before the in point",
    "preview.unavailable": "This browser cannot preview this codec, but export stays lossless",
    "segments.title": "Segments",
    "segments.empty": "No segments yet",
    "segments.hint": "Drag the in/out handles or press I/O, then choose Add segment.",
    "segment.add": "Add segment",
    "segment.addHint": "Add the current range to the segment list",
    "segment.name": "Segment {index}",
    "segment.length": "Length {duration}",
    "segment.fileName": "segment-{index}",
    "segment.preview": "Seek the preview to this segment",
    "segment.export": "Export this segment",
    "segment.remove": "Remove segment",
    "segment.tooShort": "Segment too short: at least 0.05 s",
    "export.all": "Export all ({count})",
    "export.merge": "Merge ({count})",
    "export.mergeHint": "Merge the segments into one MP4, in list order",
    "export.merging": "Merging the segments…",
    "export.mergedName": "merged",
    "export.mergedDone": "Merged into {name} ({count} segments)",
    "export.building": "Building the segment…",
    "export.writing": "Writing the file…",
    "export.progress": "Exporting {done}/{total}…",
    "export.doneOne": "Exported {name}",
    "export.doneAll": "Exported {count} segments",
    "export.partial": "Saved only {saved}/{count} segments; the browser blocked the other downloads",
    "export.fileType": "MP4 video",
    "note.lossless": "Lossless cut: original samples are copied, never re-encoded. The start falls back to the nearest keyframe and playback begins at the chosen in point.",
    "note.merge": "Merged export: one MP4 in list order; segment order and exact cuts are kept without re-encoding.",
    "meta.tracks": "Video {video} · Audio {audio}",
    "meta.otherTracks": "Other tracks {count}",
    "error.notMp4": "That file is not an MP4",
    "error.fragmented": "Fragmented MP4 is not supported yet; convert it to a regular MP4 first",
    "error.noMoov": "The MP4 has no moov box; the file may be incomplete",
    "error.noTrack": "No usable audio or video track was found",
    "error.corrupt": "The MP4 structure is damaged and cannot be read",
    "error.emptyDuration": "The video duration is zero",
    "error.emptyRange": "The selected range is empty",
    "error.noMedia": "No file has been imported",
    "error.tooLarge": "The file is too large (over 1.8 GB); split it before importing",
    "error.buildFailed": "Building the segment failed",
    "error.downloadFailed": "The browser blocked the download, so the file was not saved",
    "error.readFailed": "Reading the file failed",
    "error.detail": "{message} ({detail})",
    "error.generic": "The operation failed",
  },
};

const CSS = `
.mp4w-panel{display:flex;flex-direction:column;width:100%;height:100%;min-height:0;overflow:hidden;color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-base);font-family:inherit;font-size:13px;line-height:1.45}
.mp4w-panel-icon{display:block}
.mp4w-head{display:flex;align-items:center;gap:12px;padding:14px 18px;border-bottom:1px solid var(--dsw-alias-border-l1)}
.mp4w-head__titles{flex:1;min-width:0}
.mp4w-head__title{font-size:14px;font-weight:600}
.mp4w-head__sub{margin-top:2px;font-size:12px;color:var(--dsw-alias-label-secondary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.mp4w-head__actions{display:flex;align-items:center;gap:8px;flex:none}
.mp4w-btn{display:inline-flex;align-items:center;justify-content:center;gap:6px;height:30px;padding:0 12px;border-radius:8px;border:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary);font-family:inherit;font-size:12px;cursor:pointer;white-space:nowrap;transition:background .12s ease,border-color .12s ease,opacity .12s ease}
.mp4w-btn:hover:not(:disabled){background:var(--dsw-alias-bg-layer-1);border-color:var(--dsw-alias-border-l2)}
.mp4w-btn:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px}
.mp4w-btn:disabled{opacity:.45;cursor:default}
.mp4w-btn--primary{background:var(--dsw-alias-brand-primary);border-color:transparent;color:var(--dsw-alias-bg-base);font-weight:600}
.mp4w-btn--primary:hover:not(:disabled){background:var(--dsw-alias-brand-primary);opacity:.88;border-color:transparent}
.mp4w-btn--ghost{background:transparent;border-color:transparent;color:var(--dsw-alias-label-secondary)}
.mp4w-btn--ghost:hover:not(:disabled){color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-layer-2)}
.mp4w-btn--wide{width:100%}
.mp4w-iconbtn{display:inline-flex;align-items:center;justify-content:center;width:28px;height:28px;padding:0;border:0;border-radius:8px;background:transparent;color:var(--dsw-alias-label-secondary);cursor:pointer;flex:none}
.mp4w-iconbtn:hover:not(:disabled){background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary)}
.mp4w-iconbtn:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px}
.mp4w-iconbtn:disabled{opacity:.4;cursor:default}
.mp4w-iconbtn--solid{width:32px;height:32px;border-radius:50%;background:var(--dsw-alias-brand-primary);color:var(--dsw-alias-bg-base)}
.mp4w-iconbtn--solid:hover:not(:disabled){background:var(--dsw-alias-brand-primary);opacity:.88;color:var(--dsw-alias-bg-base)}
.mp4w-meta{display:flex;flex-wrap:wrap;gap:6px;padding:10px 18px 0}
.mp4w-chip{font-size:11px;padding:2px 8px;border-radius:999px;background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-secondary)}
.mp4w-status{margin:10px 18px 0;padding:8px 12px;border-radius:8px;font-size:12px}
.mp4w-status--ok{background:color-mix(in srgb,var(--dsw-alias-state-success-primary) 12%,transparent);color:var(--dsw-alias-state-success-primary)}
.mp4w-status--error{background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 12%,transparent);color:var(--dsw-alias-state-error-primary)}
.mp4w-busy{display:flex;align-items:center;gap:8px;font-size:12px;color:var(--dsw-alias-label-secondary)}
.mp4w-spinner{width:12px;height:12px;border-radius:50%;border:2px solid var(--dsw-alias-border-l2);border-top-color:var(--dsw-alias-brand-primary);animation:mp4w-spin .8s linear infinite}
@keyframes mp4w-spin{to{transform:rotate(360deg)}}
.mp4w-body{flex:1;min-height:0;display:grid;grid-template-columns:minmax(0,1fr) 320px}
.mp4w-body--single{grid-template-columns:minmax(0,1fr)}
.mp4w-stage{min-width:0;min-height:0;display:flex;flex-direction:column;gap:10px;padding:14px 16px 16px}
.mp4w-video{position:relative;flex:1;min-height:180px;display:flex;align-items:center;justify-content:center;border-radius:10px;background:#000;overflow:hidden}
.mp4w-video--empty{background:var(--dsw-alias-bg-layer-1);border:1px dashed var(--dsw-alias-border-l2)}
.mp4w-video--drop{outline:2px dashed var(--dsw-alias-brand-primary);outline-offset:-6px}
.mp4w-video__el{display:block;max-width:100%;max-height:100%;width:auto;height:auto;cursor:pointer}
.mp4w-empty{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:8px;width:100%;height:100%;padding:24px;text-align:center;color:var(--dsw-alias-label-secondary);cursor:pointer;border-radius:10px}
.mp4w-empty:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:-4px}
.mp4w-empty__icon{opacity:.75}
.mp4w-empty__title{font-size:14px;font-weight:600;color:var(--dsw-alias-label-primary)}
.mp4w-empty__hint{max-width:380px;font-size:12px}
.mp4w-loading{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;background:color-mix(in srgb,var(--dsw-alias-bg-base) 72%,transparent);font-size:12px;color:var(--dsw-alias-label-secondary)}
.mp4w-preview-note{position:absolute;left:10px;right:10px;bottom:10px;padding:6px 10px;border-radius:8px;background:color-mix(in srgb,var(--dsw-alias-bg-layer-1) 92%,transparent);color:var(--dsw-alias-label-secondary);font-size:11px;line-height:1.4;text-align:center;pointer-events:none}
.mp4w-error{display:flex;align-items:center;gap:10px;padding:10px 12px;border-radius:8px;border:1px solid color-mix(in srgb,var(--dsw-alias-state-error-primary) 35%,transparent);background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 12%,transparent);color:var(--dsw-alias-state-error-primary);font-size:12px}
.mp4w-error span{flex:1;min-width:0}
.mp4w-transport{display:flex;align-items:center;gap:10px}
.mp4w-clock{font-size:12px;color:var(--dsw-alias-label-secondary);font-variant-numeric:tabular-nums}
.mp4w-clock__sep{margin:0 4px;opacity:.6}
.mp4w-selection{padding:2px 8px;border-radius:999px;background:var(--dsw-alias-bg-layer-2);font-size:12px;color:var(--dsw-alias-label-secondary);font-variant-numeric:tabular-nums}
.mp4w-transport__actions{margin-left:auto;display:flex;gap:6px}
.mp4w-timeline-wrap{display:flex;flex-direction:column;gap:6px}
.mp4w-timeline{position:relative;height:44px;border-radius:10px;background:var(--dsw-alias-bg-layer-2);border:1px solid var(--dsw-alias-border-l1);cursor:pointer;touch-action:none;user-select:none;overflow:hidden}
.mp4w-ticks{position:absolute;inset:0;width:100%;height:100%;color:var(--dsw-alias-label-secondary);opacity:.35;pointer-events:none}
.mp4w-ticks path{stroke:currentColor;stroke-width:1;fill:none}
.mp4w-timeline__selection{position:absolute;top:0;bottom:0;background:color-mix(in srgb,var(--dsw-alias-brand-primary) 22%,transparent);border-left:2px solid var(--dsw-alias-brand-primary);border-right:2px solid var(--dsw-alias-brand-primary);pointer-events:none}
.mp4w-timeline__playhead{position:absolute;top:0;bottom:0;width:2px;margin-left:-1px;background:var(--dsw-alias-label-primary);opacity:.85;pointer-events:none}
.mp4w-handle{position:absolute;top:50%;width:14px;height:34px;margin-left:-7px;transform:translateY(-50%);display:flex;align-items:center;justify-content:center;border-radius:7px;background:var(--dsw-alias-brand-primary);box-shadow:0 1px 4px rgba(0,0,0,.3);cursor:ew-resize}
.mp4w-handle::after{content:"";width:2px;height:14px;border-radius:1px;background:color-mix(in srgb,var(--dsw-alias-bg-base) 70%,transparent)}
.mp4w-handle:focus-visible{outline:2px solid var(--dsw-alias-label-primary);outline-offset:2px}
.mp4w-timeline-legend{display:flex;justify-content:space-between;font-size:11px;color:var(--dsw-alias-label-secondary);font-variant-numeric:tabular-nums}
.mp4w-side{min-height:0;display:flex;flex-direction:column;border-left:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-1)}
.mp4w-side__head{display:flex;align-items:center;justify-content:space-between;padding:14px 14px 8px}
.mp4w-side__title{font-size:12px;font-weight:600}
.mp4w-side__count{padding:1px 7px;border-radius:999px;background:var(--dsw-alias-bg-layer-2);font-size:11px;color:var(--dsw-alias-label-secondary)}
.mp4w-segments{flex:1;min-height:0;list-style:none;margin:0;padding:4px 10px 10px;overflow-y:auto;display:flex;flex-direction:column;gap:6px}
.mp4w-seg{display:flex;align-items:center;gap:4px;padding:6px 6px 6px 10px;border:1px solid var(--dsw-alias-border-l1);border-radius:10px;background:var(--dsw-alias-bg-layer-2)}
.mp4w-seg:hover{border-color:var(--dsw-alias-border-l2)}
.mp4w-seg__main{flex:1;min-width:0;display:grid;grid-template-columns:1fr auto;grid-template-areas:"name len" "range range";gap:2px 8px;padding:2px 4px;border:0;border-radius:6px;background:transparent;color:inherit;font:inherit;text-align:left;cursor:pointer}
.mp4w-seg__main:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px}
.mp4w-seg__name{grid-area:name;font-size:12px;font-weight:600;color:var(--dsw-alias-label-primary)}
.mp4w-seg__len{grid-area:len;font-size:11px;color:var(--dsw-alias-label-secondary);font-variant-numeric:tabular-nums}
.mp4w-seg__range{grid-area:range;font-size:11px;color:var(--dsw-alias-label-secondary);font-variant-numeric:tabular-nums;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.mp4w-segments-empty{flex:1;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:6px;padding:20px;text-align:center;color:var(--dsw-alias-label-secondary)}
.mp4w-segments-empty__title{font-size:12px;font-weight:600;color:var(--dsw-alias-label-primary)}
.mp4w-segments-empty__hint{max-width:240px;font-size:12px}
.mp4w-side__footer{display:flex;flex-direction:column;gap:8px;padding:12px 14px 14px;border-top:1px solid var(--dsw-alias-border-l1)}
.mp4w-note{font-size:11px;line-height:1.5;color:var(--dsw-alias-label-secondary)}
@media (max-width:880px){.mp4w-body{grid-template-columns:minmax(0,1fr)}.mp4w-side{border-left:0;border-top:1px solid var(--dsw-alias-border-l1);max-height:42%}}
@media (prefers-reduced-motion:reduce){.mp4w-spinner{animation:none}.mp4w-btn{transition:none}}
`;

function apply(ctx) {
  ctx.effect(() => ctx.locale.register(NS, dicts), "mp4-workbench: dictionaries");
  const t = ctx.locale.bind(NS);
  ctx.effect(() => {
    const element = document.createElement("style");
    element.setAttribute("data-plugin", "@local/mp4-workbench");
    element.textContent = CSS;
    document.head.appendChild(element);
    return () => element.remove();
  }, "mp4-workbench: styles");
  const ui = createWorkbenchUI({ React, h, t, locale: ctx.locale });
  ctx.slots.inject("sidebar.panellist", () =>
    ctx.slots.register(
      { name: "sidebar.panellist", id: "mp4-workbench", order: 35, label: () => t("open.short") },
      ui.PanelIcon,
    ),
  );
  ctx.slots.inject("main", () =>
    ctx.slots.register({ name: "main", key: "mp4-workbench" }, ui.WorkbenchPanel),
  );
}
