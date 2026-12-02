/* In-repo reader (PLAN_LLM.md B11). Plain DOM, no build step. */
"use strict";

// The reader only translates to English. The API still accepts a language
// parameter, so keeping state.language explicit preserves compatibility.
const TARGET_LANGUAGE = "en";
const TARGET_LABEL = "English";

const STATUS = {
  0: ["pending", "wait"],
  1: ["running", "run"],
  2: ["done", "ok"],
  3: ["failed", "bad"],
  4: ["cancelled", "wait"],
  5: ["paused", "wait"],
};

const state = {
  token: null,
  slug: "",
  serial: 0,
  language: TARGET_LANGUAGE,
  coverage: null,
  coverageSeq: 0,
  novel: null,
  chapters: [],
  chapter: null,
  summaries: [],
  narrations: [],
  activeProfile: "",
  summaryId: null,
  summaryContent: null,
  summaryCache: new Map(),
  summarySeq: 0,
  summaryError: "",
  audioKey: "",
  audioSeq: 0,
  audioBlobUrl: null,
  jobs: [],
  children: new Map(),
  expanded: new Set(),
  jobsTimer: null,
  trackTimer: null,
  toastTimer: null,
};

const $ = (selector, root = document) => root.querySelector(selector);

function el(tag, className, ...children) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  for (const child of children) {
    if (child == null) continue;
    node.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return node;
}

function fmt(value) {
  return new Intl.NumberFormat().format(Number(value || 0));
}

function base(code) {
  return String(code || "").trim().toLowerCase().split("-")[0];
}

function readToken() {
  const hash = new URLSearchParams(location.hash.replace(/^#/, ""));
  const token = hash.get("token");
  if (token) {
    localStorage.setItem("lncrawl_token", token);
    history.replaceState(null, "", location.pathname + location.search);
    return token;
  }
  return localStorage.getItem("lncrawl_token");
}

function showAuth() {
  $("#auth").classList.remove("hidden");
}

function toast(message, isError = false) {
  const node = $("#toast");
  node.textContent = message || "";
  node.classList.toggle("err", isError);
  node.classList.remove("hidden");
  clearTimeout(state.toastTimer);
  state.toastTimer = setTimeout(() => node.classList.add("hidden"), 6000);
}

async function api(path, options = {}) {
  const headers = {};
  if (state.token) headers.Authorization = "Bearer " + state.token;
  if (options.body) headers["Content-Type"] = "application/json";
  const response = await fetch("/api" + path, {
    method: options.method || "GET",
    headers,
    body: options.body ? JSON.stringify(options.body) : undefined,
  });
  if (response.status === 401 || response.status === 403) {
    showAuth();
    throw new Error("Not authorized — open this page with an admin token");
  }
  if (!response.ok) {
    let message = await response.text();
    try {
      const parsed = JSON.parse(message);
      message = [parsed.error, parsed.detail].filter(Boolean).join(" — ") || message;
    } catch (error) {
      /* keep raw text */
    }
    throw new Error(message || response.statusText);
  }
  const type = response.headers.get("content-type") || "";
  return type.includes("application/json") ? response.json() : response.text();
}

function staticUrl(path) {
  const clean = String(path || "")
    .split("/")
    .map((part) => encodeURIComponent(part))
    .join("/");
  return `/static/${clean}?token=${encodeURIComponent(state.token || "")}`;
}

/* ------------------------------------------------------------------ routing */
function parseRoute() {
  const parts = location.pathname.replace(/^\/read\/?/, "").split("/").filter(Boolean);
  state.slug = decodeURIComponent(parts[0] || "");
  state.serial = Number(parts[1] || 0) || 0;
}

function chapterUrl(serial) {
  return `/read/${encodeURIComponent(state.slug)}/${serial}`;
}

function currentIndex() {
  return state.chapters.findIndex((item) => item.serial === state.serial);
}

function currentChapter() {
  return state.chapters.find((item) => item.serial === state.serial) || null;
}

function updateNav() {
  const index = currentIndex();
  $("#prev").disabled = index <= 0;
  $("#next").disabled = index < 0 || index + 1 >= state.chapters.length;
}

/* ----------------------------------------------------------------- language */
// English is fixed in the UI; loadCoverage and the job calls below still send
// state.language so the API remains ready for future targets.

/* ------------------------------------------------------------------- library */
async function loadLibrary() {
  $("#chapter-sidebar").classList.add("hidden");
  $("#chapter-panel").classList.add("hidden");
  $(".audio-bar").classList.add("hidden");
  $("#jobs-toggle").classList.add("hidden");
  $("#drawer-toggle").classList.add("hidden");
  $("#library").classList.remove("hidden");
  $("#novel-title").textContent = "Reader";

  const box = $("#library-list");
  try {
    const page = await api("/novels?limit=100");
    const items = page.items || [];
    if (!items.length) {
      box.replaceChildren(el("p", null, "No novels in this library yet."));
      return;
    }
    box.replaceChildren(
      ...items.map((novel) => {
        const link = el("a", null, novel.title);
        link.href = `/read/${encodeURIComponent(novel.slug || novel.id)}`;
        const meta = [
          novel.authors || "",
          novel.language || "",
          novel.chapter_count ? `${fmt(novel.chapter_count)} chapters` : "",
        ]
          .filter(Boolean)
          .join(" · ");
        return el("div", "library-item", link, el("span", "muted small", meta));
      })
    );
  } catch (error) {
    box.replaceChildren(el("p", "warnbox", error.message));
  }
}

/* ------------------------------------------------------------------- coverage */
async function loadCoverage() {
  const seq = ++state.coverageSeq;
  const data = await api(
    `/assist/coverage?novel_id=${encodeURIComponent(state.slug)}` +
      `&language=${encodeURIComponent(state.language)}`
  );
  if (seq !== state.coverageSeq) return false;
  state.coverage = data;
  state.chapters = data.chapters || [];
  state.novel = {
    id: data.novel_id,
    title: data.novel_title,
    language: data.novel_language,
  };
  document.title = `${data.novel_title} · Reader`;
  $("#novel-title").textContent = data.novel_title;
  const total = data.totals || {};
  $("#chapter-count").textContent =
    `${fmt(state.chapters.length)} chapters · ${fmt(total.ready)} ready · ${fmt(total.missing)} missing`;
  return true;
}

function chapterBadge(kind, label, title) {
  const node = el("span", `badge ${kind}`, label);
  node.title = title;
  return node;
}

function renderChapterList() {
  const filter = ($("#chapter-filter").value || "").trim().toLowerCase();
  const list = $("#chapter-list");
  const fragment = document.createDocumentFragment();
  for (const item of state.chapters) {
    const label = `Chapter ${item.serial}${item.title ? " · " + item.title : ""}`;
    if (filter && !label.toLowerCase().includes(filter)) continue;
    const badges = [];
    if (item.translated) badges.push(chapterBadge("t", "T", "Translated"));
    if (item.summaries && item.summaries.length) {
      badges.push(chapterBadge("s", "S", "Summarized: " + item.summaries.join(", ")));
    }
    if (item.narrations && item.narrations.length) {
      badges.push(chapterBadge("a", "A", "Narrated: " + item.narrations.join(", ")));
    }
    const link = el(
      "a",
      null,
      el("span", "ch-serial", item.serial),
      el("span", "ch-title", item.title || "Untitled"),
      ...badges
    );
    link.href = chapterUrl(item.serial);
    link.onclick = (event) => {
      event.preventDefault();
      openChapter(item.serial);
    };
    const row = el("li", item.serial === state.serial ? "active" : null, link);
    fragment.append(row);
  }
  list.replaceChildren(fragment);
}

/* -------------------------------------------------------------------- chapter */
function clearSummary(message = "Loading summary…") {
  $("#summary-tabs").replaceChildren();
  $("#summary-body").replaceChildren(el("p", "muted", message));
}

function summaryEmptyMessage() {
  return (
    state.summaryError ||
    `No ${TARGET_LABEL} summary for this chapter yet. ` +
      "Press Summarize in the toolbar to queue one."
  );
}

async function loadChapter() {
  const item = currentChapter();
  if (!item) {
    state.chapter = null;
    state.summarySeq += 1;
    state.summaryError = "";
    state.summaries = [];
    state.narrations = [];
    clearSummary("No chapter selected.");
    renderAudioBar();
    updateNav();
    $("#chapter-title").textContent = "Chapter not found";
    $("#chapter-meta").textContent = "";
    $("#chapter-content").replaceChildren(el("p", "warnbox", "This chapter is not in the novel."));
    updateActionState();
    return;
  }

  state.chapter = item;
  state.summarySeq += 1;
  state.summaryCache.clear();
  state.summaryError = "";
  state.summaries = [];
  state.summaryId = null;
  state.summaryContent = null;
  state.narrations = [];
  clearSummary();
  renderAudioBar();
  updateActionState();

  $("#chapter-title").textContent = item.title || `Chapter ${item.serial}`;
  $("#chapter-meta").textContent = "Loading chapter…";
  $("#chapter-content").replaceChildren();
  $("#chapter-notice").replaceChildren();
  updateNav();

  await loadChapterData(item);
}

async function loadChapterData(item) {
  const results = await Promise.allSettled([
    loadContent(item),
    loadSummaries(item),
    loadNarrations(item),
  ]);
  const failure = results.find((result) => result.status === "rejected");
  if (failure) toast(failure.reason.message, true);
}

async function loadContent(item) {
  let data = null;
  let warning = "";

  try {
    if (item.translated) {
      data = await api(
        `/chapter/${item.id}/read?language=${encodeURIComponent(state.language)}` +
          `&auto_fetch=false`
      );
    } else if (item.native) {
      data = await api(`/chapter/${item.id}/read?auto_fetch=false`);
    } else {
      warning =
        `No ${TARGET_LABEL} translation for this chapter yet. ` +
        `Press Translate, then reload when the job finishes.`;
    }
  } catch (error) {
    warning = error.message;
  }

  if (state.chapter !== item) return;

  if (!data || !data.content) {
    $("#chapter-content").replaceChildren();
    $("#chapter-notice").replaceChildren(
      el("div", "warnbox", warning || "No content available.")
    );
    $("#chapter-meta").textContent = `Chapter ${item.serial}`;
    return;
  }

  const chapter = data.chapter || {};
  const title = chapter.title || item.title;
  $("#chapter-title").textContent = title;
  const bits = [`Chapter ${item.serial}`];
  if (data.word_count) bits.push(`${fmt(data.word_count)} words`);
  if (data.language) bits.push(data.language);
  if (data.translation_engine) bits.push(`translated by ${data.translation_engine}`);
  $("#chapter-meta").textContent = bits.join(" · ");
  $("#chapter-notice").replaceChildren();
  $("#chapter-content").innerHTML = data.content;
}

/* ------------------------------------------------------------------ summaries */
function summaryProfiles() {
  return [...new Set(state.summaries.map((row) => row.profile))];
}

function summaryRow() {
  return state.summaries.find((row) => row.profile === state.activeProfile) || null;
}

function summaryVisible() {
  return (
    $("#drawer").classList.contains("open") &&
    !$("#summary-pane").classList.contains("hidden")
  );
}

function renderSummaryTabs() {
  const tabs = $("#summary-tabs");
  const profiles = summaryProfiles();
  tabs.replaceChildren(
    ...profiles.map((profile) => {
      const button = el("button", profile === state.activeProfile ? "active" : null, profile);
      button.onclick = () => {
        state.activeProfile = profile;
        renderSummaryTabs();
        showSummary();
      };
      return button;
    })
  );
  if (!profiles.length) {
    state.summaryId = null;
    state.summaryContent = null;
    $("#summary-body").replaceChildren(el("p", null, summaryEmptyMessage()));
  }
}

async function loadSummaries(item) {
  let rows;
  try {
    rows = await api(
      `/assist/summaries/chapter/${item.id}?language=${encodeURIComponent(state.language)}`
    );
  } catch (error) {
    if (state.chapter === item) {
      state.summaryError = error.message;
      $("#summary-tabs").replaceChildren();
      $("#summary-body").replaceChildren(el("p", "warnbox", error.message));
    }
    throw error;
  }
  if (state.chapter !== item) return;
  state.summaryError = "";
  state.summaries = (rows || []).filter((row) => row.is_available);
  const profiles = summaryProfiles();
  if (!profiles.includes(state.activeProfile)) {
    state.activeProfile = profiles[0] || "";
  }
  renderSummaryTabs();
  if (profiles.length && summaryVisible()) showSummary();
}

async function showSummary() {
  const row = summaryRow();
  if (!row) {
    $("#summary-body").replaceChildren(el("p", null, summaryEmptyMessage()));
    return;
  }
  if (state.summaryCache.has(row.id)) {
    state.summaryId = row.id;
    state.summaryContent = state.summaryCache.get(row.id);
    renderSummary(row);
    return;
  }

  const seq = ++state.summarySeq;
  const body = $("#summary-body");
  body.replaceChildren(el("p", "muted", "Loading…"));
  try {
    const data = await api(`/assist/summary/${row.id}`);
    if (seq !== state.summarySeq) return;
    const content = data.content || "";
    state.summaryCache.set(row.id, content);
    state.summaryId = row.id;
    state.summaryContent = content;
    renderSummary(row);
  } catch (error) {
    if (seq !== state.summarySeq) return;
    body.replaceChildren(el("p", "warnbox", error.message));
  }
}

function renderSummary(row) {
  const body = $("#summary-body");
  const meta = el(
    "div",
    "summary-meta small muted",
    `${row.profile} · ${fmt(row.summary_words)} words`,
    row.model ? `· ${row.model}` : null
  );
  const narration = state.narrations.find(
    (entry) =>
      entry.narration.source === "summary" &&
      entry.narration.profile === row.profile &&
      entry.audio
  );
  const copy = el("button", null, "Copy");
  copy.onclick = () => copyText(state.summaryContent || "");
  const actions = [copy];
  if (narration) {
    const play = el("button", null, "Play MP3");
    play.onclick = () => selectAudio(`summary:${row.profile}`, true);
    actions.push(play);
  } else {
    const listen = el("button", null, "Narrate");
    listen.onclick = () => queueNarration("summary", row.profile);
    actions.push(listen);
  }
  body.replaceChildren(meta, el("div", "row", ...actions), el("pre", null, state.summaryContent || ""));
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    toast("Summary copied");
  } catch (error) {
    toast("Could not copy: " + error.message, true);
  }
}

/* -------------------------------------------------------------------- audio */
function audioKeyOf(entry) {
  const narration = entry.narration || {};
  return narration.source === "summary" ? `summary:${narration.profile}` : "full";
}

function audioRows() {
  return state.narrations.filter((entry) => entry.audio);
}

function clearAudio() {
  state.audioKey = "";
  state.audioSeq += 1;
  const audio = $("#audio");
  const idle =
    !audio.getAttribute("src") &&
    !audio.querySelector("track") &&
    !$("#audio-source").children.length;
  if (!idle) {
    audio.pause();
    audio.removeAttribute("src");
    audio.load();
    audio.querySelectorAll("track").forEach((track) => track.remove());
    $("#audio-source").replaceChildren();
    if (state.audioBlobUrl) {
      URL.revokeObjectURL(state.audioBlobUrl);
      state.audioBlobUrl = null;
    }
  }
  $("#audio-info").textContent = "No audio yet — press Listen.";
}

async function loadNarrations(item) {
  const rows = await api(
    `/assist/narrations/chapter/${item.id}?language=${encodeURIComponent(state.language)}`
  );
  if (state.chapter !== item) return;
  state.narrations = rows || [];
  renderAudioBar();
  const row = summaryRow();
  if (summaryVisible() && row && state.summaryId === row.id && state.summaryContent !== null) {
    renderSummary(row);
  }
}

function renderAudioBar() {
  const select = $("#audio-source");
  const rows = audioRows();
  if (!rows.length) {
    clearAudio();
    return;
  }
  const keys = rows.map(audioKeyOf);
  if (!keys.includes(state.audioKey)) state.audioKey = keys[0];
  select.replaceChildren(
    ...rows.map((entry) => {
      const key = audioKeyOf(entry);
      const label =
        entry.narration.source === "summary"
          ? `Summary · ${entry.narration.profile}`
          : "Full chapter";
      return new Option(label, key, false, key === state.audioKey);
    })
  );
  selectAudio(state.audioKey);
}

async function selectAudio(key, play = false) {
  const entry = audioRows().find((item) => audioKeyOf(item) === key);
  if (!entry) return;
  const audio = $("#audio");
  const url = staticUrl(entry.audio.output_file);
  const changed = state.audioKey !== key || audio.src !== new URL(url, location.href).href;
  state.audioKey = key;
  $("#audio-source").value = key;

  const narration = entry.narration;
  const label =
    narration.source === "summary" ? `summary · ${narration.profile}` : "full chapter";
  $("#audio-info").textContent =
    `${label} · ${Math.round((narration.duration || 0) / 60)} min · ${narration.voice}`;
  audio.playbackRate = Number($("#audio-speed").value) || 1;

  if (changed) {
    audio.src = url;
    await loadSubtitle(entry);
  } else if (entry.srt && !audio.querySelector("track")) {
    await loadSubtitle(entry);
  }
  if (play) {
    audio.play().catch((error) => toast(error.message, true));
  }
}

async function loadSubtitle(entry) {
  const seq = ++state.audioSeq;
  const audio = $("#audio");
  audio.querySelectorAll("track").forEach((track) => track.remove());
  if (state.audioBlobUrl) {
    URL.revokeObjectURL(state.audioBlobUrl);
    state.audioBlobUrl = null;
  }
  if (!entry.srt || !entry.srt.output_file) return;
  try {
    const response = await fetch(staticUrl(entry.srt.output_file));
    if (seq !== state.audioSeq) return;
    if (!response.ok) return;
    const srt = await response.text();
    if (seq !== state.audioSeq) return;
    const vtt =
      "WEBVTT\n\n" +
      srt.replace(/\r/g, "").replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, "$1.$2");
    const blobUrl = URL.createObjectURL(new Blob([vtt], { type: "text/vtt" }));
    if (seq !== state.audioSeq) {
      URL.revokeObjectURL(blobUrl);
      return;
    }
    state.audioBlobUrl = blobUrl;
    const track = document.createElement("track");
    track.kind = "subtitles";
    track.label = "Subtitles";
    track.srclang = entry.narration.language || "en";
    track.src = blobUrl;
    track.default = true;
    audio.append(track);
    if (audio.textTracks && audio.textTracks[0]) audio.textTracks[0].mode = "showing";
  } catch (error) {
    /* subtitles are optional */
  }
}

/* ---------------------------------------------------------------------- jobs */
function jobsVisible() {
  return (
    $("#drawer").classList.contains("open") &&
    !$("#jobs-pane").classList.contains("hidden")
  );
}

function openDrawer(tab) {
  $("#drawer").classList.add("open");
  return showDrawerTab(tab || "summary");
}

function closeDrawer() {
  $("#drawer").classList.remove("open");
}

async function showDrawerTab(tab) {
  const jobs = tab === "jobs";
  $("#tab-summary").classList.toggle("active", !jobs);
  $("#tab-jobs").classList.toggle("active", jobs);
  $("#summary-pane").classList.toggle("hidden", jobs);
  $("#jobs-pane").classList.toggle("hidden", !jobs);
  if (jobs) {
    await refreshJobs().catch((error) => {
      $("#jobs-list").replaceChildren(el("p", "warnbox", error.message));
    });
  } else {
    showSummary();
  }
}

function jobStatus(job) {
  const entry = STATUS[job.status] || ["unknown", "wait"];
  return { label: entry[0], kind: entry[1] };
}

function jobSerials(job) {
  const extra = job.extra || {};
  if (Array.isArray(extra.summary_failed) && extra.summary_failed.length) {
    return extra.summary_failed;
  }
  const failed = job.status === 3 || job.failed > 0 || job.error;
  if (failed && extra.chapter_serial) return [extra.chapter_serial];
  if (failed && Array.isArray(extra.chapter_ids)) {
    return extra.chapter_ids
      .map((id) => state.chapters.find((item) => item.id === id))
      .filter(Boolean)
      .map((item) => item.serial);
  }
  return [];
}

function canRetry(job) {
  return job.status === 3 || job.failed > 0 || Boolean(job.error);
}

function hasChildren(job) {
  const ids = (job.extra && job.extra.chapter_ids) || [];
  return ids.length > 1 || job.total > 1;
}

async function refreshJobs() {
  if (!state.novel) return;
  const page = await api("/jobs?limit=100");
  state.jobs = (page.items || []).filter(
    (job) => job.extra && job.extra.novel_id === state.novel.id
  );
  renderJobs();
  for (const id of state.expanded) {
    loadChildren(id).catch(() => {});
  }
}

function renderJobs() {
  const box = $("#jobs-list");
  if (!state.jobs.length) {
    box.replaceChildren(el("p", "muted", "No jobs for this novel yet."));
    return;
  }
  box.replaceChildren(...state.jobs.map((job) => jobCard(job, false)));
}

function jobCard(job, isChild) {
  const status = jobStatus(job);
  const title = isChild ? job.job_title.replace(/^.*?Chapter /, "Chapter ") : job.job_title;
  const progress = `${fmt(job.done)}/${fmt(job.total)}${job.failed ? ` · ${fmt(job.failed)} failed` : ""}`;
  const card = el(
    "div",
    "job",
    el(
      "div",
      "job-head",
      el("span", `pill ${status.kind}`, status.label),
      el("span", "job-title", title),
      el("span", "muted small", progress)
    )
  );
  card.dataset.jobId = job.id;

  const serials = jobSerials(job);
  if (serials.length) {
    card.append(el("div", "job-error", `Failed chapter(s): ${serials.join(", ")}`));
  }
  if (job.error) card.append(el("div", "job-error", job.error));

  const actions = [];
  if (!isChild && hasChildren(job)) {
    const toggle = el("button", null, state.expanded.has(job.id) ? "Hide chapters" : "Chapters");
    toggle.onclick = () => toggleChildren(job.id, toggle).catch((error) => toast(error.message, true));
    actions.push(toggle);
  }
  if (canRetry(job)) {
    const retry = el("button", null, "Retry");
    retry.onclick = () => retryJob(job, retry);
    actions.push(retry);
  }
  if (actions.length) card.append(el("div", "job-actions", ...actions));

  if (!isChild && state.expanded.has(job.id)) {
    const childBox = el("div", "job-children");
    childBox.dataset.children = job.id;
    const cached = state.children.get(job.id);
    childBox.append(
      ...(cached
        ? cached.length
          ? cached.map((child) => jobCard(child, true))
          : [el("p", "muted small", "No per-chapter jobs.")]
        : [el("p", "muted small", "Loading chapters…")])
    );
    card.append(childBox);
  }
  return card;
}

async function toggleChildren(jobId, button) {
  if (state.expanded.has(jobId)) {
    state.expanded.delete(jobId);
    button.textContent = "Chapters";
    renderJobs();
    return;
  }
  state.expanded.add(jobId);
  button.textContent = "Hide chapters";
  renderJobs();
  await loadChildren(jobId);
}

async function loadChildren(jobId) {
  const page = await api(`/jobs?parent_job_id=${encodeURIComponent(jobId)}&limit=100`);
  state.children.set(jobId, page.items || []);
  const box = document.querySelector(`[data-children="${jobId}"]`);
  if (!box) return;
  const children = page.items || [];
  box.replaceChildren(
    ...(children.length
      ? children.map((child) => jobCard(child, true))
      : [el("p", "muted small", "No per-chapter jobs.")])
  );
}

async function retryJob(job, button) {
  button.disabled = true;
  try {
    const created = await api(`/job/${job.id}/replay`, { method: "POST" });
    toast(`Retry queued: ${created.job_title || created.id}`);
    await refreshJobs();
    trackJob(created.id);
  } catch (error) {
    toast(error.message, true);
  } finally {
    button.disabled = false;
  }
}

function trackJob(jobId) {
  clearInterval(state.trackTimer);
  const started = Date.now();
  state.trackTimer = setInterval(async () => {
    if (Date.now() - started > 300000) {
      clearInterval(state.trackTimer);
      return;
    }
    try {
      const job = await api(`/job/${jobId}`);
      if (!job.is_done) return;
      clearInterval(state.trackTimer);
      toast(`${job.job_title || "Job"} ${job.failed ? "finished with failures" : "finished"}`);
      await refreshAfterJob();
    } catch (error) {
      clearInterval(state.trackTimer);
      toast(error.message, true);
    }
  }, 2500);
}

async function refreshAfterJob() {
  await loadCoverage();
  renderChapterList();
  renderProfileSelect();
  const item = currentChapter();
  if (!item) {
    await loadChapter();
  } else {
    // Refresh this chapter in place: blanking the content or resetting the
    // audio bar here would interrupt someone listening while a job finishes.
    state.chapter = item;
    state.summarySeq += 1;
    state.summaryCache.clear();
    state.summaryId = null;
    state.summaryContent = null;
    state.summaryError = "";
    updateNav();
    updateActionState();
    await loadChapterData(item);
  }
  if (jobsVisible()) await refreshJobs();
}

/* ------------------------------------------------------------------- actions */
function currentChapterId() {
  return state.chapter ? state.chapter.id : null;
}

function queueJob(path, body, label) {
  const chapterId = currentChapterId();
  if (!chapterId) return;
  api(path, { method: "POST", body })
    .then(async (job) => {
      toast(`${label}: ${job.job_title || job.id}`);
      await openDrawer("jobs");
      trackJob(job.id);
    })
    .catch((error) => toast(error.message, true));
}

function queueTranslation() {
  queueJob(
    "/job/create/translate-chapters",
    { chapters: [currentChapterId()], language: state.language },
    "Translation queued"
  );
}

function queueSummary() {
  const profile = $("#profile-select").value || state.activeProfile || "brief";
  queueJob(
    "/job/create/summarize",
    {
      chapters: [currentChapterId()],
      profiles: [profile],
      target_language: state.language,
      chapters_per_request: 1,
      redo: false,
    },
    "Summary queued"
  );
}

function queueNarration(source, profileOverride) {
  const profile =
    profileOverride || $("#profile-select").value || state.activeProfile || "brief";
  queueJob(
    "/job/create/narrate",
    {
      chapters: [currentChapterId()],
      sources: [source === "summary" ? "summary" : "full"],
      profiles: source === "summary" ? [profile] : [],
      target_language: state.language,
      voice: $("#voice").value.trim() || null,
    },
    "Audio queued"
  );
}

/* --------------------------------------------------------------------- chrome */
function openChapter(serial, push = true) {
  const item = state.chapters.find((chapter) => chapter.serial === serial);
  if (!item || serial === state.serial) return;
  state.serial = serial;
  if (push) history.pushState({ serial }, "", chapterUrl(serial));
  renderChapterList();
  loadChapter().catch((error) => toast(error.message, true));
  const row = document.querySelector("#chapter-list li.active");
  if (row) row.scrollIntoView({ block: "nearest" });
}

function observeHeights() {
  const observe = (selector, property) => {
    const node = document.querySelector(selector);
    const sync = () => {
      // offsetHeight rounds down; the fractional height keeps the fixed drawer
      // exactly below the header instead of a fraction of a pixel under it.
      const height = node.getBoundingClientRect().height;
      document.documentElement.style.setProperty(property, `${height.toFixed(2)}px`);
    };
    sync();
    if ("ResizeObserver" in window) new ResizeObserver(sync).observe(node);
    else window.addEventListener("resize", sync);
  };
  observe(".topbar", "--topbar-height");
  observe(".audio-bar", "--audio-bar-height");
}

function wireChrome() {
  $("#prev").onclick = () => {
    const index = currentIndex();
    if (index > 0) openChapter(state.chapters[index - 1].serial);
  };
  $("#next").onclick = () => {
    const index = currentIndex();
    if (index >= 0 && index + 1 < state.chapters.length) {
      openChapter(state.chapters[index + 1].serial);
    }
  };
  $("#chapter-filter").oninput = () => renderChapterList();
  $("#drawer-toggle").onclick = () => {
    if ($("#drawer").classList.contains("open")) closeDrawer();
    else openDrawer("summary");
  };
  $("#jobs-toggle").onclick = () => {
    if (jobsVisible()) closeDrawer();
    else openDrawer("jobs");
  };
  $("#drawer-close").onclick = closeDrawer;
  $("#tab-summary").onclick = () => showDrawerTab("summary");
  $("#tab-jobs").onclick = () => showDrawerTab("jobs");
  $("#act-translate").onclick = queueTranslation;
  $("#act-summarize").onclick = queueSummary;
  $("#act-listen").onclick = () => queueNarration("full");
  $("#audio-play").onclick = () => {
    const audio = $("#audio");
    if (!audio.getAttribute("src")) return toast("No audio loaded", true);
    audio.play().catch((error) => toast(error.message, true));
  };
  $("#audio-speed").onchange = () => {
    $("#audio").playbackRate = Number($("#audio-speed").value) || 1;
  };
  $("#audio-source").onchange = () => selectAudio($("#audio-source").value);
  window.addEventListener("popstate", () => {
    parseRoute();
    if (state.slug && state.serial) {
      renderChapterList();
      loadChapter().catch((error) => toast(error.message, true));
    }
  });
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) {
      clearInterval(state.jobsTimer);
    } else if (state.slug) {
      startJobsPolling();
    }
  });
}

function startJobsPolling() {
  clearInterval(state.jobsTimer);
  state.jobsTimer = setInterval(() => {
    if (jobsVisible()) refreshJobs().catch(() => {});
  }, 6000);
}

function renderProfileSelect() {
  const select = $("#profile-select");
  const profiles =
    (state.coverage && state.coverage.profiles) ||
    [...new Set(state.summaries.map((row) => row.profile))];
  const list = profiles.length ? profiles : ["brief", "detailed"];
  const current = select.value || "detailed";
  select.replaceChildren(...list.map((name) => new Option(name, name, false, name === current)));
  if (!select.value) select.value = list[0];
}

function updateActionState() {
  const item = currentChapter();
  const novelLanguage = state.novel && state.novel.language;
  const sameLanguage = Boolean(novelLanguage) && base(novelLanguage) === base(state.language);
  for (const id of ["#act-translate", "#act-summarize", "#act-listen"]) {
    $(id).disabled = !item;
  }
  $("#act-translate").disabled = !item || sameLanguage;
  $("#act-translate").title = sameLanguage
    ? "The novel is already in English"
    : "Translate this chapter";
  const ready = item && item.ready;
  $("#action-info").textContent = item
    ? ready
      ? ""
      : `Not translated to ${TARGET_LABEL} yet — Summarize and Listen will refuse until it is.`
    : "";
}

async function refreshCoverage() {
  const language = state.language;
  try {
    const serial = state.serial;
    await loadCoverage();
    if (state.language !== language) return;
    renderChapterList();
    renderProfileSelect();
    if (!state.chapters.length) {
      state.serial = 0;
      await loadChapter();
      $("#chapter-title").textContent = "No chapters";
      return;
    }
    if (!state.chapters.some((item) => item.serial === serial)) {
      state.serial = state.chapters[0].serial;
      history.replaceState(null, "", chapterUrl(state.serial));
    }
    await loadChapter();
  } catch (error) {
    toast(error.message, true);
  }
}

/* ---------------------------------------------------------------------- boot */
async function boot() {
  state.token = readToken();
  if (!state.token) showAuth();
  observeHeights();
  wireChrome();
  parseRoute();

  if (!state.slug) {
    await loadLibrary();
    return;
  }

  try {
    await loadCoverage();
  } catch (error) {
    const unauthorized = !state.token || /not authorized/i.test(error.message);
    $("#chapter-title").textContent = unauthorized ? "Sign in to read" : "Novel not found";
    $("#chapter-meta").textContent = "";
    $("#chapter-notice").replaceChildren(el("div", "warnbox", error.message));
    return;
  }

  if (!state.chapters.length) {
    $("#chapter-title").textContent = "No chapters";
    $("#chapter-meta").textContent = "";
    updateActionState();
    return;
  }

  if (!state.serial) {
    state.serial = state.chapters[0].serial;
    history.replaceState(null, "", chapterUrl(state.serial));
  }

  renderChapterList();
  renderProfileSelect();
  startJobsPolling();
  await loadChapter();
}

boot().catch((error) => {
  $("#chapter-title").textContent = "Reader failed to load";
  $("#chapter-notice").replaceChildren(el("div", "warnbox", error.message));
});
