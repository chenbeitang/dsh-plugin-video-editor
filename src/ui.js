/*!
 * mp4-workbench client UI: a composer-toolbar button that opens a frame-wide
 * editing workbench (import one MP4, mark a range, keep a segment list, export).
 *
 * Rendered with the bundled React runtime; no Harness client package imports.
 */

export function createWorkbenchUI(rt) {
  const { React, h, t, locale } = rt;
  const { useState, useEffect, useRef, useMemo, useCallback } = React;

  /* ---------------------------------------------------------------- *
   * Panel state cache
   *
   * The main panel unmounts when the user switches to another sidebar
   * panel, so the imported file and the segment list live in this cache.
   * ---------------------------------------------------------------- */

  const cache = {
    file: null,
    media: null,
    info: null,
    videoUrl: null,
    segments: [],
    inSec: 0,
    outSec: 0,
    segmentSeq: 0,
  };

  function useCachedState(key, initial) {
    const [value, setValue] = useState(() => (key in cache ? cache[key] : initial));
    const set = useCallback(
      (next) => {
        setValue((previous) => {
          const resolved = typeof next === "function" ? next(previous) : next;
          cache[key] = resolved;
          return resolved;
        });
      },
      [key],
    );
    return [value, set];
  }

  function useLocaleRevision() {
    const [, force] = useState(0);
    useEffect(() => locale.subscribe(() => force((value) => value + 1)), [locale]);
  }

  const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

  function clamp(value, min, max) {
    return Math.min(max, Math.max(min, value));
  }

  function fileNameBase(file) {
    return file && file.name ? file.name.replace(/\.mp4$/i, "") : "clip";
  }

  /* ---------------------------------------------------------------- *
   * Icons (inline, stroke = currentColor)
   * ---------------------------------------------------------------- */

  function icon(name, size) {
    const common = {
      viewBox: "0 0 24 24",
      width: size || 16,
      height: size || 16,
      fill: "none",
      stroke: "currentColor",
      strokeWidth: 1.7,
      strokeLinecap: "round",
      strokeLinejoin: "round",
      "aria-hidden": true,
      focusable: false,
    };
    const paths = {
      scissors: [
        h("circle", { key: "a", cx: 6, cy: 7, r: 2.4 }),
        h("circle", { key: "b", cx: 6, cy: 17, r: 2.4 }),
        h("path", { key: "c", d: "M8.1 8.4 20 17" }),
        h("path", { key: "d", d: "M8.1 15.6 20 7" }),
      ],
      play: [h("path", { key: "a", d: "M8 5.5v13l11-6.5z", fill: "currentColor", stroke: "none" })],
      pause: [
        h("rect", { key: "a", x: 7, y: 5.5, width: 3.5, height: 13, rx: 1, fill: "currentColor", stroke: "none" }),
        h("rect", { key: "b", x: 13.5, y: 5.5, width: 3.5, height: 13, rx: 1, fill: "currentColor", stroke: "none" }),
      ],
      close: [
        h("path", { key: "a", d: "M6.5 6.5 17.5 17.5" }),
        h("path", { key: "b", d: "M17.5 6.5 6.5 17.5" }),
      ],
      download: [
        h("path", { key: "a", d: "M12 4v10" }),
        h("path", { key: "b", d: "M7.5 10.5 12 15l4.5-4.5" }),
        h("path", { key: "c", d: "M5 19h14" }),
      ],
      trash: [
        h("path", { key: "a", d: "M5 7h14" }),
        h("path", { key: "b", d: "M9.5 7V5h5v2" }),
        h("path", { key: "c", d: "M7.5 7l.8 12h7.4l.8-12" }),
      ],
      plus: [
        h("path", { key: "a", d: "M12 5v14" }),
        h("path", { key: "b", d: "M5 12h14" }),
      ],
      film: [
        h("rect", { key: "a", x: 3, y: 4.5, width: 18, height: 15, rx: 2 }),
        h("path", { key: "b", d: "M7.5 4.5v15" }),
        h("path", { key: "c", d: "M16.5 4.5v15" }),
        h("path", { key: "d", d: "M3 9.5h4.5M3 14.5h4.5M16.5 9.5H21M16.5 14.5H21" }),
      ],
      in: [
        h("path", { key: "a", d: "M9 5v14" }),
        h("path", { key: "b", d: "M20 12H13" }),
        h("path", { key: "c", d: "M16 8.5 12.5 12l3.5 3.5" }),
      ],
      out: [
        h("path", { key: "a", d: "M15 5v14" }),
        h("path", { key: "b", d: "M4 12h7" }),
        h("path", { key: "c", d: "M8 8.5 11.5 12 8 15.5" }),
      ],
    };
    return h("svg", common, paths[name] || []);
  }

  /* ---------------------------------------------------------------- *
   * Sidebar panel icon
   *
   * The host renders this inside its own global panel row and supplies the
   * square edge and selected state; the row owns the click and label.
   * ---------------------------------------------------------------- */

  function PanelIcon(props) {
    const edge = props && Number.isFinite(props.size) && props.size > 0 ? props.size : 18;
    return h(
      "svg",
      {
        className: "mp4w-panel-icon",
        viewBox: "0 0 24 24",
        width: edge,
        height: edge,
        fill: "none",
        stroke: "currentColor",
        strokeWidth: 1.4,
        strokeLinecap: "round",
        strokeLinejoin: "round",
        "aria-hidden": true,
        focusable: false,
      },
      h("circle", { key: "a", cx: 6, cy: 7, r: 2.4 }),
      h("circle", { key: "b", cx: 6, cy: 17, r: 2.4 }),
      h("path", { key: "c", d: "M8.1 8.4 20 17" }),
      h("path", { key: "d", d: "M8.1 15.6 20 7" }),
    );
  }

  /* ---------------------------------------------------------------- *
   * Timeline
   * ---------------------------------------------------------------- */

  function Timeline(props) {
    const { duration, inSec, outSec, playhead, ticks, onDragStart, onNudge } = props;
    const barRef = props.barRef;
    const percent = (seconds) => (duration > 0 ? clamp((seconds / duration) * 100, 0, 100) : 0);

    const handleDown = (kind) => (event) => {
      event.preventDefault();
      event.stopPropagation();
      onDragStart(kind);
    };

    const keyStep = (kind, delta) => {
      const target = kind === "in" ? inSec + delta : outSec + delta;
      onNudge(kind, target);
    };

    return h(
      "div",
      {
        className: "mp4w-timeline",
        ref: barRef,
        title: t("timeline.ticks"),
        onPointerDown: (event) => {
          const rect = barRef.current && barRef.current.getBoundingClientRect();
          if (!rect || !rect.width) return;
          const ratio = clamp((event.clientX - rect.left) / rect.width, 0, 1);
          onDragStart("seek", ratio * duration);
        },
      },
      h(
        "svg",
        { className: "mp4w-ticks", viewBox: "0 0 1000 40", preserveAspectRatio: "none", "aria-hidden": true },
        h("path", { d: ticks, vectorEffect: "non-scaling-stroke" }),
      ),
      h("div", {
        className: "mp4w-timeline__selection",
        style: { left: `${percent(inSec)}%`, width: `${Math.max(0, percent(outSec) - percent(inSec))}%` },
      }),
      h("div", { className: "mp4w-timeline__playhead", style: { left: `${percent(playhead)}%` } }),
      h("div", {
        className: "mp4w-handle mp4w-handle--in",
        style: { left: `${percent(inSec)}%` },
        role: "slider",
        tabIndex: 0,
        "aria-label": t("timeline.in"),
        "aria-valuemin": 0,
        "aria-valuemax": Math.round(duration * 1000),
        "aria-valuenow": Math.round(inSec * 1000),
        onPointerDown: handleDown("in"),
        onKeyDown: (event) => {
          if (event.key === "ArrowLeft") keyStep("in", -0.1);
          else if (event.key === "ArrowRight") keyStep("in", 0.1);
        },
      }),
      h("div", {
        className: "mp4w-handle mp4w-handle--out",
        style: { left: `${percent(outSec)}%` },
        role: "slider",
        tabIndex: 0,
        "aria-label": t("timeline.out"),
        "aria-valuemin": 0,
        "aria-valuemax": Math.round(duration * 1000),
        "aria-valuenow": Math.round(outSec * 1000),
        onPointerDown: handleDown("out"),
        onKeyDown: (event) => {
          if (event.key === "ArrowLeft") keyStep("out", -0.1);
          else if (event.key === "ArrowRight") keyStep("out", 0.1);
        },
      }),
    );
  }

  /* ---------------------------------------------------------------- *
   * Workbench main panel
   * ---------------------------------------------------------------- */

  function WorkbenchPanel() {
    useLocaleRevision();

    const [file, setFile] = useCachedState("file", null);
    const [media, setMedia] = useCachedState("media", null);
    const [info, setInfo] = useCachedState("info", null);
    const [videoUrl, setVideoUrl] = useCachedState("videoUrl", null);
    const [inSec, setInSec] = useCachedState("inSec", 0);
    const [outSec, setOutSec] = useCachedState("outSec", 0);
    const [segments, setSegments] = useCachedState("segments", []);
    const [error, setError] = useState(null);
    const [loading, setLoading] = useState(false);
    const [playhead, setPlayhead] = useState(0);
    const [playing, setPlaying] = useState(false);
    const [busy, setBusy] = useState(null);
    const [status, setStatus] = useState(null);
    const [dragging, setDragging] = useState(null);
    const [dragActive, setDragActive] = useState(false);
    const [previewError, setPreviewError] = useState(false);

    const videoRef = useRef(null);
    const barRef = useRef(null);
    const inputRef = useRef(null);
    const downloadRef = useRef(null);
    const segmentSeq = useRef(cache.segmentSeq || 0);
    const loadSeq = useRef(0);

    const duration = info ? info.duration : 0;

    // Smooth playhead while playing.
    useEffect(() => {
      if (!playing) return undefined;
      let frame = 0;
      const loop = () => {
        const video = videoRef.current;
        if (video) setPlayhead(video.currentTime);
        frame = requestAnimationFrame(loop);
      };
      frame = requestAnimationFrame(loop);
      return () => cancelAnimationFrame(frame);
    }, [playing]);

    // Timeline drag (window level so the pointer may leave the handle).
    useEffect(() => {
      if (!dragging) return undefined;
      const move = (event) => {
        const rect = barRef.current && barRef.current.getBoundingClientRect();
        if (!rect || !rect.width) return;
        const ratio = clamp((event.clientX - rect.left) / rect.width, 0, 1);
        const seconds = ratio * duration;
        if (dragging === "in") {
          setInSec(clamp(seconds, 0, Math.max(0, outSec - 0.05)));
        } else if (dragging === "out") {
          setOutSec(clamp(seconds, Math.min(duration, inSec + 0.05), duration));
        } else {
          seekTo(seconds);
        }
      };
      const up = () => setDragging(null);
      window.addEventListener("pointermove", move);
      window.addEventListener("pointerup", up);
      window.addEventListener("pointercancel", up);
      return () => {
        window.removeEventListener("pointermove", move);
        window.removeEventListener("pointerup", up);
        window.removeEventListener("pointercancel", up);
      };
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [dragging, duration, inSec, outSec]);

    const seekTo = useCallback(
      (seconds) => {
        const video = videoRef.current;
        const max = duration || (video && Number.isFinite(video.duration) ? video.duration : 0);
        const target = clamp(seconds, 0, max);
        if (video) {
          try {
            video.currentTime = target;
          } catch {
            /* ignore an out-of-range seek */
          }
        }
        setPlayhead(target);
      },
      [duration],
    );

    const togglePlay = useCallback(() => {
      const video = videoRef.current;
      if (!video) return;
      if (video.paused) {
        const promise = video.play();
        if (promise && typeof promise.catch === "function") promise.catch(() => {});
      } else {
        video.pause();
      }
    }, []);

    const loadFile = useCallback(async (candidate) => {
      if (!candidate) return;
      const requestId = loadSeq.current + 1;
      loadSeq.current = requestId;
      const looksMp4 = /\.mp4$/i.test(candidate.name || "") || candidate.type === "video/mp4";
      if (!looksMp4) {
        setError({ code: "notMp4", detail: candidate.name });
        return;
      }
      if (candidate.size > 1.8 * 1024 * 1024 * 1024) {
        setError({ code: "tooLarge", detail: candidate.name });
        return;
      }
      setLoading(true);
      setError(null);
      setStatus(null);
      setPreviewError(false);
      try {
        const buffer = await candidate.arrayBuffer();
        if (loadSeq.current !== requestId) return;
        // Let the loading overlay paint before the synchronous parse below.
        await tick();
        if (loadSeq.current !== requestId) return;
        const result = inspectMp4(new Uint8Array(buffer));
        if (loadSeq.current !== requestId) return;
        if (!result.ok) {
          setError({
            code: result.code,
            detail: result.detail ? `${candidate.name}: ${result.detail}` : candidate.name,
          });
          return;
        }
        const nextUrl = URL.createObjectURL(candidate);
        if (cache.videoUrl) URL.revokeObjectURL(cache.videoUrl);
        setFile(candidate);
        setMedia(result.media);
        setInfo(result.info);
        setVideoUrl(nextUrl);
        setInSec(0);
        setOutSec(result.info.duration);
        setSegments([]);
        setPlayhead(0);
        setPlaying(false);
        setPreviewError(false);
        segmentSeq.current = 0;
        cache.segmentSeq = 0;
      } catch (err) {
        if (loadSeq.current !== requestId) return;
        setError({
          code: "readFailed",
          detail: err && err.message ? `${candidate.name}: ${err.message}` : candidate.name,
        });
      } finally {
        if (loadSeq.current === requestId) setLoading(false);
      }
    }, []);

    const pickFile = useCallback(() => {
      if (inputRef.current) inputRef.current.click();
    }, []);

    const errorText = useCallback(
      (code, detail) => {
        const key = `error.${code}`;
        const message = t(key);
        const text = message === key ? t("error.generic") : message;
        if (!detail) return text;
        return t("error.detail").replace("{message}", text).replace("{detail}", String(detail));
      },
      [t],
    );

    const addSegment = useCallback(() => {
      if (!info) return;
      const start = clamp(Math.min(inSec, outSec), 0, duration);
      const end = clamp(Math.max(inSec, outSec), 0, duration);
      if (end - start < 0.05) {
        setStatus({ kind: "error", text: t("segment.tooShort") });
        return;
      }
      segmentSeq.current += 1;
      cache.segmentSeq = segmentSeq.current;
      setSegments((previous) => previous.concat({ id: segmentSeq.current, start, end }));
      setStatus(null);
    }, [duration, inSec, outSec, info, t]);

    const removeSegment = useCallback((id) => {
      setSegments((previous) => previous.filter((segment) => segment.id !== id));
    }, []);

    const downloadFallback = useCallback((blob, name) => {
      const anchor = downloadRef.current;
      if (!anchor) return false;
      anchor.href = URL.createObjectURL(blob);
      anchor.download = name;
      anchor.click();
      const href = anchor.href;
      setTimeout(() => URL.revokeObjectURL(href), 60000);
      return true;
    }, []);

    const segmentFileName = useCallback(
      (index) => {
        const suffix = t("segment.fileName").replace("{index}", String(index + 1));
        return `${fileNameBase(file)}-${suffix}.mp4`;
      },
      [file, t],
    );

    const exportOne = useCallback(
      async (segment, index) => {
        if (!media || busy) return;
        const name = segmentFileName(index);
        setStatus(null);
        let writable = null;
        try {
          if (typeof window.showSaveFilePicker === "function") {
            try {
              const handle = await window.showSaveFilePicker({
                suggestedName: name,
                types: [{ description: t("export.fileType"), accept: { "video/mp4": [".mp4"] } }],
              });
              writable = await handle.createWritable();
            } catch (pickerError) {
              if (pickerError && pickerError.name === "AbortError") return;
              // The picker is unavailable in this embedding; fall back to a download.
              writable = null;
            }
          }
          setBusy({ text: t("export.building") });
          await tick();
          const result = buildSegment(media, segment.start, segment.end);
          if (!result.ok) throw new Error(errorText(result.code, result.detail));
          const blob = new Blob([result.bytes], { type: "video/mp4" });
          if (writable) {
            setBusy({ text: t("export.writing") });
            await writable.write(blob);
            await writable.close();
            writable = null;
          } else if (!downloadFallback(blob, name)) {
            throw new Error(t("error.downloadFailed"));
          }
          setStatus({ kind: "ok", text: t("export.doneOne").replace("{name}", name) });
        } catch (err) {
          if (writable) {
            try {
              await writable.abort();
            } catch {
              /* ignore */
            }
          }
          if (err && err.name === "AbortError") return;
          setStatus({ kind: "error", text: err && err.message ? err.message : t("error.generic") });
        } finally {
          setBusy(null);
          await tick();
        }
      },
      [busy, downloadFallback, errorText, media, segmentFileName, t],
    );

    const exportAll = useCallback(async () => {
      if (!media || !segments.length || busy) return;
      setStatus(null);
      let directory = null;
      if (typeof window.showDirectoryPicker === "function") {
        try {
          directory = await window.showDirectoryPicker({ mode: "readwrite" });
        } catch (pickerError) {
          if (pickerError && pickerError.name === "AbortError") return;
          directory = null;
        }
      }
      let saved = 0;
      try {
        for (let index = 0; index < segments.length; index += 1) {
          const segment = segments[index];
          const name = segmentFileName(index);
          setBusy({
            text: t("export.progress")
              .replace("{done}", String(index))
              .replace("{total}", String(segments.length)),
          });
          await tick();
          const result = buildSegment(media, segment.start, segment.end);
          if (!result.ok) throw new Error(errorText(result.code, result.detail));
          const blob = new Blob([result.bytes], { type: "video/mp4" });
          if (directory) {
            const handle = await directory.getFileHandle(name, { create: true });
            const writable = await handle.createWritable();
            await writable.write(blob);
            await writable.close();
            saved += 1;
          } else if (downloadFallback(blob, name)) {
            saved += 1;
            await new Promise((resolve) => setTimeout(resolve, 450));
          } else {
            break;
          }
        }
        if (saved === segments.length) {
          setStatus({ kind: "ok", text: t("export.doneAll").replace("{count}", String(saved)) });
        } else if (saved > 0) {
          setStatus({
            kind: "error",
            text: t("export.partial")
              .replace("{saved}", String(saved))
              .replace("{count}", String(segments.length)),
          });
        } else {
          setStatus({ kind: "error", text: t("error.downloadFailed") });
        }
      } catch (err) {
        if (err && err.name === "AbortError") return;
        setStatus({ kind: "error", text: err && err.message ? err.message : t("error.generic") });
      } finally {
        setBusy(null);
        await tick();
      }
    }, [busy, downloadFallback, errorText, media, segmentFileName, segments, t]);

    const exportMerged = useCallback(async () => {
      if (!media || !segments.length || busy) return;
      const name = `${fileNameBase(file)}-${t("export.mergedName")}.mp4`;
      setStatus(null);
      let writable = null;
      try {
        if (typeof window.showSaveFilePicker === "function") {
          try {
            const handle = await window.showSaveFilePicker({
              suggestedName: name,
              types: [{ description: t("export.fileType"), accept: { "video/mp4": [".mp4"] } }],
            });
            writable = await handle.createWritable();
          } catch (pickerError) {
            if (pickerError && pickerError.name === "AbortError") return;
            writable = null;
          }
        }
        setBusy({ text: t("export.merging") });
        await tick();
        const result = buildMerged(
          media,
          segments.map((segment) => ({ start: segment.start, end: segment.end })),
        );
        if (!result.ok) throw new Error(errorText(result.code, result.detail));
        const blob = new Blob([result.bytes], { type: "video/mp4" });
        if (writable) {
          setBusy({ text: t("export.writing") });
          await writable.write(blob);
          await writable.close();
          writable = null;
        } else if (!downloadFallback(blob, name)) {
          throw new Error(t("error.downloadFailed"));
        }
        setStatus({
          kind: "ok",
          text: t("export.mergedDone")
            .replace("{name}", name)
            .replace("{count}", String(segments.length)),
        });
      } catch (err) {
        if (writable) {
          try {
            await writable.abort();
          } catch {
            /* ignore */
          }
        }
        if (err && err.name === "AbortError") return;
        setStatus({ kind: "error", text: err && err.message ? err.message : t("error.generic") });
      } finally {
        setBusy(null);
        await tick();
      }
    }, [busy, downloadFallback, errorText, file, media, segments, t]);

    const ticks = useMemo(() => {
      if (!media || !info) return "";
      const track = media.tracks.find((entry) => entry.handler === "vide");
      if (!track || !(info.duration > 0)) return "";
      const points = [];
      const stride = Math.max(1, Math.ceil(track.samples.length / 2000));
      for (let index = 0; index < track.samples.length; index += stride) {
        const sample = track.samples[index];
        if (!sample.sync) continue;
        const ratio = sample.dts / track.timescale / info.duration;
        if (ratio >= 0 && ratio <= 1) points.push(ratio * 1000);
      }
      if (!points.length) return "";
      return points.map((point) => `M${point.toFixed(1)} 0V40`).join(" ");
    }, [media, info]);

    const onTimelineDragStart = useCallback(
      (kind, value) => {
        const video = videoRef.current;
        if (video && !video.paused) video.pause();
        if (kind === "seek") {
          seekTo(value);
          setDragging("seek");
          return;
        }
        if (kind === "in") {
          if (typeof value === "number") setInSec(clamp(value, 0, Math.max(0, outSec - 0.05)));
          setDragging("in");
        } else if (kind === "out") {
          if (typeof value === "number") setOutSec(clamp(value, Math.min(duration, inSec + 0.05), duration));
          setDragging("out");
        }
      },
      [duration, inSec, outSec, seekTo],
    );

    const onTimelineNudge = useCallback(
      (kind, value) => {
        if (kind === "in") setInSec(clamp(value, 0, Math.max(0, outSec - 0.05)));
        else if (kind === "out") setOutSec(clamp(value, Math.min(duration, inSec + 0.05), duration));
        seekTo(value);
      },
      [duration, inSec, outSec, seekTo],
    );

    const setInPoint = useCallback(() => {
      setInSec(clamp(playhead, 0, Math.max(0, outSec - 0.05)));
      setStatus(null);
    }, [playhead, outSec]);

    const setOutPoint = useCallback(() => {
      setOutSec(clamp(playhead, Math.min(duration, inSec + 0.05), duration));
      setStatus(null);
    }, [duration, inSec, playhead]);

    // Shortcuts while this panel is the active main panel (I/O, Space).
    useEffect(() => {
      const handler = (event) => {
        if (event.defaultPrevented) return;
        const target = event.target;
        const tagName = target && target.tagName;
        if (
          tagName === "INPUT" ||
          tagName === "TEXTAREA" ||
          tagName === "SELECT" ||
          (target && target.isContentEditable)
        ) {
          return;
        }
        if (event.key === "i" || event.key === "I") {
          event.preventDefault();
          setInPoint();
          return;
        }
        if (event.key === "o" || event.key === "O") {
          event.preventDefault();
          setOutPoint();
          return;
        }
        if (event.key === " ") {
          const active = document.activeElement;
          const activeTag = active && active.tagName;
          if (activeTag === "BUTTON" || activeTag === "A" || activeTag === "INPUT") return;
          event.preventDefault();
          togglePlay();
        }
      };
      window.addEventListener("keydown", handler, true);
      return () => window.removeEventListener("keydown", handler, true);
    }, [setInPoint, setOutPoint, togglePlay]);

    const onDrop = useCallback(
      (event) => {
        event.preventDefault();
        setDragActive(false);
        const dropped = event.dataTransfer && event.dataTransfer.files && event.dataTransfer.files[0];
        if (dropped) loadFile(dropped);
      },
      [loadFile],
    );

    const hiddenElements = [
      h("input", {
        ref: inputRef,
        key: "file-input",
        type: "file",
        accept: "video/mp4,.mp4",
        style: { display: "none" },
        onChange: (event) => {
          const chosen = event.target.files && event.target.files[0];
          if (chosen) loadFile(chosen);
          event.target.value = "";
        },
      }),
      h("a", { ref: downloadRef, key: "download-anchor", style: { display: "none" }, "aria-hidden": true }, ""),
    ];

    const metaChips = [];
    if (info) {
      metaChips.push(formatTimecode(info.duration));
      if (info.width && info.height) metaChips.push(`${info.width}×${info.height}`);
      if (info.codec) metaChips.push(describeCodec(info.codec));
      if (info.hasAudio) metaChips.push(describeCodec(info.audioCodec));
      if (info.fps > 0) metaChips.push(`${info.fps.toFixed(2)} fps`);
      metaChips.push(
        t("meta.tracks")
          .replace("{video}", String(info.videoTrackCount))
          .replace("{audio}", String(info.audioTrackCount)),
      );
      if (info.otherTrackCount > 0) {
        metaChips.push(t("meta.otherTracks").replace("{count}", String(info.otherTrackCount)));
      }
    }

    const selectionText = `${formatTimecode(inSec)} → ${formatTimecode(outSec)}`;

    return h(
      "section",
      { className: "mp4w-panel", "aria-label": t("title") },
        h(
          "header",
          { className: "mp4w-head" },
          h(
            "div",
            { className: "mp4w-head__titles" },
            h("div", { className: "mp4w-head__title" }, t("title")),
            h(
              "div",
              { className: "mp4w-head__sub", title: file ? file.name : "" },
              file ? file.name : t("subtitle"),
            ),
          ),
          busy ? h("div", { className: "mp4w-busy" }, h("span", { className: "mp4w-spinner" }), busy.text) : null,
          h(
            "div",
            { className: "mp4w-head__actions" },
            file
              ? h(
                  "button",
                  { type: "button", className: "mp4w-btn", onClick: pickFile, disabled: Boolean(busy) },
                  t("replace"),
                )
              : null,
          ),
        ),
        info
          ? h(
              "div",
              { className: "mp4w-meta" },
              metaChips.map((chip, index) => h("span", { className: "mp4w-chip", key: index }, chip)),
            )
          : null,
        status
          ? h(
              "div",
              { className: `mp4w-status mp4w-status--${status.kind}`, role: "status" },
              status.text,
            )
          : null,
        h(
          "div",
          { className: media ? "mp4w-body" : "mp4w-body mp4w-body--single" },
          h(
            "section",
            { className: "mp4w-stage" },
            h(
              "div",
              {
                className: `mp4w-video${media ? "" : " mp4w-video--empty"}${dragActive ? " mp4w-video--drop" : ""}`,
                onDragOver: (event) => {
                  event.preventDefault();
                  if (!dragActive) setDragActive(true);
                },
                onDragLeave: () => setDragActive(false),
                onDrop: onDrop,
              },
              media && videoUrl
                ? h("video", {
                    ref: videoRef,
                    className: "mp4w-video__el",
                    src: videoUrl,
                    playsInline: true,
                    preload: "auto",
                    onClick: togglePlay,
                    onPlay: () => setPlaying(true),
                    onPause: () => setPlaying(false),
                    onEnded: () => setPlaying(false),
                    onError: () => setPreviewError(true),
                    onTimeUpdate: (event) => {
                      if (!playing) setPlayhead(event.currentTarget.currentTime);
                    },
                    onLoadedMetadata: (event) => {
                      const element = event.currentTarget;
                      if (Number.isFinite(element.duration) && element.duration > 0 && info) {
                        // Keep the timeline length in sync with what the element can play.
                        if (Math.abs(element.duration - info.duration) > 0.2) {
                          setOutSec((previous) => Math.min(previous, element.duration));
                        }
                      }
                    },
                  })
                : h(
                    "div",
                    {
                      className: "mp4w-empty",
                      role: "button",
                      tabIndex: 0,
                      onClick: pickFile,
                      onKeyDown: (event) => {
                        if (event.key === "Enter" || event.key === " ") {
                          event.preventDefault();
                          pickFile();
                        }
                      },
                    },
                    h("div", { className: "mp4w-empty__icon" }, icon("film", 40)),
                    h("div", { className: "mp4w-empty__title" }, t("empty.title")),
                    h("div", { className: "mp4w-empty__hint" }, t("empty.hint")),
                    h("span", { className: "mp4w-btn mp4w-btn--primary", "aria-hidden": "true" }, t("empty.pick")),
                  ),
              previewError
                ? h("div", { className: "mp4w-preview-note", role: "status" }, t("preview.unavailable"))
                : null,
              loading ? h("div", { className: "mp4w-loading" }, t("loading")) : null,
            ),
            error
              ? h(
                  "div",
                  { className: "mp4w-error", role: "alert" },
                  h("span", null, errorText(error.code, error.detail)),
                  h(
                    "button",
                    {
                      type: "button",
                      className: "mp4w-btn mp4w-btn--ghost",
                      onClick: () => setError(null),
                    },
                    t("dismiss"),
                  ),
                )
              : null,
            media
              ? h(
                  "div",
                  { className: "mp4w-transport" },
                  h(
                    "button",
                    {
                      type: "button",
                      className: "mp4w-iconbtn mp4w-iconbtn--solid",
                      onClick: togglePlay,
                      title: playing ? t("pause") : t("play"),
                      "aria-label": playing ? t("pause") : t("play"),
                    },
                    icon(playing ? "pause" : "play", 16),
                  ),
                  h(
                    "span",
                    { className: "mp4w-clock" },
                    formatTimecode(playhead),
                    h("span", { className: "mp4w-clock__sep" }, "/"),
                    formatTimecode(duration),
                  ),
                  h("span", { className: "mp4w-selection" }, selectionText),
                  h(
                    "div",
                    { className: "mp4w-transport__actions" },
                    h(
                      "button",
                      {
                        type: "button",
                        className: "mp4w-btn mp4w-btn--ghost",
                        onClick: setInPoint,
                        title: t("setInHint"),
                      },
                      icon("in", 14),
                      t("setIn"),
                    ),
                    h(
                      "button",
                      {
                        type: "button",
                        className: "mp4w-btn mp4w-btn--ghost",
                        onClick: setOutPoint,
                        title: t("setOutHint"),
                      },
                      icon("out", 14),
                      t("setOut"),
                    ),
                  ),
                )
              : null,
            media
              ? h(
                  "div",
                  { className: "mp4w-timeline-wrap" },
                  h(Timeline, {
                    barRef,
                    duration,
                    inSec,
                    outSec,
                    playhead,
                    ticks,
                    onDragStart: onTimelineDragStart,
                    onNudge: onTimelineNudge,
                  }),
                  h(
                    "div",
                    { className: "mp4w-timeline-legend" },
                    h("span", null, t("timeline.in"), " ", formatTimecode(inSec)),
                    h("span", null, t("timeline.out"), " ", formatTimecode(outSec)),
                  ),
                )
              : null,
          ),
          media
            ? h(
                "aside",
                { className: "mp4w-side" },
                h(
                  "div",
                  { className: "mp4w-side__head" },
                  h("span", { className: "mp4w-side__title" }, t("segments.title")),
                  h("span", { className: "mp4w-side__count" }, String(segments.length)),
                ),
                segments.length
                  ? h(
                      "ul",
                      { className: "mp4w-segments" },
                      segments.map((segment, index) =>
                        h(
                          "li",
                          { className: "mp4w-seg", key: segment.id },
                          h(
                            "button",
                            {
                              type: "button",
                              className: "mp4w-seg__main",
                              onClick: () => seekTo(segment.start),
                              title: t("segment.preview"),
                            },
                            h("span", { className: "mp4w-seg__name" }, t("segment.name").replace("{index}", String(index + 1))),
                            h(
                              "span",
                              { className: "mp4w-seg__range" },
                              `${formatTimecode(segment.start)} → ${formatTimecode(segment.end)}`,
                            ),
                            h(
                              "span",
                              { className: "mp4w-seg__len" },
                              t("segment.length").replace("{duration}", formatTimecode(segment.end - segment.start)),
                            ),
                          ),
                          h(
                            "button",
                            {
                              type: "button",
                              className: "mp4w-iconbtn",
                              title: t("segment.export"),
                              "aria-label": t("segment.export"),
                              disabled: Boolean(busy),
                              onClick: () => exportOne(segment, index),
                            },
                            icon("download", 15),
                          ),
                          h(
                            "button",
                            {
                              type: "button",
                              className: "mp4w-iconbtn",
                              title: t("segment.remove"),
                              "aria-label": t("segment.remove"),
                              disabled: Boolean(busy),
                              onClick: () => removeSegment(segment.id),
                            },
                            icon("trash", 15),
                          ),
                        ),
                      ),
                    )
                  : h(
                      "div",
                      { className: "mp4w-segments-empty" },
                      h("div", { className: "mp4w-segments-empty__title" }, t("segments.empty")),
                      h("div", { className: "mp4w-segments-empty__hint" }, t("segments.hint")),
                    ),
                h(
                  "div",
                  { className: "mp4w-side__footer" },
                  h(
                    "button",
                    {
                      type: "button",
                      className: "mp4w-btn mp4w-btn--primary mp4w-btn--wide",
                      disabled: Boolean(busy),
                      onClick: addSegment,
                      title: t("segment.addHint"),
                    },
                    icon("plus", 14),
                    t("segment.add"),
                  ),
                  h(
                    "button",
                    {
                      type: "button",
                      className: "mp4w-btn mp4w-btn--wide",
                      disabled: Boolean(busy) || !segments.length,
                      onClick: exportMerged,
                      title: t("export.mergeHint"),
                    },
                    icon("film", 14),
                    t("export.merge").replace("{count}", String(segments.length)),
                  ),
                  h(
                    "button",
                    {
                      type: "button",
                      className: "mp4w-btn mp4w-btn--wide",
                      disabled: Boolean(busy) || !segments.length,
                      onClick: exportAll,
                    },
                    icon("download", 14),
                    t("export.all").replace("{count}", String(segments.length)),
                  ),
                  h("div", { className: "mp4w-note" }, t("note.merge")),
                  h("div", { className: "mp4w-note" }, t("note.lossless")),
                ),
              )
            : null,
        ),
      hiddenElements,
    );
  }

  return { PanelIcon, WorkbenchPanel };
}
