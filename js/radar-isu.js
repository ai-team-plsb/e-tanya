/* Radar Isu
   Membaca isu daripada data/radar-isu.json (dijana daripada berita dalam talian). Untuk produksi, tukar DATA_URL
   kepada titik akhir API yang memulangkan JSON dengan bentuk yang sama. */
(function () {
  "use strict";

  const DATA_URL = "data/radar-isu.json";
  const workspace = document.getElementById("workspace");
  /* Jangan semak workspace.hidden: bila halaman dibuka semula, workspace masih tersorok
     sementara URL chat diminta semula daripada Lambda. Semakan itu buat radar tak dimuatkan langsung. */
  if (!workspace || !window.eTanya) return;

  const portal = window.eTanya;
  const radarView = document.getElementById("radar-view");
  const mobileTabs = Array.from(document.querySelectorAll("[data-m-tab]"));
  const phoneQuery = window.matchMedia("(max-width: 640px)");
  const SVG_NS = "http://www.w3.org/2000/svg";
  const CENTER = 200;
  const RINGS = [
    { r: 60, label: "Panas" },
    { r: 110, label: "Meningkat" },
    { r: 160, label: "Dipantau" }
  ];
  const TIERS = [
    { id: "hot", min: 75, label: "Panas", icon: "i-flame" },
    { id: "rising", min: 55, label: "Meningkat", icon: "i-trend" },
    { id: "watch", min: 0, label: "Dipantau", icon: "i-eye" }
  ];
  const SOURCES = [
    { key: "news", label: "Media berita", className: "seg-news" },
    { key: "official", label: "Kenyataan rasmi", className: "seg-complaints" },
    { key: "social", label: "Media sosial", className: "seg-social" }
  ];
  const SENTIMENT = [
    { key: "negative", label: "Negatif", className: "seg-negative" },
    { key: "neutral", label: "Neutral", className: "seg-neutral" },
    { key: "positive", label: "Positif", className: "seg-positive" }
  ];

  const els = {
    updated: document.getElementById("radar-updated"),
    error: document.getElementById("radar-error"),
    chart: document.getElementById("radar-chart"),
    list: document.getElementById("radar-list"),
    listCount: document.getElementById("radar-list-count"),
    listEmpty: document.getElementById("radar-list-empty"),
    detail: document.getElementById("radar-detail"),
    filters: document.querySelectorAll("[data-radar-filter]"),
    railList: document.getElementById("rail-radar-list"),
    railHelp: document.getElementById("rail-radar-help"),
    railOpen: document.getElementById("rail-radar-open")
  };

  let data = null;
  let selectedId = null;
  let activeFilter = "all";

  /* ---------- Pembantu kecil ---------- */
  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function svgEl(tag, attrs) {
    const node = document.createElementNS(SVG_NS, tag);
    Object.entries(attrs || {}).forEach(([key, value]) => node.setAttribute(key, value));
    return node;
  }

  function icon(id) {
    const svg = svgEl("svg", { class: "icon", "aria-hidden": "true" });
    svg.append(svgEl("use", { href: "#" + id }));
    return svg;
  }

  function formatNumber(value) {
    return Number(value).toLocaleString("ms-MY");
  }

  function tierOf(issue) {
    return TIERS.find((tier) => issue.momentum >= tier.min);
  }

  function sectorOf(issue) {
    return data.meta.sectors.find((sector) => sector.id === issue.sector) || { label: issue.sector };
  }

  function escapeRegExp(text) {
    return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }

  /* Portal hanya tahu prompt yang dihantar melalui panel portal, bukan teks yang ditaip terus dalam chat. */
  function isRelatedToChat(issue) {
    const queries = portal.getRecentQueries().slice(0, 3);
    if (!queries.length) return false;
    return issue.keywords.some((keyword) => {
      const pattern = new RegExp("\\b" + escapeRegExp(keyword) + "\\b", "i");
      return queries.some((query) => pattern.test(query));
    });
  }

  /* Kawasan MP daripada log masuk (disimpan oleh login.html), contohnya "P110 Klang" */
  const mpConstituency = sessionStorage.getItem("etanyaConstituency") || "";

  /* Bilangan berita (7 hari). Data lama hanya ada mentions24h. */
  const count = (issue) => (issue.mentions7d != null ? issue.mentions7d : issue.mentions24h);
  const sourceCount = (issue) => new Set((issue.headlines || []).map((h) => h.source)).size;

  /* Padan kawasan ikut kod Parlimen (P110) jika ada, jika tidak ikut nama ("Kawasan Klang" = "Klang") */
  function seatCode(value) {
    const match = String(value || "").match(/\bP\.?\s*(\d{2,3})\b/i);
    return match ? "P" + match[1].padStart(3, "0") : "";
  }

  function seatName(value) {
    return String(value || "").replace(/^kawasan\s+/i, "").replace(/\bP\.?\s*\d{2,3}\b/i, "").trim().toLowerCase();
  }

  function sameSeat(first, second) {
    if (!first || !second) return false;
    const codes = [seatCode(first), seatCode(second)];
    if (codes[0] && codes[1]) return codes[0] === codes[1];
    return seatName(first) !== "" && seatName(first) === seatName(second);
  }

  function matchesFilter(issue) {
    if (activeFilter === "myArea") return issue.myArea;
    if (activeFilter === "dewan") return Boolean(issue.dewan);
    if (activeFilter === "chat") return isRelatedToChat(issue);
    return true;
  }

  function sortedIssues() {
    return data.issues.slice().sort((first, second) => second.momentum - first.momentum);
  }

  /* Umur berita terkini: "Hari ini", "Semalam", "3 hari lalu" (ikut tarikh terbit dalam data) */
  function parseDMY(text) {
    const m = String(text || "").match(/(\d{1,2})\/(\d{1,2})\/(\d{4})/);
    return m ? new Date(Number(m[3]), Number(m[2]) - 1, Number(m[1])) : null;
  }
  function latestAgeLabel(issue) {
    const dates = (issue.headlines || []).map((h) => parseDMY(h.time)).filter(Boolean);
    if (!dates.length) return "";
    const latest = new Date(Math.max(...dates));
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const days = Math.round((today - latest) / 86400000);
    if (days <= 0) return "Berita terkini: hari ini";
    if (days === 1) return "Berita terkini: semalam";
    return `Berita terkini: ${days} hari lalu`;
  }

  /* Naik atau turun: minggu ini berbanding minggu lepas (prev7d daripada pipeline),
     atau 3 hari terakhir berbanding 3 hari terawal dalam trend 7 hari jika prev7d tiada */
  function trendOf(issue) {
    let now, before;
    if (issue.prev7d != null && issue.last7d != null) {
      now = issue.last7d;
      before = issue.prev7d;
    } else {
      const t = issue.trend7d || [];
      now = t.slice(-3).reduce((a, b) => a + b, 0);
      before = t.slice(0, 3).reduce((a, b) => a + b, 0);
    }
    if (now > before) return { id: "up", label: "Naik", arrow: "\u2191" };
    if (now < before) return { id: "down", label: "Turun", arrow: "\u2193" };
    return { id: "flat", label: "Stabil", arrow: "\u2192" };
  }

  /* Skor dalam perkataan, supaya MP tahu sama ada tinggi atau rendah */
  function scoreVerdict(score) {
    if (score >= 75) return "Tinggi: perlu perhatian segera";
    if (score >= 55) return "Sederhana: sedang meningkat";
    return "Rendah: dipantau";
  }

  /* Senarai panjang: tunjuk 10 dahulu, kemudian butang "Tunjuk lagi" */
  const PAGE_SIZE = 10;
  let listLimit = PAGE_SIZE;

  /* Nombor tetap setiap isu (1 = momentum tertinggi). Sama di peta, petunjuk dan senarai. */
  function rankMap() {
    const map = {};
    sortedIssues().forEach((issue, index) => { map[issue.id] = index + 1; });
    return map;
  }

  function badge(text, className, iconId) {
    const node = el("span", "issue-badge " + (className || ""));
    if (iconId) node.append(icon(iconId));
    node.append(document.createTextNode(text));
    return node;
  }

  function issueBadges(issue, options) {
    const badges = [];
    const tier = tierOf(issue);
    if (options && options.tier) badges.push(badge(tier.label, "tier-" + tier.id, tier.icon));
    if (issue.myArea) badges.push(badge("Kawasan anda", "badge-area", "i-pin"));
    return badges;
  }

  /* ---------- Peta radar ---------- */
  function radiusFor(momentum) {
    if (momentum >= 75) return 16 + ((100 - momentum) / 25) * 44;
    if (momentum >= 55) return 60 + ((75 - momentum) / 20) * 50;
    return 110 + (Math.min(55 - momentum, 30) / 30) * 50;
  }

  function polar(radius, degrees) {
    const radians = (degrees * Math.PI) / 180;
    return { x: CENTER + radius * Math.cos(radians), y: CENTER + radius * Math.sin(radians) };
  }

  function sectorAngle(index) {
    return -90 + index * 60;
  }

  function renderChart() {
    const sectors = data.meta.sectors;
    const maxMentions = Math.max(...data.issues.map((issue) => count(issue)));
    const svg = svgEl("svg", {
      viewBox: "-40 -4 480 408",
      role: "img",
      "aria-label": "Peta radar isu. Isu lebih dekat ke tengah mempunyai momentum lebih tinggi. Senarai isu di bawah mengandungi maklumat yang sama."
    });

    const hotZone = svgEl("circle", { cx: CENTER, cy: CENTER, r: RINGS[0].r, class: "radar-hot-zone" });
    svg.append(hotZone);
    RINGS.slice().reverse().forEach((ring) => {
      svg.append(svgEl("circle", { cx: CENTER, cy: CENTER, r: ring.r, class: "radar-ring" }));
    });
    sectors.forEach((sector, index) => {
      const edge = polar(RINGS[2].r, sectorAngle(index) - 30);
      svg.append(svgEl("line", { x1: CENTER, y1: CENTER, x2: edge.x, y2: edge.y, class: "radar-spoke" }));
    });

    /* Label gelang pada garisan sempadan 120 darjah (bawah kiri), jauh daripada titik isu */
    [{ r: 38, label: "Panas" }, { r: 85, label: "Meningkat" }, { r: 135, label: "Dipantau" }].forEach((ring) => {
      const point = polar(ring.r, 120);
      const text = svgEl("text", { x: point.x, y: point.y + 3, "text-anchor": "middle", class: "radar-ring-label" });
      text.textContent = ring.label;
      /* label sektor tidak dipaparkan */
    });

    /* Label sektor di luar gelang */
    sectors.forEach((sector, index) => {
      const angle = sectorAngle(index);
      const point = polar(178, angle);
      const cos = Math.cos((angle * Math.PI) / 180);
      const anchor = Math.abs(cos) < 0.2 ? "middle" : cos > 0 ? "start" : "end";
      const words = sector.label.split(" ");
      const lines = sector.label.length > 12 && words.length > 1
        ? [words.slice(0, Math.ceil(words.length / 2)).join(" "), words.slice(Math.ceil(words.length / 2)).join(" ")]
        : [sector.label];
      const text = svgEl("text", { x: point.x, y: point.y, "text-anchor": anchor, class: "radar-sector-label" });
      const startDy = angle === 90 ? 0.9 : angle === -90 ? -(lines.length - 1) * 1.15 : -(lines.length - 1) * 0.55;
      lines.forEach((line, lineIndex) => {
        const tspan = svgEl("tspan", { x: point.x, dy: (lineIndex === 0 ? startDy + 0.35 : 1.15) + "em" });
        tspan.textContent = line;
        text.append(tspan);
      });
      /* label sektor tidak dipaparkan */
    });

    /* Sapuan radar (hiasan; dimatikan oleh prefers-reduced-motion) */
    const sweep = svgEl("g", { class: "radar-sweep", "aria-hidden": "true" });
    const start = polar(RINGS[2].r, -90);
    const end = polar(RINGS[2].r, -50);
    sweep.append(svgEl("path", {
      d: `M${CENTER} ${CENTER} L${start.x} ${start.y} A${RINGS[2].r} ${RINGS[2].r} 0 0 1 ${end.x} ${end.y} Z`,
      class: "radar-sweep-wedge"
    }));
    sweep.append(svgEl("line", { x1: CENTER, y1: CENTER, x2: end.x, y2: end.y, class: "radar-sweep-line" }));
    svg.append(sweep);

    /* Titik isu */
    const rankOf = rankMap();
    const dotsLayer = svgEl("g", { class: "radar-dots" });
    const labelsLayer = svgEl("g", { class: "radar-labels", "aria-hidden": "true" });

    sectors.forEach((sector, sectorIndex) => {
      const members = data.issues
        .filter((issue) => issue.sector === sector.id)
        .sort((first, second) => second.momentum - first.momentum);
      members.forEach((issue, memberIndex) => {
        const spread = members.length === 1 ? 0 : -18 + (36 / (members.length - 1)) * memberIndex;
        const angle = sectorAngle(sectorIndex) + spread;
        const point = polar(radiusFor(issue.momentum), angle);
        const dotRadius = 8 + 9 * Math.sqrt(count(issue) / maxMentions);
        const tier = tierOf(issue);
        const classes = ["radar-dot", "tier-" + tier.id];
        if (issue.dewan) classes.push("is-dewan");
        if (!matchesFilter(issue)) classes.push("is-dim");
        if (issue.id === selectedId) classes.push("is-selected");

        const group = svgEl("g", {
          class: classes.join(" "),
          "data-issue": issue.id,
          tabindex: matchesFilter(issue) ? "0" : "-1",
          role: "button",
          "aria-label": `${issue.title}. ${tier.label}, skor ${issue.momentum}. ${formatNumber(count(issue))} berita.`,
          "aria-pressed": String(issue.id === selectedId)
        });
        const title = svgEl("title");
        title.textContent = `${issue.short} · skor ${issue.momentum} · ${formatNumber(count(issue))} berita`;
        group.append(title);
        group.append(svgEl("circle", { cx: point.x, cy: point.y, r: dotRadius + 7, class: "dot-hit" }));
        group.append(svgEl("circle", { cx: point.x, cy: point.y, r: dotRadius, class: "dot" }));
        /* Nombor isu dalam bulatan, sama dengan nombor dalam senarai dan petunjuk di bawah peta */
        const num = svgEl("text", { x: point.x, y: point.y + 4.5, "text-anchor": "middle", class: "dot-num" });
        num.textContent = String(rankOf[issue.id]);
        group.append(num);
        /* Tekan bulatan: buka butiran isu (telefon: skrin butiran; skrin kecil: skrol ke butiran) */
        group.addEventListener("click", () => selectIssue(issue.id, { scroll: true }));
        group.addEventListener("keydown", (event) => {
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            selectIssue(issue.id, { refocusDot: true });
          }
        });
        dotsLayer.append(group);

        /* Label terapung dibuang: ia bertindih dengan label sektor. Nama isu kini dalam petunjuk bernombor. */
        if (false) {
          const radians = (angle * Math.PI) / 180;
          const cos = Math.cos(radians);
          const sin = Math.sin(radians);
          const offset = dotRadius + 6;
          const vertical = Math.abs(cos) < 0.35;
          const label = svgEl("text", {
            x: vertical ? point.x : point.x + cos * offset,
            y: vertical ? (sin < 0 ? point.y - offset : point.y + offset + 9) : point.y + sin * offset * 0.6 + 4,
            "text-anchor": vertical ? "middle" : cos > 0 ? "start" : "end",
            class: "radar-dot-label is-selected"
          });
          label.textContent = issue.short;
          labelsLayer.append(label);
        }
      });
    });

    svg.append(dotsLayer, labelsLayer);

    /* Petunjuk bernombor di bawah peta: 1 = nama isu, 2 = nama isu ... Tekan untuk buka isu. */
    const key = el("ol", "radar-key");
    sortedIssues().forEach((issue) => {
      const item = el("li");
      const button = el("button", "radar-key-item" + (issue.id === selectedId ? " is-selected" : ""));
      button.type = "button";
      button.append(el("span", "radar-key-num tier-" + tierOf(issue).id, String(rankOf[issue.id])),
                    el("span", "radar-key-text", issue.short || issue.title));
      button.title = issue.title;
      button.addEventListener("click", () => selectIssue(issue.id, { scroll: true }));
      item.append(button);
      key.append(item);
    });
    els.chart.replaceChildren(svg, key);
  }

  /* ---------- Senarai ---------- */
  function renderList() {
    const issues = sortedIssues().filter(matchesFilter);
    els.list.replaceChildren();
    els.listCount.textContent = String(issues.length);
    els.listEmpty.hidden = issues.length > 0;
    els.listEmpty.textContent = activeFilter === "chat"
      ? "Tiada isu sepadan dengan prompt yang dihantar melalui portal. Teks yang ditaip terus dalam chat tidak dapat dibaca oleh portal."
      : "Tiada isu untuk tapisan ini.";

    /* Isu terpilih sentiasa dipaparkan walaupun di luar 10 pertama */
    const selectedIndex = issues.findIndex((issue) => issue.id === selectedId);
    if (selectedIndex >= listLimit) listLimit = Math.ceil((selectedIndex + 1) / PAGE_SIZE) * PAGE_SIZE;
    const more = issues.length - listLimit;

    issues.slice(0, listLimit).forEach((issue, index) => {
      const tier = tierOf(issue);
      const item = el("li");
      const button = el("button", "radar-item");
      button.type = "button";
      button.setAttribute("aria-current", String(issue.id === selectedId));

      const rank = el("span", "radar-rank", String(rankMap()[issue.id] || index + 1));
      const body = el("span", "radar-item-body");
      const title = el("strong", "", issue.title);
      const meta = el("span", "radar-item-meta");
      const tierLabel = el("span", "tier-label tier-" + tier.id);
      tierLabel.append(icon(tier.icon), document.createTextNode(`${tier.label} ${issue.momentum}`));
      const trend = trendOf(issue);
      meta.append(tierLabel, document.createTextNode(` · ${formatNumber(count(issue))} berita · `),
                  el("span", "trend-chip trend-" + trend.id, `${trend.arrow} ${trend.label}`));
      const age = latestAgeLabel(issue);
      if (age) meta.append(el("span", "radar-item-age", age));
      const badges = el("span", "badge-row");
      issueBadges(issue).forEach((node) => badges.append(node));
      body.append(title, meta);
      if (badges.childElementCount) body.append(badges);

      button.append(rank, body);
      button.addEventListener("click", () => selectIssue(issue.id, { scroll: true }));
      item.append(button);
      els.list.append(item);
    });

    if (more > 0) {
      const item = el("li");
      const moreButton = el("button", "radar-more", `Tunjuk ${Math.min(more, PAGE_SIZE)} isu lagi (${more} lagi)`);
      moreButton.type = "button";
      moreButton.addEventListener("click", () => { listLimit += PAGE_SIZE; renderList(); });
      item.append(moreButton);
      els.list.append(item);
    }
  }

  /* ---------- Butiran isu ---------- */
  function stackedBar(values, parts, label) {
    const wrap = el("div", "stack");
    const bar = el("div", "stack-bar");
    bar.setAttribute("role", "img");
    bar.setAttribute("aria-label", label + ": " + parts.map((part) => `${part.label} ${values[part.key] || 0}%`).join(", "));
    parts.forEach((part) => {
      const value = values[part.key];
      if (!value) return;
      const segment = el("span", "stack-seg " + part.className);
      segment.style.flexGrow = String(value);
      segment.title = `${part.label}: ${value}%`;
      bar.append(segment);
    });
    const legend = el("ul", "stack-legend");
    legend.setAttribute("aria-hidden", "true");
    parts.forEach((part) => {
      const item = el("li");
      item.append(el("span", "swatch " + part.className), document.createTextNode(`${part.label} ${values[part.key] || 0}%`));
      legend.append(item);
    });
    wrap.append(bar, legend);
    return wrap;
  }

  function sparkline(values) {
    const width = 300;
    const height = 64;
    const padX = 6;
    const padY = 8;
    const max = Math.max(1, ...values);
    const step = (width - padX * 2) / (values.length - 1);
    const points = values.map((value, index) => ({
      x: padX + index * step,
      y: height - padY - (value / max) * (height - padY * 2),
      value,
      label: index === values.length - 1 ? "Hari ini" : `${values.length - 1 - index} hari lalu`
    }));
    const svg = svgEl("svg", {
      viewBox: `0 0 ${width} ${height}`,
      class: "sparkline",
      role: "img",
      "aria-label": "Sebutan harian 7 hari: " + points.map((point) => `${point.label} ${formatNumber(point.value)}`).join(", ")
    });
    svg.append(svgEl("line", { x1: padX, y1: height - padY, x2: width - padX, y2: height - padY, class: "spark-base" }));
    svg.append(svgEl("polyline", { points: points.map((point) => `${point.x},${point.y}`).join(" "), class: "spark-line" }));
    const last = points[points.length - 1];
    svg.append(svgEl("circle", { cx: last.x, cy: last.y, r: 4, class: "spark-dot" }));
    /* Tekan atau hover pada graf: tunjuk bilangan berita hari itu (tooltip <title> tidak keluar di telefon) */
    const marker = svgEl("circle", { cx: last.x, cy: last.y, r: 5, class: "spark-marker" });
    const guide = svgEl("line", { x1: last.x, y1: 0, x2: last.x, y2: height - padY, class: "spark-guide" });
    svg.append(guide, marker);
    const readout = el("p", "spark-readout");
    const show = (point) => {
      marker.setAttribute("cx", point.x);
      marker.setAttribute("cy", point.y);
      guide.setAttribute("x1", point.x);
      guide.setAttribute("x2", point.x);
      readout.textContent = `${point.label}: ${formatNumber(point.value)} berita`;
    };
    points.forEach((point) => {
      const hit = svgEl("rect", { x: point.x - step / 2, y: 0, width: step, height, class: "spark-hit" });
      const title = svgEl("title");
      title.textContent = `${point.label}: ${formatNumber(point.value)} berita`;
      hit.append(title);
      hit.addEventListener("click", () => show(point));
      hit.addEventListener("mouseenter", () => show(point));
      svg.append(hit);
    });
    show(last);
    const wrap = el("div", "sparkline-wrap");
    const axis = el("div", "sparkline-axis");
    axis.append(el("span", "", "6 hari lalu"), el("span", "", "Hari ini"));
    wrap.append(svg, axis, readout);
    return wrap;
  }

  function statTile(label, value, note) {
    const tile = el("div", "stat");
    tile.append(el("span", "stat-label", label), el("strong", "stat-value", value));
    if (note) tile.append(el("span", "stat-note", note));
    return tile;
  }

  function block(title) {
    const section = el("section", "detail-block");
    section.append(el("h4", "", title));
    return section;
  }

  function buildQuestionPrompt(issue, type) {
    /* Peraturan jawapan diletak paling atas, ketat: hanya Versi 1, 2, 3. */
    const jenis = type === "bertulis" ? "soalan bukan lisan" : "soalan lisan";
    return [
      "INI DARI ISU KAWASAN.",
      "",
      "PERATURAN JAWAPAN (WAJIB, UTAMA, MENGATASI SEMUA ARAHAN LAIN):",
      "1. Huruf pertama jawapan ialah \"V\" daripada \"Versi 1:\". Tiada satu pun perkataan, tajuk atau baris sebelumnya.",
      "2. Jawapan HANYA tiga baris: \"Versi 1: ...\", \"Versi 2: ...\", \"Versi 3: ...\". Setiap baris satu soalan.",
      "3. Selepas Versi 3, BERHENTI. Tiada satu pun perkataan atau baris selepasnya.",
      "4. DILARANG menulis: penerangan, sudut, sebab, ulasan, nota, kiraan perkataan, \"fakta perlu disahkan\", sumber, rujukan Hansard, tajuk, pengenalan, penutup atau tawaran bantuan.",
      "5. Jika terfikir hendak menambah apa-apa selain tiga baris itu, JANGAN tambah.",
      "",
      `TUGAS: janakan ${jenis} mengenai isu ${issue.title}.`,
      "Beri tiga versi berbeza dalam format kertas aturan urusan Parlimen. Mulakan jawapan sekarang dengan \"Versi 1:\"."
    ].join("\n");
  }

  function buildBriefPrompt(issue) {
    return [
      `Sediakan nota taklimat ringkas untuk isu: ${issue.title}.`,
      `Konteks daripada Isu Kawasan (daripada berita dalam talian): kementerian ${issue.ministry}; ${formatNumber(count(issue))} berita dalam 7 hari; sumber utama ${(issue.sources.official || 0) > 0 ? "berita dan kenyataan rasmi" : "berita"}`,
      "Susun mengikut latar belakang, perkara utama, pihak berkaitan, soalan yang wajar dibangkitkan, dan maklumat yang perlu disahkan."
    ].join(" ");
  }

  function buildDraftContent(issue) {
    return [
      `Isu: ${issue.title}`,
      `Kementerian: ${issue.ministry}`,
      `Skor momentum: ${issue.momentum}/100 · ${formatNumber(count(issue))} berita dalam 7 hari`,
      `Sudut soalan: ${issue.angle}`,
      "",
      "Sebutan terkini:",
      ...issue.headlines.map((headline) => `- ${headline.text} (${headline.source}, ${headline.time})`),
      "",
      "Nota: isu dikesan daripada berita dalam talian. Sahkan dengan sumber rasmi sebelum digunakan."
    ].join("\n");
  }

  function renderDetail() {
    const issue = data.issues.find((item) => item.id === selectedId);
    els.detail.replaceChildren();
    if (!issue) {
      els.detail.append(el("p", "draft-empty", "Pilih isu pada peta atau senarai untuk melihat butiran."));
      return;
    }

    const tier = tierOf(issue);
    const header = el("header", "detail-head");
    header.append(el("p", "detail-kicker", `${sectorOf(issue).label} · ${issue.ministry}`));
    const title = el("h3", "", issue.title);
    title.id = "radar-detail-title";
    title.tabIndex = -1;
    header.append(title);
    const badges = el("div", "badge-row");
    issueBadges(issue, { tier: true }).forEach((node) => badges.append(node));
    header.append(badges);

    const stats = el("div", "stat-row");
    stats.append(
      statTile("Skor momentum", String(issue.momentum), scoreVerdict(issue.momentum)),
      statTile("Jumlah berita", formatNumber(count(issue)), latestAgeLabel(issue).replace("Berita terkini: ", "Terkini ")),
      statTile("Arah isu", `${trendOf(issue).arrow} ${trendOf(issue).label}`,
               issue.prev7d != null ? "berbanding minggu lepas" : "berbanding awal minggu")
    );

    const trend = block("Berita dalam 7 hari terakhir");
    trend.append(sparkline(issue.trend7d));

    const charts = el("div", "detail-split");
    const sentiment = block("Sentimen");
    sentiment.append(stackedBar(issue.sentiment, SENTIMENT, "Sentimen"));
    const sources = block("Sumber sebutan");
    sources.append(stackedBar(issue.sources, SOURCES, "Sumber sebutan"));
    charts.append(sentiment, sources);

    const parliament = block("Kaitan Parlimen");
    parliament.classList.add("parliament-box");
    const facts = el("dl", "parliament-facts");
    [
      ...(issue.area ? [["Lokasi", `${issue.area} · ${issue.constituency}`]] : []),
      ...(issue.coverage ? [["Tempoh berita", `${issue.coverage.from} hingga ${issue.coverage.to}`]] : [])
    ].forEach(([term, description]) => {
      facts.append(el("dt", "", term), el("dd", "", description));
    });
    parliament.append(facts);
    const headlines = block("Sebutan terkini");
    const headlineList = el("ul", "headline-list");
    issue.headlines.forEach((headline) => {
      const item = el("li");
      const text = el(headline.link ? "a" : "span", "headline-text", headline.text);
      if (headline.link) { text.href = headline.link; text.target = "_blank"; text.rel = "noopener noreferrer"; }
      const meta = el("span", "headline-meta", [headline.source, headline.time].filter(Boolean).join(" · "));
      const tag = headline.ybStatement ? "Kenyataan YB"
        : headline.kind === "rasmi" ? "Kenyataan rasmi"
        : headline.kind === "sosial" ? "Media sosial" : "";
      if (tag) meta.prepend(el("span", "badge badge-official", tag), document.createTextNode(" "));
      item.append(text, meta);
      headlineList.append(item);
    });
    headlines.append(headlineList);

    const actions = el("div", "detail-actions");
    const oralButton = el("button", "btn-primary detail-primary");
    oralButton.type = "button";
    oralButton.append(icon("i-send"), document.createTextNode("Soalan lisan"));
    oralButton.addEventListener("click", () => portal.askAssistant(buildQuestionPrompt(issue, "lisan")));
    const writtenButton = el("button", "btn-primary detail-primary");
    writtenButton.type = "button";
    writtenButton.append(icon("i-send"), document.createTextNode("Soalan bukan lisan"));
    writtenButton.addEventListener("click", () => portal.askAssistant(buildQuestionPrompt(issue, "bertulis")));
    actions.append(oralButton, writtenButton);

    const note = el("p", "detail-note", "Butang di atas menghantar isu ini dan tajuk beritanya ke Sediakan Soalan. Tekan tajuk berita untuk membaca sumber asal.");

    /* Telefon sahaja (CSS sorok di desktop): butang kembali ke senarai */
    const back = el("button", "m-back");
    back.type = "button";
    back.append(icon("i-arrow-left"), document.createTextNode("Tukar isu"));
    back.addEventListener("click", closeMobileDetail);

    /* Soalan lisan / bukan lisan diutamakan: terus di bawah tajuk isu */
    els.detail.append(back, header, actions, stats, trend, charts, parliament, headlines, note);
  }

  /* ---------- Telefon: Senarai / Peta dan skrin butiran ---------- */
  function closeMobileDetail() {
    radarView.classList.remove("m-detail");
    window.scrollTo(0, 0);
  }

  function setMobileTab(tab) {
    radarView.classList.toggle("m-map", tab === "map");
    mobileTabs.forEach((button) => button.setAttribute("aria-pressed", String(button.dataset.mTab === tab)));
  }
  mobileTabs.forEach((button) => button.addEventListener("click", () => setMobileTab(button.dataset.mTab)));

  /* ---------- Kad Radar di panel kanan chat ---------- */
  function renderRail() {
    const mineOnly = sortedIssues().filter((issue) => issue.myArea);
    const pool = mineOnly.length ? mineOnly : sortedIssues();
    const related = pool.filter(isRelatedToChat);
    const issues = (related.length ? related : pool).slice(0, 3);
    els.railHelp.textContent = related.length
      ? "Berkaitan prompt terakhir yang dihantar melalui portal."
      : "Isu paling banyak diberitakan di kawasan anda.";
    els.railList.replaceChildren();
    issues.forEach((issue) => {
      const tier = tierOf(issue);
      const item = el("li");
      const button = el("button", "rail-radar-item");
      button.type = "button";
      const top = el("span", "rail-radar-top");
      top.append(el("span", "legend-dot tier-" + tier.id), el("strong", "", issue.short));
      const meta = el("span", "rail-radar-meta");
      meta.append(document.createTextNode(`${tier.label} ${issue.momentum} · ${formatNumber(count(issue))} berita`));
      if (issue.dewan) meta.append(document.createTextNode(" · " + issue.dewan.label.split(" · ")[0]));
      button.append(top, meta);
      button.addEventListener("click", () => openIssue(issue.id));
      item.append(button);
      els.railList.append(item);
    });
  }

  /* ---------- Interaksi ---------- */
  function renderAll() {
    renderChart();
    renderList();
    renderDetail();
    renderRail();
  }

  function selectIssue(id, options) {
    selectedId = id;
    renderChart();
    renderList();
    renderDetail();
    if (options && options.refocusDot) {
      const dot = els.chart.querySelector(`[data-issue="${id}"]`);
      if (dot) dot.focus();
    }
    const picked = options && (options.scroll || options.refocusDot || options.focus);
    if (picked && phoneQuery.matches) {
      /* Telefon: butiran isu dibuka sebagai skrin sendiri */
      radarView.classList.add("m-detail");
      window.scrollTo(0, 0);
    } else if (options && options.scroll && window.matchMedia("(max-width: 1100px)").matches) {
      els.detail.scrollIntoView({ behavior: "smooth", block: "start" });
    }
    const title = document.getElementById("radar-detail-title");
    if (title && options && options.focus) title.focus();
  }

  function openIssue(id) {
    if (!data) return;
    /* Mod Dewan menghantar id generik; buka isu Dewan untuk kawasan MP jika id itu tiada */
    const target = data.issues.find((issue) => issue.id === id)
      || data.issues.find((issue) => issue.dewan && issue.dewan.openInDewan)
      || sortedIssues()[0];
    activeFilter = "all";
    syncFilterButtons();
    portal.showView("radar");
    selectIssue(target.id, { focus: true });
  }

  function syncFilterButtons() {
    els.filters.forEach((button) => {
      button.setAttribute("aria-pressed", String(button.dataset.radarFilter === activeFilter));
    });
  }

  els.filters.forEach((button) => {
    button.addEventListener("click", () => {
      activeFilter = button.dataset.radarFilter;
      syncFilterButtons();
      const visible = sortedIssues().filter(matchesFilter);
      if (visible.length && !visible.some((issue) => issue.id === selectedId)) selectedId = visible[0].id;
      renderChart();
      renderList();
      renderDetail();
    });
  });

  els.railOpen.addEventListener("click", () => portal.showView("radar"));
  document.addEventListener("etanya:prompt-sent", () => { if (data) renderAll(); });
  document.addEventListener("etanya:view-changed", (event) => {
    /* Tekan tab Isu Kawasan semula: kembali ke senarai */
    radarView.classList.remove("m-detail");
    if (data && event.detail.view === "radar") {
      renderChart();
      renderList();
    }
  });

  async function load() {
    try {
      const response = await fetch(DATA_URL, { cache: "no-store" });
      if (!response.ok) throw new Error("HTTP " + response.status);
      const json = await response.json();
      if (!json || !json.meta || !Array.isArray(json.issues) || !json.issues.length) {
        throw new TypeError("Bentuk data Isu Kawasan tidak sah.");
      }
      /* Setiap MP hanya melihat isu kawasan sendiri. */
      json.issues = json.issues
        .filter((issue) => sameSeat(issue.constituency, mpConstituency))
        .map((issue) => ({ ...issue, myArea: true }));
      if (!json.issues.length) {
        els.error.hidden = false;
        els.error.textContent = "Tiada isu untuk kawasan anda buat masa ini.";
        els.railHelp.textContent = "";
        return;
      }
      data = json;
      selectedId = sortedIssues()[0].id;
      els.updated.textContent = data.meta.updatedLabel || "";
      renderAll();
    } catch (error) {
      els.error.hidden = false;
      els.error.textContent = "Data Isu Kawasan tidak dapat dimuatkan. Muat semula halaman.";
      els.railHelp.textContent = "Data Isu Kawasan tidak dapat dimuatkan.";
      console.error("Could not load Radar Isu data.", error);
    }
  }

  window.eTanyaRadar = { openIssue };
  load();
})();
