/* Mod Dewan (demo simulasi)
   Memainkan jawapan Menteri daripada data/mod-dewan.json baris demi baris. Dalam produksi,
   baris transkrip datang daripada suapan audio rasmi Dewan melalui transkripsi masa nyata. */
(function () {
  "use strict";

  const DATA_URL = "data/mod-dewan.json";
  const workspace = document.getElementById("workspace");
  /* Jangan semak workspace.hidden: sama seperti radar-isu.js */
  if (!workspace || !window.eTanya) return;

  const portal = window.eTanya;
  const SVG_NS = "http://www.w3.org/2000/svg";
  const COUNTDOWN_SECONDS = 30;
  const RING_LENGTH = 2 * Math.PI * 19;

  const els = {
    error: document.getElementById("dewan-error"),
    live: document.getElementById("dewan-live"),
    house: document.getElementById("dewan-house"),
    queue: document.getElementById("dewan-queue"),
    start: document.getElementById("dewan-start"),
    skip: document.getElementById("dewan-skip"),
    speed: document.getElementById("dewan-speed"),
    questionNo: document.getElementById("dewan-question-no"),
    questionIntro: document.getElementById("dewan-question-intro"),
    parts: document.getElementById("dewan-parts"),
    listenState: document.getElementById("dewan-listen-state"),
    transcript: document.getElementById("dewan-transcript"),
    watch: document.getElementById("dewan-watch"),
    gaps: document.getElementById("dewan-gaps"),
    facts: document.getElementById("dewan-facts"),
    gapsEmpty: document.getElementById("dewan-gaps-empty"),
    tree: document.getElementById("dewan-tree"),
    stageHint: document.getElementById("dewan-stage-hint"),
    countdown: document.getElementById("dewan-countdown"),
    countdownRing: document.getElementById("dewan-countdown-ring"),
    countdownText: document.getElementById("dewan-countdown-text"),
    countdownSr: document.getElementById("dewan-countdown-sr"),
    push: document.getElementById("dewan-push"),
    options: document.getElementById("dewan-options"),
    prompter: document.getElementById("dewan-prompter"),
    done: document.getElementById("dewan-done")
  };

  let data = null;
  let speed = 1;
  let steps = [];
  let cursor = 0;
  let stepTimer = null;
  let countdownTimer = null;
  let listenTimer = null;
  let listenSeconds = 0;
  let remaining = COUNTDOWN_SECONDS;
  let phase = "idle";
  let unlocked = new Set();
  let animatedOptions = new Set();
  let partStatus = {};
  let heardLines = [];
  let gapsFound = [];
  let match = null;
  let chosenId = null;
  let variantKey = "asal";

  /* ---------- Pembantu kecil ---------- */
  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function icon(id) {
    const svg = document.createElementNS(SVG_NS, "svg");
    svg.setAttribute("class", "icon");
    svg.setAttribute("aria-hidden", "true");
    const use = document.createElementNS(SVG_NS, "use");
    use.setAttribute("href", "#" + id);
    svg.append(use);
    return svg;
  }

  function button(label, className, iconId) {
    const node = el("button", className);
    node.type = "button";
    if (iconId) node.append(icon(iconId));
    node.append(document.createTextNode(label));
    return node;
  }

  function wordCount(text) {
    return text.trim().split(/\s+/).filter(Boolean).length;
  }

  function readingSeconds(text) {
    return Math.max(1, Math.round(wordCount(data.prefix + " " + text) / data.rules.wordsPerSecond));
  }

  function formatClock(totalSeconds) {
    const minutes = Math.floor(totalSeconds / 60);
    const seconds = String(totalSeconds % 60).padStart(2, "0");
    return minutes + ":" + seconds;
  }

  function optionById(id) {
    return data.options.find((option) => option.id === id);
  }

  function recommendedOptionId() {
    if (!match) return null;
    const [topBranch] = Object.entries(match).sort((first, second) => second[1] - first[1]);
    const branch = data.answerTree.find((item) => item.id === topBranch[0]);
    return branch && unlocked.has(branch.option) ? branch.option : null;
  }

  /* Pengawal peraturan: satu soalan, berkaitan soalan asal, bukan ucapan */
  function checkRules(text) {
    const words = wordCount(data.prefix + " " + text);
    const questionMarks = (text.match(/\?/g) || []).length;
    const lower = text.toLowerCase();
    const related = data.question.keywords.some((keyword) => lower.includes(keyword));
    return [
      {
        ok: questionMarks === 1,
        label: questionMarks === 1 ? "Satu soalan sahaja" : `${questionMarks} soalan dikesan. Soalan tambahan mesti satu soalan sahaja.`
      },
      {
        ok: related,
        label: related ? "Berkait dengan soalan asal" : "Tidak jelas berkait dengan soalan asal"
      },
      {
        ok: words <= data.rules.maxWords,
        label: words <= data.rules.maxWords
          ? `Ringkas, bukan ucapan (${words} patah perkataan)`
          : `Terlalu panjang (${words} patah perkataan). Boleh dianggap ucapan.`
      }
    ];
  }

  /* ---------- Paparan statik ---------- */
  function renderQuestion() {
    const question = data.question;
    els.house.textContent = data.meta.house;
    els.questionNo.textContent = `Soalan ${question.no} · ${question.type} · ${question.topic}`;
    els.questionIntro.textContent = question.intro;
    els.parts.replaceChildren();
    question.parts.forEach((part) => {
      const item = el("li", "dewan-part");
      item.dataset.part = part.id;
      const label = el("span", "dewan-part-id", `(${part.id})`);
      const text = el("span", "dewan-part-text", part.text);
      const status = el("span", "part-status");
      item.append(label, text, status);
      els.parts.append(item);
    });
    renderPartStatus();
  }

  function renderPartStatus() {
    els.parts.querySelectorAll(".dewan-part").forEach((item) => {
      const status = item.querySelector(".part-status");
      const value = partStatus[item.dataset.part] || "waiting";
      status.className = "part-status status-" + value;
      status.replaceChildren();
      if (value === "answered") status.append(icon("i-check"), document.createTextNode("Dijawab"));
      else if (value === "missed") status.append(icon("i-alert"), document.createTextNode("Tidak dijawab sepenuhnya"));
      else status.append(document.createTextNode("Menunggu jawapan"));
    });
  }

  function renderTree() {
    els.tree.replaceChildren();
    const topId = match ? Object.entries(match).sort((first, second) => second[1] - first[1])[0][0] : null;
    data.answerTree.forEach((branch) => {
      const value = match ? match[branch.id] : null;
      const item = el("li", "tree-branch" + (branch.id === topId ? " is-top" : ""));
      const head = el("div", "tree-head");
      head.append(el("span", "tree-id", branch.id), el("strong", "", branch.label));
      if (branch.id === topId) head.append(el("span", "tree-match-tag", "Padan"));
      const prepared = el("p", "tree-prepared", "Soalan disediakan: " + branch.prepared);
      const meter = el("div", "tree-meter");
      const track = el("span", "tree-track");
      const fill = el("span", "tree-fill");
      fill.style.width = (value === null ? 0 : value) + "%";
      track.append(fill);
      meter.append(track, el("span", "tree-value", value === null ? "–" : value + "%"));
      meter.setAttribute("aria-label", value === null ? "Belum ada padanan" : `Padanan ${value} peratus`);
      item.append(head, prepared, meter);
      els.tree.append(item);
    });
  }

  /* ---------- Pentas "Sedia bangun" ---------- */
  function renderOptions() {
    els.options.replaceChildren();
    const recommended = recommendedOptionId();
    data.options.forEach((option) => {
      if (!unlocked.has(option.id)) {
        const placeholder = el("div", "option-card is-waiting");
        placeholder.append(el("span", "option-label", option.label), el("span", "option-wait", "Menunggu jurang dikesan..."));
        els.options.append(placeholder);
        return;
      }
      const text = option.variants.asal;
      const card = el("button", "option-card" + (option.id === recommended ? " is-recommended" : ""));
      card.type = "button";
      if (!animatedOptions.has(option.id)) {
        card.classList.add("is-fresh");
        animatedOptions.add(option.id);
      }
      const head = el("span", "option-head");
      head.append(el("span", "option-label", option.label));
      if (option.id === recommended) head.append(el("span", "option-tag", "Disyorkan"));
      head.append(el("span", "option-time", `≈ ${readingSeconds(text)} saat`));
      card.append(head, el("span", "option-angle", option.angle), el("span", "option-text", text));
      card.addEventListener("click", () => choose(option.id));
      els.options.append(card);
    });
  }

  function renderPrompter() {
    const option = optionById(chosenId);
    const text = option.variants[variantKey];
    els.prompter.replaceChildren();

    const card = el("div", "prompter-card");
    card.append(
      el("p", "prompter-label", `Soalan tambahan · ${option.label}`),
      el("p", "prompter-prefix", data.prefix),
      el("p", "prompter-text", text),
      el("p", "prompter-meta", `≈ ${readingSeconds(text)} saat · ${wordCount(data.prefix + " " + text)} patah perkataan`)
    );

    const tweaks = el("div", "tweak-row");
    tweaks.setAttribute("role", "group");
    tweaks.setAttribute("aria-label", "Ubah soalan dengan satu ketukan");
    Object.keys(option.variants).forEach((key) => {
      const tweak = button(data.tweakLabels[key] || key, "tweak-btn");
      tweak.setAttribute("aria-pressed", String(key === variantKey));
      tweak.addEventListener("click", () => {
        variantKey = key;
        renderPrompter();
      });
      tweaks.append(tweak);
    });

    const rules = el("ul", "guard-list");
    rules.setAttribute("aria-label", "Pengawal peraturan");
    checkRules(text).forEach((rule) => {
      const item = el("li", rule.ok ? "guard-ok" : "guard-fail");
      item.append(icon(rule.ok ? "i-check" : "i-alert"), document.createTextNode(rule.label));
      rules.append(item);
    });

    const planB = el("p", "plan-b");
    planB.append(el("strong", "", "Pelan B "), document.createTextNode(data.planB));

    const actions = el("div", "prompter-actions");
    const asked = button("Saya sudah bertanya", "btn-primary prompter-primary", "i-check");
    asked.addEventListener("click", finish);
    const change = button("Tukar pilihan", "draft-action-btn");
    change.addEventListener("click", () => {
      chosenId = null;
      setPhase(remaining > 0 ? "countdown" : "expired");
    });
    actions.append(asked, change);

    els.prompter.append(card, tweaks, rules, planB, actions);
  }

  function chosenQuestion() {
    const option = optionById(chosenId);
    return option ? option.variants[variantKey] : "";
  }

  function renderDone() {
    const text = chosenQuestion();
    els.done.replaceChildren();
    const quote = el("blockquote", "done-quote");
    quote.append(el("span", "prompter-prefix", data.prefix), document.createTextNode(" " + text));
    const actions = el("div", "done-actions");

    const save = button("Simpan ke Draf Saya", "btn-primary prompter-primary", "i-save");
    save.addEventListener("click", () => portal.addDraft(`Soalan tambahan: ${data.question.topic}`, buildDraftContent()));
    const ask = button("Semak dengan pembantu AI", "draft-action-btn", "i-send");
    ask.addEventListener("click", () => portal.askAssistant(buildAssistantPrompt()));
    const radar = button("Lihat dalam Isu Kawasan", "draft-action-btn", "i-radar");
    radar.addEventListener("click", () => {
      if (window.eTanyaRadar) window.eTanyaRadar.openIssue(data.meta.radarIssueId);
    });
    const again = button("Ulang simulasi", "draft-action-btn", "i-play");
    again.addEventListener("click", () => {
      reset();
      start();
    });
    actions.append(save, ask, radar, again);
    els.done.append(el("p", "done-label", "Soalan tambahan yang dibaca (simulasi)"), quote, actions);
  }

  function setPhase(next) {
    phase = next;
    els.options.hidden = !(next === "listening" || next === "countdown" || next === "expired");
    els.prompter.hidden = next !== "prompter";
    els.done.hidden = next !== "done";
    els.live.classList.toggle("is-live", next === "listening" || next === "countdown" || next === "prompter");

    const hints = {
      idle: "Soalan tambahan akan ditulis semasa Menteri menjawab.",
      queue: "Kad anda sudah dimuatkan. Menunggu giliran.",
      listening: "Mendengar. Pilihan soalan muncul apabila jurang dikesan.",
      countdown: "Menteri selesai. Pilih satu soalan dan bangun.",
      expired: "Masa persediaan tamat (simulasi). Anda masih boleh memilih soalan.",
      prompter: "Baca dari kad ini. Ubah dengan satu ketukan tanpa menaip.",
      done: "Selesai. Simpan atau semak soalan anda."
    };
    els.stageHint.textContent = hints[next] || "";

    if (next === "idle" || next === "queue" || next === "listening" || next === "countdown" || next === "expired") renderOptions();
    if (next === "prompter") renderPrompter();
    if (next === "done") renderDone();

    els.start.disabled = next !== "idle" && next !== "done";
    els.skip.disabled = !(next === "queue" || next === "listening");
    els.start.lastChild.textContent = next === "done" ? "Ulang simulasi" : next === "idle" ? "Mula simulasi" : "Sedang berjalan";
  }

  /* ---------- Garis masa simulasi ---------- */
  function buildSteps() {
    const list = [];
    data.queue.forEach((item, index) => {
      list.push({ delay: index === 0 ? 300 : 2600, run: () => showQueue(item, index) });
    });
    list.push({ delay: 2400, run: startListening });
    data.transcript.forEach((line, index) => {
      list.push({ delay: index === 0 ? 1200 : 3200, run: () => hearLine(line) });
    });
    return list;
  }

  function runNextStep() {
    if (cursor >= steps.length) return;
    const step = steps[cursor];
    stepTimer = setTimeout(() => {
      cursor += 1;
      step.run();
      runNextStep();
    }, step.delay / speed);
  }

  function skipAhead() {
    clearTimeout(stepTimer);
    while (cursor < steps.length) {
      const step = steps[cursor];
      cursor += 1;
      step.run();
    }
  }

  function showQueue(item, index) {
    setPhase("queue");
    const left = data.queue.length - 1 - index;
    let message;
    if (item.mine) {
      message = `Soalan ${item.no} · ${item.topic}: giliran anda. YB membaca soalan asal.`;
      els.parts.closest(".panel").classList.add("is-current");
    } else if (left === 1) {
      message = `Soalan ${item.no} · ${item.topic}: ${item.status.toLowerCase()}. Anda seterusnya.`;
    } else {
      message = `Soalan ${item.no} · ${item.topic}: ${item.status.toLowerCase()}. Anda ${left} lagi.`;
    }
    els.queue.textContent = message;
  }

  function startListening() {
    setPhase("listening");
    els.queue.textContent = `Soalan ${data.question.no} · ${data.question.topic}: Menteri sedang menjawab.`;
    listenSeconds = 0;
    els.listenState.textContent = "Menteri menjawab · 0:00";
    clearInterval(listenTimer);
    listenTimer = setInterval(() => {
      listenSeconds += 1;
      els.listenState.textContent = "Menteri menjawab · " + formatClock(listenSeconds);
    }, 1000);
  }

  function hearLine(line) {
    heardLines.push(line.text);
    const item = el("li", "transcript-line is-new");
    item.textContent = line.text;
    els.transcript.append(item);
    setTimeout(() => item.classList.remove("is-new"), 1200);
    els.transcript.scrollTop = els.transcript.scrollHeight;

    (line.covers || []).forEach((partId) => {
      if (partStatus[partId] !== "missed") partStatus[partId] = "answered";
    });

    if (line.gap) {
      gapsFound.push(line.gap);
      if (line.gap.part) partStatus[line.gap.part] = "missed";
      const gap = el("li", "gap-chip tone-" + line.gap.tone);
      gap.append(icon("i-alert"), document.createTextNode(line.gap.label));
      els.gaps.append(gap);
      els.gapsEmpty.hidden = true;
    }
    if (line.fact) {
      const fact = el("li", "fact-line");
      fact.append(el("strong", "", line.fact.claim), el("span", "", line.fact.check));
      els.facts.append(fact);
      els.gapsEmpty.hidden = true;
    }
    if (line.watch) {
      els.watch.hidden = false;
      els.watch.querySelector("span").textContent = `Dihantar ke jam tangan: "${line.watch}"`;
    }
    if (line.unlocks) unlocked.add(line.unlocks);
    if (line.match) {
      match = line.match;
      renderTree();
    }
    renderPartStatus();
    if (phase === "listening") renderOptions();
    if (line.end) finishAnswer();
  }

  function finishAnswer() {
    clearInterval(listenTimer);
    els.listenState.textContent = "Menteri selesai · " + formatClock(listenSeconds);
    data.question.parts.forEach((part) => {
      if (!partStatus[part.id] || partStatus[part.id] === "waiting") partStatus[part.id] = "missed";
    });
    renderPartStatus();
    els.queue.textContent = "Menteri selesai menjawab. 30 saat untuk bangun.";
    setPhase("countdown");
    startCountdown();
  }

  function updateCountdown() {
    els.countdownText.textContent = String(remaining);
    els.countdownRing.style.strokeDasharray = String(RING_LENGTH);
    els.countdownRing.style.strokeDashoffset = String(RING_LENGTH * (1 - remaining / COUNTDOWN_SECONDS));
    els.countdown.classList.toggle("is-low", remaining <= 10);
    els.countdown.classList.toggle("is-running", countdownTimer !== null);
  }

  function startCountdown() {
    remaining = COUNTDOWN_SECONDS;
    clearInterval(countdownTimer);
    countdownTimer = setInterval(() => {
      remaining -= 1;
      if (remaining === COUNTDOWN_SECONDS - data.researcherNote.afterSeconds) showResearcherNote();
      if (remaining === 10) els.countdownSr.textContent = "10 saat lagi.";
      if (remaining <= 0) {
        remaining = 0;
        stopCountdown();
        els.countdownSr.textContent = "Masa persediaan tamat.";
        if (phase === "countdown") setPhase("expired");
      }
      updateCountdown();
    }, 1000);
    els.countdownSr.textContent = "30 saat bermula.";
    updateCountdown();
  }

  function stopCountdown() {
    clearInterval(countdownTimer);
    countdownTimer = null;
    updateCountdown();
  }

  function showResearcherNote() {
    els.push.hidden = false;
    els.push.replaceChildren();
    const head = el("strong", "", data.researcherNote.from);
    els.push.append(icon("i-send"), head, el("span", "", data.researcherNote.text));
  }

  function choose(optionId) {
    chosenId = optionId;
    variantKey = "asal";
    setPhase("prompter");
  }

  function finish() {
    stopCountdown();
    els.live.classList.remove("is-live");
    els.queue.textContent = "Soalan tambahan dibaca. Sesi simulasi tamat.";
    setPhase("done");
  }

  /* ---------- Teks untuk Draf dan Pembantu AI ---------- */
  function questionText() {
    return data.question.intro + " " + data.question.parts.map((part) => `(${part.id}) ${part.text}`).join(" ");
  }

  function buildAssistantPrompt() {
    return [
      "Saya sedang dalam simulasi Soalan Tambahan di Dewan. Semua maklumat di bawah ialah data contoh.",
      `Soalan asal (Soalan ${data.question.no}): ${questionText()}`,
      `Ringkasan jawapan Menteri: ${heardLines.join(" ")}`,
      gapsFound.length ? `Jurang dikesan: ${gapsFound.map((gap) => gap.label).join("; ")}.` : "",
      `Soalan tambahan pilihan saya: "${data.prefix} ${chosenQuestion()}"`,
      "Semak sama ada soalan ini mematuhi bentuk soalan tambahan (satu soalan, berkaitan soalan asal, bukan ucapan) dan cadangkan satu versi lebih tajam dalam 30 patah perkataan. Jangan tambah fakta baharu."
    ].filter(Boolean).join(" ");
  }

  function buildDraftContent() {
    return [
      `Soalan ${data.question.no} · ${data.question.type} · ${data.question.topic}`,
      questionText(),
      "",
      "Jurang dalam jawapan Menteri:",
      ...gapsFound.map((gap) => "- " + gap.label),
      "",
      "Soalan tambahan:",
      `${data.prefix} ${chosenQuestion()}`,
      "",
      "Pelan B: " + data.planB,
      "",
      "Nota: simulasi Soalan Tambahan dengan data contoh. Sahkan semua angka sebelum digunakan."
    ].join("\n");
  }

  /* ---------- Kawalan ---------- */
  function reset() {
    clearTimeout(stepTimer);
    clearInterval(listenTimer);
    stopCountdown();
    steps = buildSteps();
    cursor = 0;
    remaining = COUNTDOWN_SECONDS;
    unlocked = new Set();
    animatedOptions = new Set();
    partStatus = {};
    heardLines = [];
    gapsFound = [];
    match = null;
    chosenId = null;
    variantKey = "asal";
    els.transcript.replaceChildren();
    els.gaps.replaceChildren();
    els.facts.replaceChildren();
    els.gapsEmpty.hidden = false;
    els.watch.hidden = true;
    els.push.hidden = true;
    els.countdownSr.textContent = "";
    els.listenState.textContent = "Belum bermula";
    els.queue.textContent = "Pokok Jawapan sudah disediakan. Tekan Mula simulasi.";
    els.parts.closest(".panel").classList.remove("is-current");
    renderPartStatus();
    renderTree();
    updateCountdown();
    setPhase("idle");
  }

  function start() {
    if (!data) return;
    if (phase === "done") reset();
    if (phase !== "idle") return;
    setPhase("queue");
    runNextStep();
  }

  els.start.addEventListener("click", start);
  els.skip.addEventListener("click", skipAhead);
  els.speed.addEventListener("click", () => {
    speed = speed === 1 ? 2 : 1;
    els.speed.setAttribute("aria-pressed", String(speed === 2));
  });

  async function load() {
    try {
      const response = await fetch(DATA_URL, { cache: "no-store" });
      if (!response.ok) throw new Error("HTTP " + response.status);
      const json = await response.json();
      if (!json || !json.question || !Array.isArray(json.transcript) || !Array.isArray(json.options)) {
        throw new TypeError("Bentuk data Soalan Tambahan tidak sah.");
      }
      data = json;
      renderQuestion();
      reset();
    } catch (error) {
      els.error.hidden = false;
      els.error.textContent = "Data Soalan Tambahan tidak dapat dimuatkan. Muat semula halaman.";
      els.start.disabled = true;
      console.error("Could not load Mod Dewan data.", error);
    }
  }

  load();
})();
