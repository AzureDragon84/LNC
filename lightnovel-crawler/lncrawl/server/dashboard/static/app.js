/* Translation & audio dashboard. Plain DOM, no build step. */
"use strict";

// English is the only target exposed by this UI. The API keeps accepting
// language/target_language so other targets can be enabled later.
const TARGET_LANGUAGE = "en";
const TARGET_LABEL = "English";

// English-only reads. Keep the language explicit on every chapter assist call.
function chapterAssistPath(kind, chapterId) {
  return `/assist/${kind}/chapter/${chapterId}?language=${encodeURIComponent(TARGET_LANGUAGE)}`;
}

const state = {
  token: null,
  novels: [],
  chapters: new Map(),
  profiles: [],
  models: [],
  modelDefaults: {},
  selectedModels: {},
  keyProjects: {},
  coverage: new Map(),
  coverageTimers: new Map(),
  estimateTimer: null,
  lastEstimate: null,
  ledger: null,
  browse: { offset: 0, limit: 20, total: 0 },
  jobsTimer: null,
  ledgerTimer: null,
};

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));
const nf = new Intl.NumberFormat();

function el(tag, className, ...children) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  for (const child of children) {
    if (child == null) continue;
    node.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return node;
}

function field(label, input) {
  const wrap = el("label", null, label);
  wrap.append(input);
  return wrap;
}

function input(value, oninput, type = "text") {
  const node = document.createElement("input");
  node.type = type;
  node.value = value ?? "";
  if (oninput) node.oninput = () => oninput(node.value);
  return node;
}

function fmt(value) {
  return nf.format(Number(value || 0));
}

function fmtTokens(value) {
  const number = Number(value || 0);
  if (number >= 1_000_000) return `${(number / 1_000_000).toFixed(1)}M`;
  if (number >= 1_000) return `${(number / 1_000).toFixed(1)}k`;
  return fmt(number);
}

function fmtEta(seconds) {
  const total = Number(seconds || 0);
  if (!total) return "—";
  if (total < 60) return `${total}s`;
  if (total < 3600) return `${Math.round(total / 60)} min`;
  return `${(total / 3600).toFixed(1)} h`;
}

function fmtTime(ms) {
  const date = new Date(Number(ms || 0));
  return date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

function setMsg(selector, message, isError = false) {
  const node = $(selector);
  if (!node) return;
  node.textContent = message || "";
  node.style.color = isError ? "#f87171" : "";
}

function card(label, value, note) {
  return el(
    "div",
    "card",
    el("span", "card-label", label),
    el("strong", "card-value", value),
    note ? el("span", "card-note muted", note) : null
  );
}

function meter(used, cap) {
  const percent = cap ? Math.min(100, (100 * Number(used || 0)) / Number(cap)) : 0;
  const bar = el("div", "meter", el("div"));
  bar.firstChild.style.width = percent + "%";
  return el("div", "meter-wrap", bar, el("span", "small muted", `${fmt(used)} / ${fmt(cap)}`));
}

function readToken() {
  const hash = new URLSearchParams(location.hash.replace(/^#/, ""));
  const token = hash.get("token");
  if (token) {
    localStorage.setItem("lncrawl_token", token);
    return token;
  }
  return localStorage.getItem("lncrawl_token");
}

function showAuth() {
  $("#auth").classList.remove("hidden");
}

async function api(path, options = {}) {
  const response = await fetch("/api" + path, {
    method: options.method || "GET",
    headers: {
      Authorization: "Bearer " + state.token,
      ...(options.body ? { "Content-Type": "application/json" } : {}),
    },
    body: options.body ? JSON.stringify(options.body) : undefined,
  });
  if (response.status === 401 || response.status === 403) {
    showAuth();
    throw new Error("Not authorized");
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

async function download(path, fallback) {
  const response = await fetch("/api" + path, {
    headers: { Authorization: "Bearer " + state.token },
  });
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
  const blob = await response.blob();
  const disposition = response.headers.get("content-disposition") || "";
  const match = /filename="?([^";]+)"?/.exec(disposition);
  const name = match ? match[1] : fallback;
  const url = URL.createObjectURL(blob);
  const link = el("a");
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

function activateTab(name) {
  $$("#tabs button").forEach((button) =>
    button.classList.toggle("active", button.dataset.tab === name)
  );
  $$(".tab").forEach((section) =>
    section.classList.toggle("active", section.id === "tab-" + name)
  );
}

/* ------------------------------------------------------------------ tabs */
$$("#tabs button").forEach((button) => {
  button.onclick = () => activateTab(button.dataset.tab);
});

/* --------------------------------------------------------------- provider */
async function loadStatus() {
  const status = await api("/admin/llm/status");
  const badge = $("#badge");
  badge.textContent =
    status.provider === "fake" ? "FAKE backend — plumbing only" : "Gemini pool";
  badge.classList.toggle("warn", status.provider === "fake");
  return status;
}

/* ----------------------------------------------------------------- models */
function fillModelSelect(select, preferred) {
  if (!select) return;
  const current = preferred || select.value;
  select.replaceChildren(
    ...state.models.map(
      (model) =>
        new Option(
          `${model.label} · ${model.safe.rpm} RPM / ${model.safe.rpd} RPD`,
          model.id,
          false,
          model.id === current
        )
    )
  );
  if (!select.value && state.models[0]) select.value = state.models[0].id;
}

async function loadModels() {
  const data = await api("/admin/llm/models");
  state.models = data.models || [];
  state.modelDefaults = data.defaults || {};
  state.selectedModels = data.selected || {};
  fillModelSelect($("#tr-model"), state.selectedModels.translate || state.modelDefaults.translate);
  fillModelSelect($("#sm-model"), state.selectedModels.summary || state.modelDefaults.summary);
  fillModelSelect($("#calc-model"), state.selectedModels.translate || state.modelDefaults.translate);
}

/* ----------------------------------------------------------------- novels */
function currentNovel(select) {
  return (
    (select && select.value) ||
    localStorage.getItem("lncrawl_novel") ||
    (state.novels[0] && state.novels[0].id) ||
    ""
  );
}

function syncNovel(novelId) {
  localStorage.setItem("lncrawl_novel", novelId);
  $$(".novel").forEach((select) => {
    if (Array.from(select.options).some((option) => option.value === novelId)) {
      select.value = novelId;
    }
  });
}

function onNovelChange() {
  ["tr", "sm", "au"].forEach(scheduleCoverage);
  scheduleSummaryBatch();
  loadBrowse(true).catch((error) => setMsg("#br-info", error.message, true));
}

async function loadNovels() {
  const data = await api("/novels?limit=100");
  state.novels = data.items || [];
  $$(".novel").forEach((select) => {
    const current = currentNovel(select);
    select.replaceChildren(
      ...state.novels.map(
        (novel) =>
          new Option(
            `${novel.title} (${novel.chapter_count})`,
            novel.id,
            false,
            novel.id === current
          )
      )
    );
    if (!select.value && state.novels[0]) select.value = state.novels[0].id;
    select.onchange = () => {
      syncNovel(select.value);
      onNovelChange();
    };
  });
  if (localStorage.getItem("lncrawl_novel")) syncNovel(localStorage.getItem("lncrawl_novel"));
}

async function chaptersOf(novelId) {
  if (state.chapters.has(novelId)) return state.chapters.get(novelId);
  const toc = await api(`/novel/${novelId}/toc`);
  state.chapters.set(novelId, toc.chapters || []);
  return toc.chapters || [];
}

async function rangeOf(select, fromSelector, toSelector, max = 60) {
  const novelId = currentNovel(select);
  if (!novelId) throw new Error("Pick a novel first");
  const chapters = await chaptersOf(novelId);
  const from = Number($(fromSelector).value || 1);
  const to = Number($(toSelector).value || from);
  const picked = chapters.filter((chapter) => chapter.serial >= from && chapter.serial <= to);
  if (!picked.length) throw new Error("No chapters in that range");
  if (picked.length > max) throw new Error(`Keep the range to ${max} chapters per request`);
  return {
    novelId,
    chapters: picked,
    ids: picked.map((chapter) => chapter.id),
    serials: picked.map((chapter) => chapter.serial),
    from,
    to,
  };
}

async function chapterOf(select, serial) {
  const chapters = await chaptersOf(currentNovel(select));
  const chapter = chapters.find((item) => item.serial === Number(serial));
  if (!chapter) throw new Error("Chapter not found in this novel");
  return chapter;
}

/* ------------------------------------------------------------------- keys */
function renderProjectWarnings(target) {
  const node = $(target);
  if (!node) return;
  const shared = Object.entries(state.keyProjects).filter(([, names]) => names.length > 1);
  const messages = [];
  for (const [project, names] of shared) {
    messages.push(`${project} holds ${names.length} keys; they share one quota.`);
  }
  node.replaceChildren(
    ...messages.map((message) => el("p", "warnbox", message))
  );
}

async function loadKeys() {
  const data = await api("/admin/llm/keys");
  state.keyProjects = data.projects || {};
  const box = $("#keys");
  const warnings = [];
  const shared = Object.entries(state.keyProjects).filter(([, names]) => names.length > 1);
  for (const [project, names] of shared) {
    warnings.push(`${project} holds ${names.length} keys; keys in one GCP project share one quota.`);
  }
  if (!data.keys.length) {
    warnings.push("No keys yet. Paste them above.");
  }
  const table = el("table");
  table.append(
    el(
      "tr",
      null,
      el("th", null, "Name"),
      el("th", null, "Project"),
      el("th", null, "Key"),
      el("th", null, "")
    )
  );
  for (const key of data.keys) {
    const testResult = el("span", "muted");
    const test = el("button", null, "Test");
    test.onclick = async () => {
      test.disabled = true;
      testResult.textContent = "testing…";
      try {
        const result = await api("/admin/llm/test", { method: "POST", body: { name: key.name } });
        testResult.textContent = result.ok
          ? `OK · ${result.model}${result.fake ? " (fake)" : ""}`
          : `Failed: ${result.error}`;
        testResult.style.color = result.ok ? "#4ade80" : "#f87171";
      } catch (error) {
        testResult.textContent = error.message;
        testResult.style.color = "#f87171";
      } finally {
        test.disabled = false;
      }
    };
    const remove = el("button", "danger", "Delete");
    remove.onclick = async () => {
      if (!confirm(`Remove key ${key.name}?`)) return;
      await api(`/admin/llm/keys/${encodeURIComponent(key.name)}`, { method: "DELETE" });
      await loadKeys();
      await loadPool();
      await loadCapacity();
    };
    table.append(
      el(
        "tr",
        null,
        el("td", null, key.name),
        el("td", null, key.project),
        el("td", null, key.key),
        el("td", null, el("div", "row", test, remove, testResult))
      )
    );
  }
  box.replaceChildren(
    ...warnings.map((message) => el("p", "warnbox", message)),
    data.keys.length ? table : el("p", "muted", "No keys yet.")
  );
  renderProjectWarnings("#capacity-warn");
}

async function addKeys() {
  const button = $("#key-add");
  button.disabled = true;
  try {
    const result = await api("/admin/llm/keys", {
      method: "POST",
      body: { text: $("#key-text").value },
    });
    setMsg(
      "#key-result",
      `Added ${result.added.length} · duplicates ${result.duplicates} · invalid ${result.invalid} · total ${result.total}`
    );
    $("#key-text").value = "";
    await loadKeys();
    await loadPool();
    await loadCapacity();
  } catch (error) {
    setMsg("#key-result", error.message, true);
  } finally {
    button.disabled = false;
  }
}

async function loadPool() {
  const data = await api("/admin/llm/pool");
  const box = $("#pool");
  if (!data.units.length) {
    box.replaceChildren(
      el(
        "p",
        "muted",
        data.provider === "fake"
          ? "Fake provider: quotas are bypassed."
          : "No projects yet. Add a key above."
      )
    );
    return;
  }
  const table = el("table");
  table.append(
    el(
      "tr",
      null,
      el("th", null, "Project"),
      el("th", null, "Keys"),
      el("th", null, "Task"),
      el("th", null, "Today"),
      el("th", null, "Last minute"),
      el("th", null, "Cooldown")
    )
  );
  for (const unit of data.units) {
    for (const task of Object.keys(unit.tasks)) {
      const usage = unit.tasks[task];
      table.append(
        el(
          "tr",
          null,
          el("td", null, unit.project),
          el("td", null, unit.keys.map((key) => key.name).join(", ")),
          el("td", null, `${task} · ${usage.model}`),
          el("td", null, `${fmt(usage.used_today)}/${fmt(usage.rpd)} req`),
          el(
            "td",
            null,
            `${fmt(usage.requests_last_minute)}/${fmt(usage.rpm)} req · ` +
              `${fmtTokens(usage.tokens_last_minute)}/${fmtTokens(usage.tpm)} tok`
          ),
          el("td", null, usage.cooldown_seconds ? `${usage.cooldown_seconds}s` : "—")
        )
      );
    }
  }
  box.replaceChildren(table);
}

async function loadCapacity() {
  let pool;
  let ledger;
  try {
    [pool, ledger] = await Promise.all([
      api("/admin/llm/pool"),
      api("/admin/llm/ledger?window=day"),
    ]);
  } catch (error) {
    $("#capacity").replaceChildren(el("p", "warnbox", error.message));
    return;
  }
  const limits = pool.limits || {};
  const aggregate = ledger.aggregate || {};
  const projects = (pool.units || []).length || aggregate.projects || 0;
  const translate = limits.translate || {};
  const summary = limits.summary || {};
  const cards = [
    card("Projects", fmt(projects), "distinct GCP projects"),
    card(
      "Translate model",
      translate.model || "—",
      `${translate.rpm || 0} RPM · ${fmtTokens(translate.tpm)} TPM · ${translate.rpd || 0} RPD per project`
    ),
    card(
      "Summary model",
      summary.model || "—",
      `${summary.rpm || 0} RPM · ${fmtTokens(summary.tpm)} TPM · ${summary.rpd || 0} RPD per project`
    ),
    card("RPM cap sum", fmt(aggregate.rpm && aggregate.rpm.cap), "sum of per-project caps"),
    card("RPD cap sum", fmt(aggregate.rpd && aggregate.rpd.cap), "sum of per-project caps"),
    card(
      "TPM",
      `${fmtTokens(translate.tpm || summary.tpm)} each`,
      "per project; never pooled"
    ),
  ];
  $("#capacity").replaceChildren(el("div", "cards", ...cards));
  const warnings = [];
  for (const [project, names] of Object.entries(state.keyProjects || {})) {
    if (names.length > 1) {
      warnings.push(`${project} holds ${names.length} keys; they share one quota.`);
    }
  }
  if (!projects) {
    warnings.push(
      pool.provider === "fake"
        ? "Fake provider: key and quota checks are bypassed."
        : "No distinct projects yet, so no quota is available."
    );
  }
  $("#capacity-warn").replaceChildren(...warnings.map((message) => el("p", "warnbox", message)));
}

/* ----------------------------------------------------------------- ledger */
function statusPill(status) {
  const value = String(status || "");
  const className = value === "ok" ? "ok" : value === "error" ? "bad" : "run";
  return el("span", "pill " + className, value || "—");
}

async function loadLedger() {
  const window = $("#led-window").value || "day";
  try {
    const data = await api(`/admin/llm/ledger?window=${encodeURIComponent(window)}`);
    state.ledger = data;
    const aggregate = data.aggregate || {};
    const tpmByProject = new Map();
    for (const row of data.buckets || []) {
      if (row.tpm) tpmByProject.set(row.project, row.tpm.cap);
    }
    const tpmCaps = [...new Set(tpmByProject.values())];
    const tpmEach = tpmCaps.length === 1 ? fmtTokens(tpmCaps[0]) : "varies";
    $("#led-meta").textContent =
      `Day ${data.day} (Pacific) · ${aggregate.projects || 0} project(s) · ` +
      `window ${data.window} · refreshed ${new Date().toLocaleTimeString()}`;
    $("#led-aggregate").replaceChildren(
      card("RPM", `${fmt(aggregate.rpm && aggregate.rpm.used)} / ${fmt(aggregate.rpm && aggregate.rpm.cap)}`, aggregate.rpm && aggregate.rpm.note),
      card("TPM / project", fmtTokens(aggregate.tpm && aggregate.tpm.used) + " total used", `${tpmEach} each; not pooled`),
      card("RPD", `${fmt(aggregate.rpd && aggregate.rpd.used)} / ${fmt(aggregate.rpd && aggregate.rpd.cap)}`, aggregate.rpd && aggregate.rpd.note),
      card("Tokens", fmtTokens(aggregate.total_tokens), "in the selected window"),
      card("Errors", fmt(aggregate.errors), "failed provider requests")
    );
    renderLedgerBuckets(data.buckets || []);
    renderRecent(data.recent || []);
  } catch (error) {
    $("#led-meta").textContent = error.message;
  }
}

function renderLedgerBuckets(buckets) {
  const box = $("#led-buckets");
  if (!buckets.length) {
    box.replaceChildren(el("p", "muted", "No quota buckets yet. Add a key to create one."));
    return;
  }
  const table = el("table");
  table.append(
    el(
      "tr",
      null,
      el("th", null, "Project"),
      el("th", null, "Model"),
      el("th", null, "RPM"),
      el("th", null, "TPM"),
      el("th", null, "RPD"),
      el("th", null, "Requests"),
      el("th", null, "Tokens"),
      el("th", null, "Errors"),
      el("th", null, "p95")
    )
  );
  for (const row of buckets) {
    table.append(
      el(
        "tr",
        null,
        el("td", null, row.project),
        el("td", null, row.model),
        el("td", null, meter(row.rpm && row.rpm.used, row.rpm && row.rpm.cap)),
        el("td", null, meter(row.tpm && row.tpm.used, row.tpm && row.tpm.cap)),
        el("td", null, meter(row.rpd && row.rpd.used, row.rpd && row.rpd.cap)),
        el("td", null, fmt(row.requests)),
        el("td", null, fmtTokens(row.total_tokens)),
        el("td", null, fmt(row.errors)),
        el("td", null, row.p95_latency_ms ? `${fmt(row.p95_latency_ms)} ms` : "—")
      )
    );
  }
  box.replaceChildren(table);
}

function renderRecent(rows) {
  const box = $("#led-recent");
  if (!rows.length) {
    box.replaceChildren(el("p", "muted", "No requests logged yet."));
    return;
  }
  const table = el("table");
  table.append(
    el(
      "tr",
      null,
      el("th", null, "Time"),
      el("th", null, "Project / model"),
      el("th", null, "Task"),
      el("th", null, "Chapter"),
      el("th", null, "Status"),
      el("th", null, "Latency"),
      el("th", null, "Tokens"),
      el("th", null, "Error")
    )
  );
  for (const row of rows.slice(0, 20)) {
    table.append(
      el(
        "tr",
        null,
        el("td", null, fmtTime(row.ts)),
        el("td", null, `${row.project} · ${row.model}`),
        el("td", null, row.task),
        el("td", null, row.chapter_serial || "—"),
        el("td", null, statusPill(row.status)),
        el("td", null, row.latency_ms ? `${fmt(row.latency_ms)} ms` : "—"),
        el("td", null, `${fmtTokens(row.total_tokens)} / ${fmtTokens(row.reserved_tokens)}`),
        el("td", null, row.error_class || "—")
      )
    );
  }
  box.replaceChildren(table);
}

/* ----------------------------------------------------------------- summary */
function profileNames() {
  return state.profiles.map((profile) => profile.name);
}

function fillProfileSelect(select, preferred) {
  if (!select) return;
  const current = preferred || select.value || profileNames()[0] || "detailed";
  select.replaceChildren(
    ...profileNames().map(
      (name) => new Option(name, name, false, name === current)
    )
  );
  if (!select.value && profileNames()[0]) select.value = profileNames()[0];
}

async function loadProfiles() {
  const data = await api("/admin/llm/profiles");
  state.profiles = data.profiles || [];
  if ($("#au-voice") && data.narration) {
    $("#au-voice").value = data.narration.voice || $("#au-voice").value;
    $("#au-system").value = data.narration.system_voice || $("#au-system").value;
    $("#au-rate").value = data.narration.rate || $("#au-rate").value;
  }

  const editor = $("#sm-editor");
  editor.replaceChildren(
    ...state.profiles.map((profile) => {
      const row = el("div", "row");
      row.append(
        field("Name", input(profile.name, (value) => (profile.name = value))),
        field("Min %", input(profile.min_pct, (value) => (profile.min_pct = Number(value)), "number")),
        field("Max %", input(profile.max_pct, (value) => (profile.max_pct = Number(value)), "number")),
        field("Min words", input(profile.min_words, (value) => (profile.min_words = Number(value)), "number")),
        field("Max words", input(profile.max_words, (value) => (profile.max_words = Number(value)), "number"))
      );
      return row;
    })
  );

  const checks = $("#sm-profiles");
  checks.replaceChildren(
    ...state.profiles.map((profile) => {
      const box = document.createElement("input");
      box.type = "checkbox";
      box.dataset.profile = profile.name;
      box.checked = profile.name === "detailed";
      const label = el("label", "check");
      label.append(box, document.createTextNode(` ${profile.name} (${profile.min_pct}-${profile.max_pct}%)`));
      return label;
    })
  );

  const sources = $("#au-sources");
  const full = document.createElement("input");
  full.type = "checkbox";
  full.dataset.source = "full";
  full.checked = true;
  const fullLabel = el("label", "check");
  fullLabel.append(full, document.createTextNode(" full chapter"));

  const summaryBoxes = state.profiles.map((profile) => {
    const box = document.createElement("input");
    box.type = "checkbox";
    box.dataset.source = "summary";
    box.dataset.profile = profile.name;
    const label = el("label", "check");
    label.append(box, document.createTextNode(` ${profile.name} summary`));
    return label;
  });
  sources.replaceChildren(fullLabel, ...summaryBoxes);

  fillProfileSelect($("#calc-profile"));
  fillProfileSelect($("#br-profile"));
  updateCalculatorMode();
}

async function saveProfiles() {
  try {
    const payload = state.profiles.map((profile) => ({
      name: profile.name,
      min_pct: Number(profile.min_pct),
      max_pct: Number(profile.max_pct),
      min_words: Number(profile.min_words),
      max_words: Number(profile.max_words),
    }));
    await api("/admin/llm/profiles", { method: "PUT", body: { profiles: payload } });
    setMsg("#sm-profile-result", "Saved");
    await loadProfiles();
    scheduleSummaryBatch();
  } catch (error) {
    setMsg("#sm-profile-result", error.message, true);
  }
}

function checkedProfiles(selector) {
  return $$(`${selector} input[type=checkbox]:checked`).map((box) => box.dataset.profile);
}

function audioSummaryProfiles() {
  return $$('#au-sources input[data-source="summary"]:checked').map(
    (box) => box.dataset.profile
  );
}

function audioHasFull() {
  const box = $('#au-sources input[data-source="full"]');
  return Boolean(box && box.checked);
}

async function runSummary() {
  const button = $("#sm-run");
  button.disabled = true;
  try {
    const range = await rangeOf($("#tab-summary .novel"), "#sm-from", "#sm-to");
    const profiles = checkedProfiles("#sm-profiles");
    if (!profiles.length) throw new Error("Pick at least one summary profile");
    const status = await coverageState("sm");
    if (status.missing.length) {
      throw new Error(
        `Translate ${status.missing.length} missing chapter(s) to ${TARGET_LABEL} first`
      );
    }
    const job = await api("/job/create/summarize", {
      method: "POST",
      body: {
        chapters: range.ids,
        profiles,
        target_language: TARGET_LANGUAGE,
        chapters_per_request: Number($("#sm-per").value || 1),
        model: $("#sm-model").value || null,
        redo: $("#sm-redo").checked,
      },
    });
    setMsg("#sm-info", `Queued ${range.ids.length} chapter(s): job ${job.id}`);
    state.coverage.clear();
    await loadJobs("#sm-jobs");
    setTimeout(() => refreshCoverage("sm").catch(() => {}), 2000);
  } catch (error) {
    setMsg("#sm-info", error.message, true);
  } finally {
    button.disabled = false;
  }
}

async function readSummaries() {
  const box = $("#sm-list");
  box.replaceChildren(el("p", "muted", "Loading…"));
  try {
    const chapter = await chapterOf($("#tab-summary .novel"), $("#sm-read-serial").value);
    const rows = await api(chapterAssistPath("summaries", chapter.id));
    if (!rows.length) {
      box.replaceChildren(el("p", "muted", "No summaries for this chapter yet."));
      return;
    }
    box.replaceChildren(
      ...rows.map((row) => {
        const detail = el("div");
        const open = el("button", null, "Read");
        open.onclick = async () => {
          open.disabled = true;
          try {
            const data = await api(`/assist/summary/${row.id}`);
            detail.replaceChildren(el("pre", null, data.content));
          } catch (error) {
            detail.replaceChildren(el("p", null, error.message));
          } finally {
            open.disabled = false;
          }
        };
        return el(
          "div",
          "item",
          el("h3", null, `${row.profile} · ${row.summary_words} words · ${row.chapter_title}`),
          el("p", "muted", `${row.word_count} source words · ${row.min_pct}-${row.max_pct}% · ${row.model || "—"}`),
          el("div", "row", open),
          detail
        );
      })
    );
  } catch (error) {
    box.replaceChildren(el("p", null, error.message));
  }
}

/* -------------------------------------------------------------- calculator */
function updateCalculatorMode() {
  const summary = $("#calc-op").value === "summary";
  $("#calc-profile-wrap").classList.toggle("hidden", !summary);
  $("#calc-per").disabled = !summary;
  const preferred = summary ? state.modelDefaults.summary : state.modelDefaults.translate;
  if (preferred) $("#calc-model").value = preferred;
}

async function runCalculator() {
  const button = $("#calc-run");
  button.disabled = true;
  setMsg("#calc-info", "Calculating…");
  try {
    const range = await rangeOf($("#tab-calc .novel"), "#calc-from", "#calc-to");
    const operation = $("#calc-op").value;
    const body = {
      novel_id: range.novelId,
      chapter_serials: range.serials,
      operation,
      model: $("#calc-model").value || null,
      chapters_per_request: Number($("#calc-per").value || 25),
      target_language: TARGET_LANGUAGE,
    };
    if (operation === "summary") body.profile = $("#calc-profile").value;
    const result = await api("/admin/llm/estimate", { method: "POST", body });
    state.lastEstimate = result;
    renderCalculator(result);
    setMsg(
      "#calc-info",
      `${result.model} · ${result.operation}${result.profile ? " · " + result.profile : ""} · ${TARGET_LABEL}`
    );
  } catch (error) {
    setMsg("#calc-info", error.message, true);
    $("#calc-result").replaceChildren();
  } finally {
    button.disabled = false;
  }
}

function renderCalculator(result) {
  const groups = result.groups && result.groups.length ? result.groups.join(" + ") : "—";
  const cards = [
    card("Chapters", fmt(result.chapters), `${result.requests} request(s)`),
    card("Per chapter", `${fmtTokens(result.per_chapter.reserve)}`, `reserve · ${fmtTokens(result.per_chapter.input_tokens)} in / ${fmtTokens(result.per_chapter.output_tokens)} out`),
    card("Total reserved", fmtTokens(result.total_reserved), `${fmtTokens(result.total_input)} input · ${fmtTokens(result.total_output)} output`),
    card("Chapters / request", fmt(result.chapters_per_request), `groups ${groups}`),
    card("Daily cap", result.fits_rpd ? "Fits RPD" : "Over RPD", `${fmt(result.requests)} of ${fmt(result.rpd_capacity)} requests`),
    card("Estimated time", fmtEta(result.eta_seconds), "RPM-limited, ~30 s/request"),
  ];
  const warnings = (result.warnings || []).map((warning) => el("p", "warnbox", warning));
  $("#calc-result").replaceChildren(
    el("div", "cards", ...cards),
    warnings.length ? el("div", "warnings", ...warnings) : el("p", "okbox", "No warnings.")
  );
  $("#calc-use").disabled = false;
}

function useCalculatorSettings() {
  const result = state.lastEstimate;
  if (!result) return;
  const first = result.chapter_serials[0];
  const last = result.chapter_serials[result.chapter_serials.length - 1];
  if (result.operation === "summary") {
    activateTab("summary");
    $("#sm-from").value = first;
    $("#sm-to").value = last;
    $("#sm-model").value = result.model;
    $("#sm-per").value = result.chapters_per_request || 1;
    $$("#sm-profiles input[type=checkbox]").forEach(
      (box) => (box.checked = box.dataset.profile === result.profile)
    );
    scheduleCoverage("sm");
    scheduleSummaryBatch();
  } else {
    activateTab("translate");
    $("#tr-from").value = first;
    $("#tr-to").value = last;
    $("#tr-model").value = result.model;
    scheduleCoverage("tr");
  }
  window.scrollTo({ top: 0, behavior: "smooth" });
}

async function scheduleSummaryBatch() {
  clearTimeout(state.estimateTimer);
  state.estimateTimer = setTimeout(updateSummaryBatch, 500);
}

async function updateSummaryBatch() {
  const hint = $("#sm-batch-hint");
  try {
    const novelId = currentNovel($("#tab-summary .novel"));
    const profiles = checkedProfiles("#sm-profiles");
    if (!novelId || !profiles.length) {
      hint.textContent = "";
      return;
    }
    const range = await rangeOf($("#tab-summary .novel"), "#sm-from", "#sm-to");
    const result = await api("/admin/llm/estimate", {
      method: "POST",
      body: {
        novel_id: novelId,
        chapter_serials: range.serials,
        operation: "summary",
        model: $("#sm-model").value || null,
        profile: profiles[0],
        chapters_per_request: 25,
        target_language: TARGET_LANGUAGE,
      },
    });
    $("#sm-per").value = result.chapters_per_request || 1;
    hint.textContent =
      `Packer: ${result.chapters_per_request} chapter(s)/request · ` +
      `${result.requests} request(s) for ${result.chapters} chapters · ` +
      `${fmtTokens(result.total_reserved)} reserved tokens`;
  } catch (error) {
    hint.textContent = `Batch estimate: ${error.message}`;
  }
}

/* ---------------------------------------------------------------- coverage */
const COVERAGE_FORMS = {
  tr: {
    tab: "translate",
    from: "#tr-from",
    to: "#tr-to",
    box: "#tr-coverage",
    info: "#tr-info",
    profiles: () => [],
    full: () => true,
  },
  sm: {
    tab: "summary",
    from: "#sm-from",
    to: "#sm-to",
    box: "#sm-coverage",
    info: "#sm-info",
    profiles: () => checkedProfiles("#sm-profiles"),
    full: () => true,
  },
  au: {
    tab: "audio",
    from: "#au-from",
    to: "#au-to",
    box: "#au-coverage",
    info: "#au-info",
    profiles: () => audioSummaryProfiles(),
    full: () => audioHasFull(),
  },
};

function coverageKey(novelId, language, profiles) {
  return `${novelId}|${language}|${profiles.slice().sort().join(",")}`;
}

async function coverageOf(novelId, language, profiles) {
  const key = coverageKey(novelId, language, profiles);
  if (!state.coverage.has(key)) {
    const params = new URLSearchParams({ novel_id: novelId, language });
    profiles.forEach((profile) => params.append("profiles", profile));
    state.coverage.set(key, await api("/assist/coverage?" + params.toString()));
  }
  return state.coverage.get(key);
}

async function coverageState(prefix) {
  const cfg = COVERAGE_FORMS[prefix];
  const novelId = currentNovel($(`#tab-${cfg.tab} .novel`));
  if (!novelId) throw new Error("Pick a novel first");
  const language = TARGET_LANGUAGE;
  const profiles = cfg.profiles();
  const data = await coverageOf(novelId, language, profiles);
  const from = Number($(cfg.from).value || 1);
  const to = Number($(cfg.to).value || from);
  const items = (data.chapters || []).filter(
    (chapter) => chapter.serial >= from && chapter.serial <= to
  );
  const missing = items.filter((chapter) => !chapter.ready);
  const summaryMissing = profiles.length
    ? items.filter((chapter) => !profiles.every((name) => chapter.summaries.includes(name)))
    : [];
  return {
    data,
    items,
    missing,
    summaryMissing,
    language,
    profiles,
    novelId,
    from,
    to,
    full: cfg.full(),
  };
}

function renderCoverage(prefix, status) {
  const cfg = COVERAGE_FORMS[prefix];
  const box = $(cfg.box);
  const total = status.items.length;
  if (!total) {
    box.className = "coverage muted";
    box.replaceChildren(el("span", null, "No chapters in this range."));
    return;
  }
  const ready = total - status.missing.length;
  const parts = [];
  if (status.full) parts.push(`${fmt(ready)}/${fmt(total)} ready`);
  if (status.profiles.length) {
    parts.push(`${fmt(total - status.summaryMissing.length)}/${fmt(total)} summarized`);
  }
  const ok = status.missing.length === 0 && status.summaryMissing.length === 0;
  box.className = "coverage " + (ok ? "okbox" : "warnbox");
  const children = [
    el("span", "grow", parts.join(" · ") + ` · ${TARGET_LABEL}`),
  ];
  if (status.missing.length) {
    const fix = el("button", null, `Translate ${status.missing.length} missing`);
    fix.onclick = async () => {
      fix.disabled = true;
      try {
        const job = await api("/job/create/translate-chapters", {
          method: "POST",
          body: {
            chapters: status.missing.map((chapter) => chapter.id),
            language: status.language,
            model: $("#tr-model").value || null,
          },
        });
        setMsg(
          cfg.info,
          `Queued ${status.missing.length} missing chapter(s) for translation: job ${job.id}`
        );
        state.coverage.clear();
        await loadJobs("#tr-jobs");
        setTimeout(() => refreshCoverage(prefix).catch(() => {}), 2000);
      } catch (error) {
        setMsg(cfg.info, error.message, true);
      } finally {
        fix.disabled = false;
      }
    };
    children.push(fix);
  }
  if (prefix === "sm" && status.summaryMissing.length) {
    const fix = el("button", null, `Summarize ${status.summaryMissing.length} missing`);
    fix.onclick = async () => {
      fix.disabled = true;
      try {
        const job = await api("/job/create/summarize", {
          method: "POST",
          body: {
            chapters: status.summaryMissing.map((chapter) => chapter.id),
            profiles: status.profiles,
            target_language: status.language,
            chapters_per_request: Number($("#sm-per").value || 1),
            model: $("#sm-model").value || null,
          },
        });
        setMsg("#sm-info", `Queued ${status.summaryMissing.length} chapter(s): job ${job.id}`);
        state.coverage.clear();
        await loadJobs("#sm-jobs");
        setTimeout(() => refreshCoverage("sm").catch(() => {}), 2000);
      } catch (error) {
        setMsg("#sm-info", error.message, true);
      } finally {
        fix.disabled = false;
      }
    };
    children.push(fix);
  }
  if (prefix === "au" && !status.full && status.profiles.length && status.summaryMissing.length) {
    children.push(
      el("span", "small muted", `Narrate ${status.summaryMissing.length} after summarizing`)
    );
  }
  box.replaceChildren(...children);
}

async function refreshCoverage(prefix) {
  const cfg = COVERAGE_FORMS[prefix];
  const box = $(cfg.box);
  try {
    renderCoverage(prefix, await coverageState(prefix));
  } catch (error) {
    box.className = "coverage muted";
    box.replaceChildren(el("span", null, error.message));
  }
}

function scheduleCoverage(prefix) {
  clearTimeout(state.coverageTimers.get(prefix));
  state.coverageTimers.set(
    prefix,
    setTimeout(() => refreshCoverage(prefix), 400)
  );
}

/* ------------------------------------------------------------------- audio */
async function runNarration() {
  const button = $("#au-run");
  button.disabled = true;
  try {
    const range = await rangeOf($("#tab-audio .novel"), "#au-from", "#au-to");
    const sources = [];
    const profiles = [];
    $$("#au-sources input[type=checkbox]:checked").forEach((box) => {
      if (box.dataset.source === "full") sources.push("full");
      else if (!sources.includes("summary")) sources.push("summary");
      if (box.dataset.profile) profiles.push(box.dataset.profile);
    });
    if (!sources.length) throw new Error("Pick at least one source");
    if (sources.includes("summary") && !profiles.length) {
      throw new Error("Pick at least one summary profile");
    }
    const status = await coverageState("au");
    if (status.full && status.missing.length) {
      throw new Error(
        `Translate ${status.missing.length} missing chapter(s) to ${TARGET_LABEL} first`
      );
    }
    if (!status.full && status.profiles.length && status.summaryMissing.length) {
      throw new Error(
        `Summarize ${status.summaryMissing.length} chapter(s) with ${status.profiles.join(", ")} first`
      );
    }
    const job = await api("/job/create/narrate", {
      method: "POST",
      body: {
        chapters: range.ids,
        sources,
        profiles,
        target_language: TARGET_LANGUAGE,
        voice: $("#au-voice").value.trim() || null,
        system_voice: $("#au-system").value.trim() || null,
        rate: $("#au-rate").value.trim() || null,
      },
    });
    setMsg("#au-info", `Queued ${range.ids.length} chapter(s): job ${job.id}`);
    await loadJobs("#au-jobs");
  } catch (error) {
    setMsg("#au-info", error.message, true);
  } finally {
    button.disabled = false;
  }
}

async function readNarrations() {
  const box = $("#au-list");
  box.replaceChildren(el("p", "muted", "Loading…"));
  try {
    const chapter = await chapterOf($("#tab-audio .novel"), $("#au-read-serial").value);
    const rows = await api(chapterAssistPath("narrations", chapter.id));
    if (!rows.length) {
      box.replaceChildren(el("p", "muted", "No audio for this chapter yet."));
      return;
    }
    box.replaceChildren(
      ...rows.map((row) => {
        const narration = row.narration;
        const label = narration.source === "full" ? "Full chapter" : `Summary · ${narration.profile}`;
        const children = [
          el("h3", null, `${label} · ${Math.round(narration.duration / 60)} min · ${narration.voice}`),
        ];
        if (row.audio) {
          const url = `/static/${encodeURI(row.audio.output_file)}?token=${encodeURIComponent(state.token)}`;
          const audio = document.createElement("audio");
          audio.controls = true;
          audio.preload = "none";
          audio.src = url;
          children.push(audio);
        }
        if (row.srt) {
          const url = `/static/${encodeURI(row.srt.output_file)}?token=${encodeURIComponent(state.token)}`;
          const link = el("a", null, "Download SRT");
          link.href = url;
          link.download = row.srt.file_name;
          children.push(el("div", "row", link));
        }
        return el("div", "item", ...children);
      })
    );
  } catch (error) {
    box.replaceChildren(el("p", null, error.message));
  }
}

/* ----------------------------------------------------------------- browse */
function browseFilters() {
  return {
    novelId: currentNovel($("#br-novel")),
    profile: $("#br-profile").value || profileNames()[0] || "detailed",
    language: TARGET_LANGUAGE,
  };
}

async function loadBrowse(reset = false) {
  if (reset) state.browse.offset = 0;
  const box = $("#br-list");
  const filters = browseFilters();
  if (!filters.novelId || !filters.profile) {
    box.replaceChildren(el("p", "muted", "Pick a novel and profile."));
    return;
  }
  box.replaceChildren(el("p", "muted", "Loading…"));
  const params = new URLSearchParams({
    novel_id: filters.novelId,
    profile: filters.profile,
    language: filters.language,
    offset: state.browse.offset,
    limit: state.browse.limit,
  });
  const data = await api("/assist/summaries?" + params.toString());
  state.browse.total = data.total || 0;
  const items = data.items || [];
  if (!items.length) {
    box.replaceChildren(
      el(
        "p",
        "muted",
        `No ${filters.profile} summaries in ${TARGET_LABEL} for this novel.`
      )
    );
  } else {
    box.replaceChildren(
      ...items.map((row) => {
        const read = el("button", null, "Read");
        read.onclick = () => openSummary(row, false).catch((error) => setMsg("#br-info", error.message, true));
        const audio = el("button", null, "Audio");
        audio.onclick = () => openSummary(row, true).catch((error) => setMsg("#br-info", error.message, true));
        const copy = el("button", null, "Copy");
        copy.onclick = async () => {
          try {
            const data = await api(`/assist/summary/${row.id}`);
            await copyText(data.content);
            setMsg("#br-info", `Copied chapter ${row.chapter_serial}`);
          } catch (error) {
            setMsg("#br-info", error.message, true);
          }
        };
        return el(
          "div",
          "item",
          el("h3", null, `Chapter ${row.chapter_serial}: ${row.chapter_title || "Untitled"}`),
          el(
            "p",
            "muted",
            `${row.profile} · ${fmt(row.summary_words)} words · ${fmt(row.word_count)} source words · ${row.model || "—"}`
          ),
          el("div", "row", read, audio, copy)
        );
      })
    );
  }
  const start = items.length ? state.browse.offset + 1 : 0;
  const end = state.browse.offset + items.length;
  $("#br-page").textContent = `${fmt(start)}–${fmt(end)} of ${fmt(state.browse.total)}`;
  $("#br-prev").disabled = state.browse.offset <= 0;
  $("#br-next").disabled = state.browse.offset + state.browse.limit >= state.browse.total;
  setMsg("#br-info", `${fmt(state.browse.total)} ${filters.profile} summaries in ${TARGET_LABEL}`);
}

async function copyText(text) {
  if (navigator.clipboard && navigator.clipboard.writeText) {
    await navigator.clipboard.writeText(text);
    return;
  }
  const area = el("textarea");
  area.value = text;
  document.body.append(area);
  area.select();
  document.execCommand("copy");
  area.remove();
}

function openModal(title) {
  $("#modal-title").textContent = title;
  $("#modal-body").replaceChildren(el("p", "muted", "Loading…"));
  $("#modal").classList.remove("hidden");
}

function closeModal() {
  $("#modal").classList.add("hidden");
}

async function openSummary(row, withAudio) {
  openModal(`Chapter ${row.chapter_serial} · ${row.profile} · ${TARGET_LABEL}`);
  const body = $("#modal-body");
  const data = await api(`/assist/summary/${row.id}`);
  const actions = el("div", "row");
  const copy = el("button", null, "Copy");
  copy.onclick = async () => {
    await copyText(data.content);
    setMsg("#br-info", `Copied chapter ${row.chapter_serial}`);
  };
  actions.append(copy);

  const audioBox = el("div");
  if (withAudio) {
    const load = el("button", null, "Load audio");
    load.onclick = async () => {
      load.disabled = true;
      try {
        const chapters = await chaptersOf(row.novel_id);
        const chapter = chapters.find((item) => item.serial === row.chapter_serial);
        if (!chapter) throw new Error("Chapter not found");
        const rows = await api(chapterAssistPath("narrations", chapter.id));
        const match = rows.find(
          (item) =>
            item.narration.source === "summary" &&
            item.narration.profile === row.profile &&
            item.narration.language === row.language &&
            item.audio
        );
        if (!match) throw new Error("No audio for this summary yet");
        const url = `/static/${encodeURI(match.audio.output_file)}?token=${encodeURIComponent(state.token)}`;
        const player = document.createElement("audio");
        player.controls = true;
        player.preload = "none";
        player.src = url;
        const link = el("a", null, "Download MP3");
        link.href = url;
        link.download = match.audio.file_name;
        audioBox.replaceChildren(player, el("div", "row", link));
      } catch (error) {
        audioBox.replaceChildren(el("p", "warnbox", error.message));
      } finally {
        load.disabled = false;
      }
    };
    actions.append(load);
  }
  body.replaceChildren(el("pre", null, data.content), actions, audioBox);
}

async function exportBrowse() {
  const filters = browseFilters();
  if (!filters.novelId || !filters.profile) {
    setMsg("#br-info", "Pick a novel and profile", true);
    return;
  }
  const params = new URLSearchParams({
    novel_id: filters.novelId,
    profile: filters.profile,
    language: filters.language,
  });
  try {
    await download(
      "/assist/summaries/export?" + params.toString(),
      `${filters.profile}-${TARGET_LANGUAGE}.zip`
    );
    setMsg("#br-info", "Download started");
  } catch (error) {
    setMsg("#br-info", error.message, true);
  }
}

/* -------------------------------------------------------------------- jobs */
const JOB_TYPES = {
  2: "Translate novel",
  3: "Translate batch",
  12: "Translate chapter",
  13: "Translate chapters",
  70: "Summarize",
  71: "Summarize batch",
  80: "Narrate",
  81: "Narrate batch",
};

async function loadJobs(target) {
  const node = $(target);
  if (!node) return;
  try {
    const data = await api("/jobs?limit=8");
    if (!data.items.length) {
      node.replaceChildren(el("p", "muted", "No jobs yet."));
      return;
    }
    node.replaceChildren(
      ...data.items.map((job) => {
        const percent = job.total ? Math.round((100 * job.done) / job.total) : 0;
        const status = job.is_done
          ? job.error
            ? "failed"
            : "done"
          : job.is_running
          ? "running"
          : "queued";
        const link = el("a", null, job.job_title || job.id);
        link.href = `/job/${job.id}`;
        link.target = "_blank";
        link.rel = "noopener";
        const bar = el("div", "progress", el("div"));
        bar.firstChild.style.width = percent + "%";
        return el(
          "div",
          "item",
          el("h3", null, link),
          el(
            "p",
            "muted",
            `${JOB_TYPES[job.type] || "Job"} · ${status} · ${job.done}/${job.total}${job.error ? " · " + job.error : ""}`
          ),
          bar
        );
      })
    );
  } catch (error) {
    node.replaceChildren(el("p", null, error.message));
  }
}

async function runTranslate() {
  const button = $("#tr-run");
  button.disabled = true;
  try {
    const range = await rangeOf($("#tab-translate .novel"), "#tr-from", "#tr-to");
    const job = await api("/job/create/translate-chapters", {
      method: "POST",
      body: {
        chapters: range.ids,
        language: TARGET_LANGUAGE,
        model: $("#tr-model").value || null,
      },
    });
    setMsg("#tr-info", `Queued ${range.ids.length} chapter(s): job ${job.id}`);
    state.coverage.clear();
    await loadJobs("#tr-jobs");
    setTimeout(() => refreshCoverage("tr").catch(() => {}), 2000);
  } catch (error) {
    setMsg("#tr-info", error.message, true);
  } finally {
    button.disabled = false;
  }
}

/* -------------------------------------------------------------------- init */
function bindEvents() {
  $("#key-add").onclick = addKeys;
  $("#tr-run").onclick = runTranslate;
  $("#sm-run").onclick = runSummary;
  $("#sm-read").onclick = readSummaries;
  $("#sm-save-profiles").onclick = saveProfiles;
  $("#au-run").onclick = runNarration;
  $("#au-read").onclick = readNarrations;
  $("#calc-run").onclick = runCalculator;
  $("#calc-use").onclick = useCalculatorSettings;
  $("#calc-op").onchange = updateCalculatorMode;
  $("#led-window").onchange = loadLedger;
  $("#br-refresh").onclick = () => loadBrowse(false).catch((error) => setMsg("#br-info", error.message, true));
  $("#br-export").onclick = exportBrowse;
  $("#br-prev").onclick = () => {
    state.browse.offset = Math.max(0, state.browse.offset - state.browse.limit);
    loadBrowse(false).catch((error) => setMsg("#br-info", error.message, true));
  };
  $("#br-next").onclick = () => {
    state.browse.offset += state.browse.limit;
    loadBrowse(false).catch((error) => setMsg("#br-info", error.message, true));
  };
  $("#br-profile").onchange = () => loadBrowse(true).catch((error) => setMsg("#br-info", error.message, true));
  $("#modal-close").onclick = closeModal;
  $("#modal").onclick = (event) => {
    if (event.target === $("#modal")) closeModal();
  };
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") closeModal();
  });

  ["#tr-from", "#tr-to"].forEach((selector) =>
    $(selector).addEventListener("input", () => scheduleCoverage("tr"))
  );
  ["#sm-from", "#sm-to"].forEach((selector) =>
    $(selector).addEventListener("input", () => {
      scheduleCoverage("sm");
      scheduleSummaryBatch();
    })
  );
  ["#au-from", "#au-to"].forEach((selector) =>
    $(selector).addEventListener("input", () => scheduleCoverage("au"))
  );
  $("#sm-model").addEventListener("change", () => {
    scheduleSummaryBatch();
    scheduleCoverage("sm");
  });
  $("#sm-profiles").addEventListener("change", () => {
    scheduleCoverage("sm");
    scheduleSummaryBatch();
  });
  $("#au-sources").addEventListener("change", () => scheduleCoverage("au"));
  ["#calc-from", "#calc-to"].forEach((selector) =>
    $(selector).addEventListener("change", () => setMsg("#calc-info", ""))
  );
}

async function init() {
  state.token = readToken();
  if (!state.token) {
    showAuth();
    return;
  }
  try {
    await loadStatus();
  } catch (error) {
    showAuth();
    return;
  }
  $("#auth").classList.add("hidden");
  bindEvents();
  updateCalculatorMode();

  const settle = (promise) => promise.catch((error) => console.warn(error));
  await Promise.all([loadNovels(), loadProfiles(), loadModels()].map(settle));
  await Promise.all([loadKeys(), loadPool(), loadCapacity(), loadLedger()].map(settle));
  await Promise.all([
    loadJobs("#tr-jobs"),
    loadJobs("#sm-jobs"),
    loadJobs("#au-jobs"),
  ].map(settle));
  await settle(loadBrowse(true));
  ["tr", "sm", "au"].forEach(scheduleCoverage);
  scheduleSummaryBatch();

  state.jobsTimer = setInterval(() => {
    loadJobs("#tr-jobs").catch(() => {});
    loadJobs("#sm-jobs").catch(() => {});
    loadJobs("#au-jobs").catch(() => {});
  }, 5000);
  state.ledgerTimer = setInterval(() => loadLedger().catch(() => {}), 5000);
}

init();
