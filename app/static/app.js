"use strict";
const $ = (selector, root = document) => root.querySelector(selector);
const all = (selector, root = document) => [...root.querySelectorAll(selector)];
const E = value => String(value ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const state = { page: "inbox", data: null, checked: new Set(), selected: null, filter: "All", stage: "All", search: "", draft: null };
const names = { inbox: "Lead inbox", profile: "Routing policy", runs: "AI runs", settings: "Settings" };
const groups = { fit: "Customer fit", intent: "Buying intent", readiness: "Readiness" };
const labels = { met: "Met", not_met: "Not met", unknown: "Unknown", conflict: "Conflict" };
const prefix = location.pathname === "/sample" ? "/sample" : "";
const activeJob = () => state.data.jobs.find(j => j.status === "running");
const date = v => new Date(v).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
const initials = s => E(s.trim().split(/\s+/).slice(0, 2).map(w => w[0]).join("").toUpperCase());
const tones = { "Sales ready": "green", Discovery: "blue", Nurture: "violet", "Not a fit": "gray", "Review needed": "amber" };
const badge = r => r ? `<span class="badge ${tones[r]}">${E(r)}</span>` : '<span class="muted">—</span>';
const icon = path => `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${path}"/></svg>`;
const down = icon("M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5");
const up = icon("M12 15V3m-5 5 5-5 5 5M4 15v5h16v-5");
const plus = icon("M12 4v16M4 12h16");
const tick = icon("M4 12l5 5L20 6");
const magnify = icon("M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0Zm-2 5 6 6");
let toastTimer, pollTimer, selectionRequest = 0;
function toast(message) {
    $("#toast").textContent = message;
    $("#toast").classList.add("visible");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => $("#toast").classList.remove("visible"), 4300);
}
async function api(path, body) {
    const response = await fetch(prefix + path, body === undefined ? {} : {
        method: "POST", headers: { "Content-Type": "application/json", "X-SignalDesk-Token": state.data.token }, body: JSON.stringify(body)
    });
    const result = await response.json();
    if (!response.ok)
        throw new Error(result.error || "Request failed.");
    return result;
}
async function refresh(redraw = true) {
    state.data = await api("/api/state");
    if (redraw)
        render();
    clearTimeout(pollTimer);
    if (activeJob())
        pollTimer = setTimeout(poll, 1600);
}
async function poll() {
    try {
        await refresh(false);
        if (state.page === "runs")
            renderRuns();
        if (!activeJob()) {
            toast("Run finished. Open AI runs for details.");
            if (state.page === "inbox" && !$("#dialog").open)
                renderInbox();
        }
    }
    catch (e) {
        toast(e.message);
        pollTimer = setTimeout(poll, 4000);
    }
}
function hero(title, subtitle = "", actions = "") {
    return `<section class="hero"><div><h1>${E(title)}</h1>${subtitle ? `<p>${E(subtitle)}</p>` : ""}</div><div class="actions">${actions}</div></section>`;
}
function render() {
    const d = state.data;
    document.title = names[state.page] + " · SignalDesk";
    $("#context").innerHTML = d.sample ? '<span class="sample">Temporary sample</span><a href="/">Exit sample ↗</a>' :
        `<span class="dot"></span><span class="truncate">${E(d.profile?.name || "Local workspace")}</span>`;
    all("nav button").forEach(b => {
        b.hidden = d.sample && ["runs", "settings"].includes(b.dataset.page);
        b.setAttribute("aria-current", b.dataset.page === state.page ? "page" : "false");
    });
    ({ inbox: renderInbox, profile: renderProfile, runs: renderRuns, settings: renderSettings })[state.page]();
}
function go(page) {
    state.page = page;
    render();
    window.scrollTo(0, 0);
}
function dialog(title, content, onReady) {
    $("#dialog-content").innerHTML = `<div class="dialog-header"><h2 id="dialog-title">${E(title)}</h2><button class="icon-button" id="close-dialog" aria-label="Close dialog">×</button></div>${content}`;
    $("#close-dialog").onclick = () => $("#dialog").close();
    $("#dialog").showModal();
    $("#dialog").scrollTop = 0;
    if (onReady)
        onReady();
}
function resetFilters() {
    state.search = "";
    state.filter = state.stage = "All";
    state.checked.clear();
}
function shownLeads() {
    const query = state.search.trim().toLowerCase();
    return state.data.leads.filter(l => (state.stage === "All" || l.stage === state.stage) &&
        (state.filter === "All" || l.route === state.filter) &&
        [l.company, l.website, l.record_id, l.inquiry].join(" ").toLowerCase().includes(query));
}
function exportDialog() {
    const n = state.data.leads.filter(l => l.stage === "Approved").length;
    dialog("Export leads", `
    <p class="dialog-intro">Exports include the whole workspace, regardless of inbox filters.</p>
    <div class="download"><h3>Approved decisions · ${n}</h3>
    <p>Current, reviewed routes only. Excludes unresolved reviews and earlier policy versions.</p>
    ${n ? `<a class="button primary" href="${prefix}/api/handoff.csv" download>${down} Approved CSV</a>` : "<small>No decisions are ready for export.</small>"}</div>
    <div class="download"><h3>All records · ${state.data.leads.length}</h3>
    <p>Includes unassessed leads, superseded policy results and review status. JSON also includes source text and run history.</p>
    <div class="actions"><a class="button" href="${prefix}/api/export.csv" download>${down} All leads CSV</a>
    <a class="button" href="${prefix}/api/export.json" download>${down} Evidence JSON</a></div></div>`);
}
function renderInbox() {
    const d = state.data;
    const leads = d.leads;
    const tools = d.sample ? "" : `<button class="button" id="hs-import">${d.hubspot.portal ? "Import HubSpot" : "Connect HubSpot"}</button><button class="button" id="import-csv">${up} Import CSV</button>
    <button class="button primary" id="add-lead">${plus} Add lead</button>`;
    if (!leads.length) {
        $("#app").innerHTML = hero("Lead inbox") + `<section class="panel welcome">
      <div class="welcome-copy">
        <img src="/favicon.svg" width="42" height="42" alt="">
        <h2>${d.profile ? "Add your first inquiry" : "Qualify inbound leads"}</h2>
        <p>${d.profile ? "Import a CSV or enter an inquiry. Each lead is assessed against your saved routing policy." : "Set your rules for fit, buying intent and readiness. Check the evidence behind each recommendation before sending it to the right team."}</p>
        <div class="actions">${d.profile ? tools : '<button class="button primary" id="setup">Set up routing policy →</button>'}
        <a class="button" href="/sample">Explore sample inbox</a></div>
        <small>Sample data stays separate. No API key required.</small>
      </div>
      <div class="welcome-flow">${[["01", "Import inquiries", "Start with company, website or inquiry notes."], ["02", "Review evidence", "Assess manually or connect OpenAI."], ["03", "Hand off decisions", "Export reviewed routes with owners and next steps."]].map(([n, t, p]) => `<div><b>${n}</b><section><h3>${t}</h3><p>${p}</p></section></div>`).join("")}</div></section>`;
        if (!d.profile) {
            $("#setup").onclick = () => go("profile");
            return;
        }
    }
    else {
        $("#app").innerHTML = hero("Lead inbox", "", `<button class="button" id="export">${down} Export</button>${tools}`) +
            (!d.profile ? '<button class="notice" id="setup">Set a routing policy to start assessing leads →</button>' : "") +
            (activeJob() ? '<button class="notice" id="show-run">Qualification running · View progress →</button>' : "") +
            `<div class="tabs" aria-label="Review status">${["All", "Unassessed", "In review", "Approved", "Outdated"].map(k => {
                const count = k === "All" ? leads.length : leads.filter(l => l.stage === k).length;
                return k === "Outdated" && !count && state.stage !== k ? "" : `<button data-stage="${k}" aria-pressed="${state.stage === k}">${k === "All" ? "All leads" : k}<span>${count}</span></button>`;
            }).join("")}</div>
    <div class="split">
      <section class="panel queue" aria-label="Lead queue">
        <div class="tools">
          <label class="search">${magnify}<input id="search" aria-label="Search leads" type="search" placeholder="Search leads…" value="${E(state.search)}"></label>
          <select id="filter" aria-label="Filter by route">${["All", ...d.routes].map(r => `<option value="${E(r)}" ${state.filter === r ? "selected" : ""}>${r === "All" ? "All routes" : E(r)}</option>`).join("")}</select>
        </div>
        <div class="list-head"><label>${d.sample ? "" : '<input type="checkbox" aria-label="Select visible leads, up to 20" id="select-all">'}Company</label><span id="route-heading">Route</span></div>
        <div id="lead-list"></div>
        <div class="queue-foot"><span id="queue-count"></span><button class="button small" id="run-selected" hidden>Qualify selected</button></div>
      </section>
      <section class="panel detail" id="detail" aria-label="Selected lead"></section>
    </div>`;
        $("#export").onclick = exportDialog;
        $("#setup")?.addEventListener("click", () => go("profile"));
        $("#show-run")?.addEventListener("click", () => go("runs"));
        all("[data-stage]").forEach(b => b.onclick = () => {
            state.stage = b.dataset.stage;
            state.checked.clear();
            renderInbox();
        });
        $("#search").oninput = e => {
            state.search = e.target.value;
            state.checked.clear();
            renderRows();
        };
        $("#filter").onchange = e => {
            state.filter = e.target.value;
            state.checked.clear();
            renderRows();
        };
        $("#select-all")?.addEventListener("change", e => {
            state.checked = new Set(e.target.checked ? shownLeads().slice(0, 20).map(l => l.id) : []);
            renderRows();
        });
        $("#run-selected").onclick = () => runDialog([...state.checked]);
        renderRows();
    }
    if (d.sample) return;
    $("#hs-import").onclick = importHubSpot;
    $("#import-csv").onclick = importCSV;
    $("#add-lead").onclick = addLead;
}
function selectionInfo(rows) {
    const n = state.checked.size;
    $("#queue-count").textContent = n ? `${n} selected · 20 max` : `${rows.length} of ${state.data.leads.length} leads`;
    $("#run-selected").hidden = !n || state.data.sample;
    $("#run-selected").disabled = !!activeJob();
    if ($("#select-all")) {
        $("#select-all").checked = n > 0 && n === Math.min(rows.length, 20);
        $("#select-all").indeterminate = n > 0 && !$("#select-all").checked;
    }
}
function renderRows() {
    const rows = shownLeads();
    if (!rows.some(l => l.id === state.selected))
        state.selected = rows[0]?.id;
    $("#lead-list").innerHTML = rows.map(l => `<div class="lead-row ${l.id === state.selected ? "chosen" : ""}">
    ${state.data.sample ? "" : `<input type="checkbox" aria-label="Select ${E(l.company)}" data-check="${l.id}" ${state.checked.has(l.id) ? "checked" : ""}>`}
    <button data-lead="${l.id}" aria-pressed="${l.id === state.selected}">
      <span class="avatar tone-${l.company.charCodeAt(0) % 5}">${initials(l.company)}</span>
      <span class="row-name"><strong class="truncate">${E(l.company)}</strong><small>${l.stage === "Approved" ? "✓ " : ""}${l.stage}${l.stale ? " · Reassess" : ""}</small></span>
      ${badge(l.route)}
    </button></div>`).join("") || '<div class="empty-state">No matching leads. <button class="details-link" id="reset">Clear filters</button></div>';
    $("#reset")?.addEventListener("click", () => { resetFilters(); renderInbox(); });
    all("[data-check]").forEach(box => box.onchange = () => {
        if (box.checked && state.checked.size >= 20) {
            box.checked = false;
            toast("Select up to 20 leads at a time.");
            return;
        }
        if (box.checked)
            state.checked.add(box.dataset.check);
        else
            state.checked.delete(box.dataset.check);
        selectionInfo(rows);
    });
    all("[data-lead]").forEach(b => b.onclick = () => {
        state.selected = b.dataset.lead;
        all("[data-lead]").forEach(el => {
            el.parentElement.classList.toggle("chosen", el === b);
            el.setAttribute("aria-pressed", String(el === b));
        });
        renderDetail();
        if (innerWidth <= 820)
            $("#detail").scrollIntoView({ block: "start" });
    });
    selectionInfo(rows);
    renderDetail();
}
function evidence(run) {
    const byId = Object.fromEntries(run.profile.criteria.map(c => [c.id, c]));
    const sources = Object.fromEntries(run.sources.map(s => [s.id, s.title]));
    return [...run.assessments].sort((a, b) => (a.status === "met") - (b.status === "met")).map(a => {
        const c = byId[a.criterion_id];
        return `<details class="criterion" ${a.status !== "met" ? "open" : ""}>
      <summary>${E(c.label)} ${c.required ? '<span class="required">Required</span>' : ""}
      <span class="status ${a.status}">${labels[a.status]}</span></summary>
      <div><small>${groups[c.group]} · Weight ${c.weight}</small><p>${E(c.description)}</p>
      <p>${E(a.reason)}</p>${a.citations.map(x => `<blockquote>${E(x.quote)}<small>${E(sources[x.source_id])}</small></blockquote>`).join("")}</div></details>`;
    }).join("");
}
function scoreView(run) {
    return `<div class="scores">${Object.entries(groups).map(([k, name]) => {
        const s = run.result.dimensions[k], target = run.profile.thresholds[k];
        return `<div><small>${name}</small><strong>${s.low}${s.low === s.high ? "" : "–" + s.high}</strong>
      <svg role="img" aria-label="${name}, threshold ${target}" viewBox="0 0 100 8" preserveAspectRatio="none">
        <rect y="2" width="100" height="4" rx="1" fill="#e5eae9"/>
        <rect y="2" width="${s.high}" height="4" rx="1" fill="#aadace"/>
        <rect y="2" width="${s.low}" height="4" rx="1" fill="#078470"/>
        <path d="M${Math.min(99.5, target)} 0v8" stroke="#172f32" stroke-width="1"/>
      </svg><small>Target ${target}</small></div>`;
    }).join("")}</div>`;
}
function historyView(lead) {
    return lead.runs.map(run => `<details class="source-card"><summary>${E(run.result.route)} · ${E(run.method)} · ${E(date(run.created_at))}</summary>
    <p>Policy ${E(run.profile.version)} · ${E(run.profile.name)}</p>
    ${run.reviews.map(r => `<p><b>${E(r.route)}</b> · ${E(date(r.created_at))} · ${E(r.reason)}</p>`).join("")}
    ${run.usage?.model ? `<p>${E(run.usage.model)} · ${run.usage.input_tokens} tokens in / ${run.usage.output_tokens} out · ${run.usage.estimated_cost_usd == null ? "Cost unavailable" : "~$" + run.usage.estimated_cost_usd.toFixed(5)}</p>` : ""}
    ${evidence(run)}${sourceView(run.sources)}</details>`).join("");
}
function reviewDialog(lead, change) {
    const run = lead.latest_run;
    dialog(change ? "Change route" : "Confirm decision", `<form class="editor" id="decision">
    <h3>${E(lead.company)}</h3><p>Recommendation · ${E(run.result.route)}</p>
    <label>Route<select name="route">${state.data.routes.map(r => `<option ${lead.route === r ? "selected" : ""}>${E(r)}</option>`).join("")}</select></label>
    <p id="owner"></p><label>Decision note<textarea name="reason" rows="3" maxlength="1500" placeholder="Required when overriding a recommendation"></textarea></label>
    <p class="form-error" role="alert"></p><button type="submit" class="button primary">Save decision</button></form>`);
    const form = $("#decision");
    const route = form.elements.route;
    route.onchange = () => {
        $("#owner").textContent = "Owner · " + run.profile.owners[route.value] + (route.value === "Review needed" ? " · Stays in review" : "");
        form.elements.reason.required = route.value !== run.result.route;
    };
    route.onchange();
    form.onsubmit = async (e) => {
        e.preventDefault();
        const button = $("button", form);
        button.disabled = true;
        try {
            await api("/api/review/" + run.id, Object.fromEntries(new FormData(form)));
            $("#dialog").close();
            await refresh();
            toast(route.value === "Review needed" ? "Held for review." : "Decision saved for " + lead.company + ".");
        }
        catch (error) {
            $(".form-error", form).textContent = error.message;
            button.disabled = false;
        }
    };
}
async function renderDetail() {
    const id = state.selected, req = ++selectionRequest;
    const el = $("#detail");
    if (!id) {
        el.innerHTML = '<div class="empty-state">Select a lead to review its evidence.</div>';
        return;
    }
    el.innerHTML = '<p class="empty-state">Loading evidence…</p>';
    try {
        const l = await api("/api/lead/" + id);
        if (req !== selectionRequest || !el.isConnected)
            return;
        const run = l.latest_run, r = run?.result;
        const override = l.review && l.review.route !== r.route;
        const sample = state.data.sample;
        const history = l.runs.length ? historyView(l) : "<p>No previous assessments.</p>";
        const focus = r && run.assessments.find(a => a.status === "unknown" || a.status === "conflict");
        const criterion = focus && run.profile.criteria.find(c => c.id === focus.criterion_id);
        const next = l.next_step || (criterion ? criterion.question || "Check this criterion with the buyer. " + criterion.description : r?.questions[0]);
        el.innerHTML = `<header class="identity"><div><h2>${E(l.company)}</h2><small>
      ${l.record_id ? E(l.record_id) + " · " : ""}${l.website ? `<a href="${E(l.website)}" rel="noreferrer" target="_blank">${E(new URL(l.website).hostname)} ↗</a> · ` : ""}
      ${E(l.stage)}</small></div>
      <div class="actions">${run ? `<a class="button small" href="${prefix}/api/brief/${id}" download>${down} Brief</a>` : ""}
      ${run && !l.stale ? '<button class="button small" id="assess">Reassess</button>' : ""}</div></header>
      <div class="detail-body">
      ${l.stale ? `<div class="unknown-note">The policy changed. This result is excluded from approved exports.
        ${l.can_rescore ? '<button class="button small" id="rescore">Rescore saved evidence</button>' : "Run a fresh assessment."}</div>` : ""}
      ${r ? `<div class="recommend"><div class="route-line">${badge(l.route)}<span>Owner · ${E(run.profile.owners[l.route])}</span></div>
        <p>${E(override ? l.review.reason : r.reason)}</p>
        ${override ? `<small>Original recommendation · ${E(r.route)}</small>` : ""}
        ${next && !l.stale ? `<div class="next"><b>Next step</b> ${E(next)}</div>` : ""}</div>
        ${scoreView(run)}
        <div class="subtabs">${["Evidence", "Sources", "History"].map((s, i) => `<button data-tab="${i}" aria-pressed="${i === 0}">${s}${i === 2 ? " (" + l.runs.length + ")" : ""}</button>`).join("")}</div>` : ""}
      ${hubspotCard(l)}
      <section data-pane="0">
        <h3 class="cap">Inbound inquiry</h3>
        <blockquote>${E(l.inquiry || "No inquiry supplied. Public sources can establish customer fit only.")}</blockquote>
        ${r ? `${warningsView(run.warnings)}<div class="cap">Criteria · ${r.coverage}% known</div>${evidence(run)}
          <p class="scores-note">Scores show points out of 100. The lighter segment shows potential points from unresolved evidence.</p>` : ""}
      </section>
      <section data-pane="1" ${run ? "hidden" : ""}>${r ? sourceView(run.sources) : ""}
        <div id="research-result">${l.research.sources ? sourceView(l.research.sources) + warningsView(l.research.warnings) : ""}</div>
        ${l.website && !sample ? '<button class="button" id="research-only">Fetch website evidence</button>' : ""}
      </section>
      <section data-pane="2" hidden>${history}</section></div>
      <div class="decision-bar">
        ${!sample ? '<button class="button" id="single-run">Run AI</button>' : "<small>Fictional inquiry</small>"}
        ${run && !l.stale ? `<button class="button" id="change-route">Change route</button>
          ${l.stage === "Approved" ? '<span class="approved">✓ Approved</span>' : `<button class="button primary" id="accept">${tick}${l.route === "Review needed" ? "Hold for review" : "Confirm route"}</button>`}` :
            '<button class="button primary" id="manual-open">Assess manually</button>'}
      </div>`;
        all("[data-tab]", el).forEach(b => b.onclick = () => {
            all("[data-tab]", el).forEach(x => x.setAttribute("aria-pressed", String(b === x)));
            all("[data-pane]", el).forEach(x => x.hidden = x.dataset.pane !== b.dataset.tab);
        });
        $("#hs-settings")?.addEventListener("click", () => go("settings"));
        $("#hs-task")?.addEventListener("click", () => taskHubSpot(l));
        $("#accept")?.addEventListener("click", () => reviewDialog(l, false));
        $("#change-route")?.addEventListener("click", () => reviewDialog(l, true));
        $("#single-run")?.addEventListener("click", () => runDialog([id]));
        $("#assess")?.addEventListener("click", () => manualDialog(id));
        $("#manual-open")?.addEventListener("click", () => manualDialog(id));
        $("#rescore")?.addEventListener("click", async (e) => {
            e.target.disabled = true;
            try {
                await api("/api/rescore/" + run.id, { profile_version: state.data.profile.version });
                await refresh();
                toast("Rescored locally. Review the new recommendation.");
            }
            catch (error) {
                toast(error.message);
                e.target.disabled = false;
            }
        });
        $("#research-only")?.addEventListener("click", async (e) => {
            const button = e.currentTarget;
            button.disabled = true;
            button.textContent = "Researching…";
            try {
                const data = await api("/api/research/" + id, {});
                if (req === selectionRequest && el.isConnected)
                    $("#research-result").innerHTML = sourceView(data.sources) + warningsView(data.warnings);
                toast(data.sources.length + " website pages collected.");
            }
            catch (error) {
                toast(error.message);
            }
            finally {
                button.disabled = false;
                button.textContent = "Fetch website evidence";
            }
        });
    }
    catch (error) {
        if (req === selectionRequest)
            el.textContent = error.message;
    }
}
function warningsView(warnings) {
    return warnings?.length ? `<div class="unknown-note"><strong>Research / validation notes</strong><ul>${warnings.map(w => `<li>${E(w)}</li>`).join("")}</ul></div>` : "";
}
function sourceView(sources) {
    return `<div class="criteria"><div class="section-label">SOURCE SNAPSHOTS</div>${sources.map(s => `<details class="source-card"><summary>${E(s.title)} · ${E(s.id)}</summary><small>${E(date(s.retrieved_at))} · ${E(s.kind)}</small>${s.url ? `<p><a href="${E(s.url)}" target="_blank" rel="noreferrer">Open source ↗</a></p>` : ""}<p>${E(s.text)}</p></details>`).join("")}</div>`;
}
function addLead() {
    dialog("Add a lead", `<form id="lead-form" class="editor">
        <p class="dialog-intro">Supply a company website, an inbound inquiry, or both. Importing a lead does not make any external requests.</p>
        <label>Company<input name="company" required maxlength="120" placeholder="Company name"></label>
        <label>Source record ID (optional)<input name="record_id" maxlength="120"></label>
        <label>Website<input name="website" maxlength="2000" placeholder="https://company.com"></label>
        <label>Inquiry / notes<textarea name="inquiry" rows="6" maxlength="12000" placeholder="Paste the inquiry and any directly supplied facts. Avoid including information you do not want sent to your AI provider."></textarea></label>
        <p class="form-error" role="alert"></p>
        <button class="button primary" type="submit">Add to inbox</button></form>`, () => {
        $("#lead-form").onsubmit = async (e) => {
            e.preventDefault();
            const form = e.currentTarget;
            const button = $("button", form);
            button.disabled = true;
            try {
                const result = await api("/api/leads", Object.fromEntries(new FormData(form)));
                if (result.added[0])
                    state.selected = result.added[0];
                resetFilters();
                $("#dialog").close();
                await refresh();
                toast(result.skipped ? "This exact lead already exists; no duplicate added." : "Lead added. Choose when to research or qualify it.");
            }
            catch (error) {
                $(".form-error", form).textContent = error.message;
                button.disabled = false;
            }
        };
    });
}
function importCSV() {
    let content = "";
    dialog("Import your leads", `<form class="editor" id="csv-form">
        <p class="dialog-intro">UTF-8 CSV, up to 100 leads and 1.5 MB. Columns: <strong>company</strong>, <strong>website</strong>, <strong>inquiry</strong>. Company plus website or inquiry is required. Optional <strong>record_id</strong> preserves your CRM identifier. Other columns are ignored.</p><a class="details-link" href="${prefix}/api/template.csv" download>Download an example CSV ↓</a>
        <label class="file-label">Choose CSV<input type="file" id="csv-file" accept=".csv,text/csv" required></label>
        <div id="csv-preview"></div>
        <p class="form-error" role="alert"></p>
        <button class="button primary" id="csv-import" type="submit" disabled>Import leads</button></form>`, () => {
        $("#csv-file").onchange = async (e) => {
            const file = e.target.files[0];
            $("#csv-import").disabled = true;
            $(".form-error", $("#csv-form")).textContent = "";
            if (!file)
                return;
            try {
                if (file.size > 1500000)
                    throw new Error("Choose a file smaller than 1.5 MB.");
                content = await file.text();
                const preview = await api("/api/import-preview", { csv: content });
                $("#csv-preview").innerHTML = `<div class="method-note"><strong>${preview.rows.filter(r => !r.duplicate).length} new · ${preview.rows.filter(r => r.duplicate).length} duplicates</strong>
        <ul>${preview.rows.slice(0, 5).map(l => `<li>${E(l.company)} · ${l.duplicate ? "Duplicate" : l.website ? "Website" : "Inquiry only"}</li>`).join("")}</ul>Exact duplicates are skipped. No research runs until you request it.</div>`;
                $("#csv-import").disabled = false;
            }
            catch (error) {
                $(".form-error", $("#csv-form")).textContent = error.message;
            }
        };
        $("#csv-form").onsubmit = async (e) => {
            e.preventDefault();
            $("#csv-import").disabled = true;
            try {
                const result = await api("/api/import", { csv: content });
                state.selected = result.added[0] || state.selected;
                resetFilters();
                $("#dialog").close();
                await refresh();
                toast(`${result.added.length} leads imported; ${result.skipped} duplicates skipped.`);
            }
            catch (error) {
                $(".form-error", e.target).textContent = error.message;
                $("#csv-import").disabled = false;
            }
        };
    });
}
function runDialog(ids) {
    if (!ids.length) {
        toast("Select at least one lead.");
        return;
    }
    if (!state.data.profile) {
        go("profile");
        toast("Define your product first.");
        return;
    }
    if (!state.data.connection.key_available) {
        go("settings");
        toast("Connect your API key to run AI qualification.");
        return;
    }
    dialog("Run qualification", `<form id="run-form" class="editor">
        <p class="dialog-intro"><strong>${ids.length} lead${ids.length === 1 ? "" : "s"}</strong> · ${E(state.data.connection.model)}<br>Your product criteria and selected inquiry text will be sent to OpenAI. Website evidence is included when the option below is enabled.</p>
        <label class="check-label"><input type="checkbox" name="research" checked>Research company websites (up to 3 public pages per lead)</label>
        <p class="scores-note">One model request per lead, up to 5,000 output tokens. Provider charges apply to your account. Token usage and estimated cost are recorded after successful calls. Failed or timed-out calls may still be billed. No automatic retries.</p>
        <label class="check-label attestation"><input type="checkbox" name="consent" required>I authorize sending these inquiries and collected website excerpts to OpenAI using my API account.</label>
        <p class="form-error" role="alert"></p>
        <button class="button primary" type="submit">Start qualification</button></form>`, () => {
        $("#run-form").onsubmit = async (e) => {
            e.preventDefault();
            const form = e.currentTarget;
            const button = $("button", form);
            button.disabled = true;
            const data = new FormData(form);
            try {
                await api("/api/jobs", { lead_ids: ids, fetch_website: data.has("research"), consent: data.has("consent") });
                $("#dialog").close();
                state.checked.clear();
                state.page = "runs";
                await refresh();
            }
            catch (error) {
                $(".form-error", form).textContent = error.message;
                button.disabled = false;
            }
        };
    });
}
async function manualDialog(id) {
    if (!state.data.profile) {
        go("profile");
        toast("Define your product first.");
        return;
    }
    try {
        const detail = await api(`/api/lead/${id}`), profile = state.data.profile;
        const sources = [...(detail.inquiry ? [{ id: "inquiry", title: "Inquiry / notes", text: detail.inquiry }] : []), ...(detail.research.sources || [])];
        const sourceOptions = () => sources.map(s => `<option value="${E(s.id)}">${E(s.title)}</option>`).join("");
        dialog("Assess the evidence", `<form id="manual-form" class="editor">
        <p class="dialog-intro">Apply your criteria without an AI call. For every known assessment, copy a supporting quote of at least 8 characters from a source below. Intent and readiness require inquiry evidence. A conflict needs two different quotes.</p>
        <details class="source-card"><summary>Available evidence (${sources.length})</summary>${sources.map(s => `<h3>${E(s.title)} · ${E(s.id)}</h3>
        <p class="source-text">${E(s.text)}</p>`).join("") || "No evidence available. Fetch website evidence or add an inquiry first."}</details>${profile.criteria.map(c => `<fieldset class="manual-criterion" data-id="${E(c.id)}"><legend>${E(c.label)} · ${groups[c.group]}</legend>
        <p class="scores-note">${E(c.description)}</p>
        <label>Status<select name="status"><option value="unknown">Unknown</option><option value="met">Met</option><option value="not_met">Not met</option><option value="conflict">Conflicting evidence</option></select></label>
        <label>Reason<textarea name="reason" rows="2" maxlength="1500" placeholder="Optional explanation"></textarea></label>
        <div class="citation-input">
        <label>Source<select name="source">${sourceOptions()}</select></label>
        <label>Verbatim supporting quote<textarea name="quote" rows="2" maxlength="1500"></textarea></label></div>
        <details><summary>Second citation (for a conflict)</summary>
        <label>Second source<select name="source2">${sourceOptions()}</select></label>
        <label>Second quote<textarea name="quote2" rows="2" maxlength="1500"></textarea></label></details></fieldset>`).join("")}<p class="form-error" role="alert"></p>
        <button class="button primary" type="submit">Save assessment & route</button></form>`, () => {
            $("#manual-form").onsubmit = async (e) => {
                e.preventDefault();
                const form = e.currentTarget, button = $("button", form);
                button.disabled = true;
                const assessments = [...form.querySelectorAll("fieldset")].map(field => {
                    const get = name => $(`[name=${name}]`, field).value;
                    const citations = [];
                    if (get("quote"))
                        citations.push({ source_id: get("source"), quote: get("quote") });
                    if (get("quote2"))
                        citations.push({ source_id: get("source2"), quote: get("quote2") });
                    return { criterion_id: field.dataset.id, status: get("status"), reason: get("reason").trim() || (get("status") === "unknown" ? "No supporting evidence supplied." : "Reviewer assessment based on the cited text."), citations };
                });
                try {
                    await api(`/api/manual/${id}`, { assessments, profile_version: profile.version });
                    $("#dialog").close();
                    await refresh();
                    toast("Assessment saved. Check the resulting route.");
                }
                catch (error) {
                    $(".form-error", form).textContent = error.message;
                    button.disabled = false;
                }
            };
        });
    }
    catch (error) {
        toast(error.message);
    }
}
function readProfileForm() {
    const form = $("#profile-form");
    if (!form)
        return state.draft;
    const data = new FormData(form);
    const criteria = [...form.querySelectorAll(".criterion-editor")].map(field => ({ id: field.dataset.id, group: $("[name=group]", field).value, label: $("[name=label]", field).value, description: $("[name=definition]", field).value, question: $("[name=question]", field).value, weight: Number($("[name=weight]", field).value), required: $("[name=required]", field).checked }));
    return { name: data.get("name"), description: data.get("description"), customer: data.get("customer"), criteria, thresholds: Object.fromEntries(Object.keys(groups).map(g => [g, Number(data.get("threshold-" + g))])), owners: Object.fromEntries(state.data.routes.map((r, i) => [r, data.get("owner-" + i)])) };
}
function renderProfile() {
    const profile = state.draft || state.data.profile || state.data.starter;
    $("#app").innerHTML = hero("Routing policy", "Define what qualifies an inquiry for each team.", `<a class="button" href="${prefix}/api/profile.json" download>${down} Export saved policy</a>`) +
        `<form id="profile-form" class="editor">
        <div class="article-grid">
        <section class="panel article">
        <h2>Product and customer</h2>
        <label>Product name<input name="name" required maxlength="100" value="${E(profile.name)}" placeholder="e.g. Acme Analytics"></label>
        <label>Product description & prerequisites<textarea name="description" required maxlength="2500" rows="5" placeholder="What does the product do? What does a customer need to use it?">${E(profile.description)}</textarea></label>
        <label>Ideal customer profile<textarea name="customer" required maxlength="2500" rows="5" placeholder="Who benefits most? Include industry, business model, scale, or specific problems where relevant.">${E(profile.customer)}</textarea></label>
        <label class="file-label">Or import a product profile<input type="file" id="profile-file" accept=".json,application/json"></label></section>
        <section class="panel article">
        <h2>Score thresholds</h2>
        <p>Scores within each group are normalized to 100. A “must meet” criterion is required in addition to the score threshold.</p>
        <div class="threshold-grid">${Object.entries(groups).map(([g, label]) => `<label>${label} threshold<input type="number" name="threshold-${g}" min="1" max="100" step="1" required value="${profile.thresholds[g]}"></label>`).join("")}</div>
        <details class="policy"><summary>How routes are chosen</summary><ol>
        <li>Conflicting evidence → Review needed.</li>
        <li>Required fit fails, or fit cannot reach the threshold → Not a fit.</li>
        <li>Fit remains uncertain → Review needed.</li>
        <li>Fit established, intent fails → Nurture.</li>
        <li>Intent or readiness remains unconfirmed → Discovery.</li>
        <li>All requirements met → Sales ready.</li></ol></details>
        <h3>Owners for each route</h3>${state.data.routes.map((r, i) => `<label>${E(r)}<input name="owner-${i}" maxlength="100" required value="${E(profile.owners[r])}"></label>`).join("")}</section></div>
        <section class="panel article criteria">
        <div class="panel-heading">
        <div>
        <h2>Evidence criteria</h2>
        <p>Use 3–12 criteria with at least one per group. Use clear, positive statements that can be met or not met.</p></div>
        <button id="add-criterion" class="button" type="button">+ Add criterion</button></div>
        <div id="criteria-editors">${profile.criteria.map(c => `<fieldset class="criterion-editor" data-id="${E(c.id)}">
        <div class="criterion-top">
        <label>Group<select name="group">${Object.entries(groups).map(([g, label]) => `<option value="${g}" ${c.group === g ? "selected" : ""}>${label}</option>`).join("")}</select></label>
        <label>Label<input name="label" required maxlength="100" value="${E(c.label)}"></label>
        <label>Weight<input name="weight" required type="number" min="1" max="100" step="1" value="${c.weight}"></label>
        <button class="icon-button remove-criterion" type="button" aria-label="Remove ${E(c.label)}">×</button></div>
        <label>What evidence would establish this?<textarea name="definition" required rows="2" maxlength="700">${E(c.description)}</textarea></label>
        <label>Follow-up question (optional)<input name="question" maxlength="300" value="${E(c.question)}" placeholder="What would you ask if this is unclear?"></label>
        <label class="check-label"><input name="required" type="checkbox" ${c.required ? "checked" : ""}>Must meet this criterion to pass its group</label>
        <p class="scores-note">Fit can use website or inquiry evidence. Intent and readiness require direct inquiry / notes evidence.</p></fieldset>`).join("")}</div>
        <p class="form-error" id="profile-error" role="alert"></p>
        <div class="profile-save">
        <button type="button" id="discard" class="button">Reset form</button><span>Changes keep previous results in history.</span>
        <button class="button primary" type="submit">${state.data.leads.some(l => l.latest_run) ? "Preview changes" : "Save policy"}</button></div></section></form>`;
    $("#profile-form").addEventListener("input", () => { state.draft = readProfileForm(); });
    $("#profile-form").addEventListener("change", () => { state.draft = readProfileForm(); });
    $("#add-criterion").onclick = () => {
        state.draft = readProfileForm();
        if (state.draft.criteria.length >= 12) {
            toast("Use at most 12 criteria.");
            return;
        }
        state.draft.criteria.push({ id: "c" + Date.now(), group: "fit", label: "New criterion", description: "", weight: 25, required: false });
        renderProfile();
    };
    document.querySelectorAll(".remove-criterion").forEach(b => b.onclick = () => {
        const id = b.closest("fieldset").dataset.id;
        state.draft = readProfileForm();
        state.draft.criteria = state.draft.criteria.filter(c => c.id !== id);
        renderProfile();
    });
    $("#profile-file").onchange = async (e) => {
        const file = e.target.files[0];
        if (!file)
            return;
        try {
            if (file.size > 50000)
                throw new Error("Use a profile smaller than 50 KB.");
            const data = JSON.parse(await file.text());
            const result = await api("/api/profile-preview", data);
            state.draft = result;
            renderProfile();
            toast("Profile loaded for review. Save it to apply to future runs.");
        }
        catch (error) {
            $("#profile-error").textContent = error.message;
        }
    };
    $("#discard").onclick = () => { state.draft = null; renderProfile(); };
    $("#profile-form").onsubmit = async (e) => {
        e.preventDefault();
        const proposal = readProfileForm();
        const button = $("button[type=submit]", e.target);
        button.disabled = true;
        try {
            const preview = await api("/api/impact", proposal);
            if (!preview.rows.length) {
                await savePolicy(proposal);
                return;
            }
            const changed = preview.rows.filter(r => !r.same_version);
            const moves = changed.filter(r => r.after && (r.before !== r.after || r.previous_owner !== r.owner));
            const fresh = changed.filter(r => !r.after);
            const unchanged = changed.filter(r => r.after && r.before === r.after && r.previous_owner === r.owner);
            const ordered = [...moves, ...fresh, ...unchanged];
            dialog("Policy impact", `<p>Assessed · ${preview.rows.length} &nbsp; Changed route or owner · ${moves.length} &nbsp; Reassess · ${fresh.length}</p>
        <p class="scores-note">Compares recommendations before reviewer overrides. Saving leaves ${changed.length} outdated ${changed.length === 1 ? "result" : "results"}. Review new results before export.</p>
        <div class="comparison">${ordered.map(r => `<div class="compare"><b>${E(r.company)}</b><span>${E(r.before)}<small>${E(r.previous_owner)}</small></span><span>→</span><span>${E(r.after || "Reassess")}<small>${E(r.owner)}</small></span></div>`).join("") || "<p>All assessed leads already use this policy.</p>"}</div>
        <p class="form-error" id="impact-error"></p>
        <div class="actions"><button class="button" id="back">Keep editing</button><button class="button primary" id="apply">Save policy</button></div>`);
            $("#back").onclick = () => $("#dialog").close();
            $("#apply").onclick = async (e) => {
                e.target.disabled = true;
                try {
                    await savePolicy(proposal);
                }
                catch (error) {
                    $("#impact-error").textContent = error.message;
                    e.target.disabled = false;
                }
            };
        }
        catch (error) {
            $("#profile-error").textContent = error.message;
        }
        finally {
            button.disabled = false;
        }
    };
}
async function savePolicy(proposal) {
    await api("/api/profile", proposal);
    $("#dialog").close();
    state.draft = null;
    state.page = "inbox";
    resetFilters();
    await refresh();
    toast("Routing policy saved.");
}
function hubspotSettings() {
    const portal = state.data.hubspot.portal;
    return `<section class="panel article">
      <h2>HubSpot</h2>
      <div class="method-note">${portal ? "Connected to developer test account " + E(portal) : "Developer test accounts only"}</div>
      <p>Import one contact’s company and message by ID. After review, preview a task for the contact owner. Nothing is sent automatically.</p>
      <form id="hubspot-connect" class="editor">
      ${portal ? "" : `<label>Hub ID<input name="portal" inputmode="numeric" pattern="[1-9][0-9]*" required></label>
      <label>Private app token<input type="password" name="token" required autocomplete="off" maxlength="1000"></label>
      <p class="scores-note">Use a test token with account information and contact read access. Creating tasks also requires write access. The token stays in server memory until disconnect or shutdown.</p>`}
      <p class="form-error" role="alert"></p>
      <button class="button ${portal ? "" : "primary"}" type="submit">${portal ? "Disconnect HubSpot" : "Verify test account"}</button>
      </form></section>`;
}
function hubspotSubmit(form, work) {
    form.onsubmit = async event => {
        event.preventDefault();
        const button = $("button[type=submit]", form), error = $(".form-error", form);
        error.textContent = "";
        button.disabled = true;
        try { await work(Object.fromEntries(new FormData(form))); }
        catch (e) { error.textContent = e.message; }
        finally { button.disabled = false; }
    };
}
function importHubSpot() {
    const portal = state.data.hubspot.portal;
    if (!portal) return go("settings");
    dialog("Import from HubSpot", `<form class="editor" id="hubspot-in">
      <p class="method-note">Test account ${E(portal)} · Read only</p>
      <label>Contact record ID<input name="contact" inputmode="numeric" pattern="[1-9][0-9]*" required></label>
      <div id="hs-source"></div><p class="form-error" role="alert"></p>
      <button class="button primary" type="submit">Preview inquiry</button></form>`);
    const form = $("#hubspot-in"), input = form.elements.contact;
    let snapshot;
    hubspotSubmit(form, async data => {
        if (!snapshot) {
            input.readOnly = true;
            try {
                const info = await api("/api/hubspot/inspect", {portal, ...data});
                $("#hs-source", form).innerHTML = `<h3>${E(info.company)}</h3><blockquote>${E(info.inquiry)}</blockquote>
                  <p>Contact owner ID · ${E(info.owner || "Unassigned")}</p>
                  <p class="scores-note">Save a local copy. An identical inquiry reopens the existing record.</p>`;
                snapshot = info.snapshot;
                $("button", form).textContent = "Import or open inquiry";
            } finally { input.readOnly = !!snapshot; }
            return;
        }
        const result = await api("/api/hubspot/import", {portal, ...data, snapshot});
        $("#dialog").close();
        state.selected = result.id;
        resetFilters();
        await refresh();
        toast(result.existing ? "Opened the existing inquiry." : "HubSpot inquiry imported.");
    });
}
function hubspotCard(l) {
    const link = l.hubspot;
    if (!link) return "";
    const connected = state.data.hubspot.portal === link.portal;
    const eligible = l.stage === "Approved" && ["Sales ready", "Discovery"].includes(l.route);
    const info = link.task ? "Recorded task " + E(link.task) : link.due ? "Check pending submission" :
        eligible ? "Review a task for the contact owner." : "A task requires an approved Sales ready or Discovery route.";
    return `<div class="method-note"><b>HubSpot · ${E(link.portal)} / ${E(link.contact)}</b>
        <p>${info}</p>${!connected ? '<button id="hs-settings" class="button small">Connect in Settings</button>' :
        eligible ? `<button id="hs-task" class="button small">${link.due ? "Check task" : "Preview follow-up"}</button>` : ""}</div>`;
}
function taskHubSpot(lead) {
    const {portal, contact, due} = lead.hubspot;
    dialog("HubSpot follow-up", `<form class="editor" id="hs-out">
        <p class="method-note">Test account ${E(portal)} · Contact ${E(contact)}</p>
        <label>Due in your local time<input name="time" type="datetime-local" required></label>
        <div id="hs-plan"></div><p class="form-error" role="alert"></p>
        <button class="button primary" type="submit">${due ? "Check existing task" : "Preview task"}</button></form>`);
    const form = $("#hs-out"), input = form.elements.time, button = $("button", form);
    const when = due ? new Date(due) : new Date(Date.now() + 86400000);
    input.value = new Date(when.getTime() - when.getTimezoneOffset()*60000).toISOString().slice(0,16);
    input.readOnly = !!due;
    let plan;
    hubspotSubmit(form, async data => {
        const sending = !!plan;
        const time = due || new Date(data.time).toISOString();
        input.readOnly = true;
        let result;
        try {
            result = await api("/api/hubspot/" + (sending ? "send" : "preview"), {
                id: lead.id, portal, due: time, proof: plan?.proof, confirm: sending
            });
        } catch (e) {
            input.readOnly = !!due;
            plan = null;
            button.textContent = "Recheck task";
            $("#hs-plan", form).replaceChildren();
            throw e;
        }
        const f = result.fields;
        $("#hs-plan", form).innerHTML = `<h3>${E(f.hs_task_subject)}</h3><blockquote>${E(f.hs_task_body)}</blockquote>
          <p>To do · Not started · Contact owner ID ${E(f.hubspot_owner_id)}</p>
          <p class="scores-note">This will not change the contact, its owner or its lifecycle stage.</p>`;
        if (result.status === "ready") {
            plan = result;
            button.textContent = "Create one linked task";
        } else {
            button.hidden = true;
            $("#hs-plan", form).insertAdjacentHTML("beforeend", `<div class="method-note">${result.status === "created" ? "Created and verified" : "Already linked. No duplicate created."}
              <a target="_blank" rel="noreferrer" href="https://app.hubspot.com/tasks/${E(portal)}/view/all/task/${E(result.task)}">Open task ${E(result.task)} ↗</a></div>`);
            await renderDetail();
        }
    });
}

function renderSettings() {
    const connection = state.data.connection;
    $("#app").innerHTML = hero("Settings", "Manage optional connections for this session.", '<a class="button" href="/sample">Explore sample inbox</a>') +
        `<div class="article-grid">
        <section class="panel article">
        <h2>OpenAI connection</h2>
        <div class="method-note">${connection.key_available ? "An API key is loaded. It will be used when you explicitly start a run. Availability is verified on your first request." : "No API key is loaded. Add one below to enable live AI qualification."}</div>
        <form id="connection-form" class="editor">
        <label>API key<input name="api_key" type="password" autocomplete="off" maxlength="600" placeholder="${connection.key_available ? "Leave blank to keep the current key" : "Paste your API key here"}"></label>
        <label>Model ID<input name="model" value="${E(connection.model)}" required maxlength="100"></label>
        <p class="scores-note">Default: gpt-4.1-mini. Other models must support the Responses API and strict structured outputs. Your account must have access to the selected model.</p>
        <p class="form-error" role="alert"></p>
        <div class="detail-actions">
        <button type="submit" class="button primary">Save connection</button>
        <button type="button" class="button" id="clear-key" ${!connection.key_available ? "disabled" : ""}>Remove key from memory</button></div></form></section>
        ${hubspotSettings()}
        <section class="panel article">
        <h2>What leaves your computer?</h2>
        <ul>
        <li>Website research visits the supplied company's public HTTPS pages. Up to three readable pages are collected, with source links and timestamps.</li>
        <li>AI qualification sends your product profile, company name, inquiry / notes, and any collected website text to OpenAI.</li>
        <li>Each run asks you to authorize that transfer. Importing a CSV, editing criteria, and reviewing results do not call the provider.</li>
        <li>The API key is held in the local server's memory. It is never returned to the browser, written to the database, or included in exports.</li></ul>
        <h3>Costs and limits</h3>
        <p>Up to 20 leads per run, one model request per lead, and 5,000 output tokens per request. There is no automatic retry. You can cancel remaining leads while the current request finishes.</p>
        <p>Estimated costs use reference rates for the default model, exclude discounts, and are not a bill. Your provider's usage page is authoritative. Set account spending controls there.</p>
        <h3>Local use</h3>
        <p>This is a single-user local tool. Keep it on localhost. It is not a hosted multi-user service.</p></section></div>`;
    hubspotSubmit($("#hubspot-connect"), async data => {
        const disconnect = !!state.data.hubspot.portal;
        if (!disconnect) $("#hubspot-connect").elements.token.value = "";
        await api("/api/hubspot/" + (disconnect ? "disconnect" : "connect"), data);
        await refresh();
        toast(disconnect ? "Disconnected from HubSpot." : "Test portal verified. Import a contact from the inbox.");
    });
    $("#connection-form").onsubmit = async (e) => {
        e.preventDefault();
        const form = e.currentTarget, button = $("button[type=submit]", form);
        button.disabled = true;
        try {
            await api("/api/connection", Object.fromEntries(new FormData(form)));
            $("[name=api_key]", form).value = "";
            await refresh();
            toast("Connection saved. The key stays in server memory.");
        }
        catch (error) {
            $(".form-error", form).textContent = error.message;
            button.disabled = false;
        }
    };
    $("#clear-key").onclick = async () => {
        try {
            await api("/api/connection", { clear_key: true });
            await refresh();
            toast("Key removed from this server session.");
        }
        catch (error) {
            toast(error.message);
        }
    };
}
function renderRuns() {
    const jobs = state.data.jobs, byId = Object.fromEntries(state.data.leads.map(l => [l.id, l.company]));
    $("#app").innerHTML = hero("AI runs", "Inspect progress, cancellations and errors for the last 50 batches.") +
        (jobs.length ? jobs.map(job => `<section class="panel article job-card">
        <div class="job-heading">
        <div>
        <h2>${E(job.status.replaceAll("_", " "))}</h2>
        <p>${E(date(job.created_at))} · ${E(job.model)} · ${job.items.length} lead${job.items.length === 1 ? "" : "s"} · profile ${E(job.profile_version)}</p></div>${job.status === "running" ? `<button class="button" data-cancel="${E(job.id)}">Cancel remaining</button>` : ""}</div><progress class="job-progress" max="${job.items.length}" value="${job.items.filter(i => !["running", "queued"].includes(i.status)).length}" aria-label="Job progress"></progress>${job.message ? `<div class="unknown-note">${E(job.message)}</div>` : ""}${job.items.map(item => `<div class="job-item">
        <div><strong>${E(byId[item.lead_id] || item.lead_id)}</strong>
        <p>${E(item.error || "")}</p></div><span>${E(item.status)}</span>${item.status === "completed" ? `<button class="details-link" data-result="${E(item.lead_id)}">View result →</button>` : ""}</div>`).join("")}</section>`).join("") : '<div class="panel empty-state"><h3>No AI jobs yet</h3>Add leads, connect your API account, and select the leads you want to qualify. Manual assessments appear in each lead’s history.</div>');
    document.querySelectorAll("[data-cancel]").forEach(b => b.onclick = async () => {
        try {
            const result = await api(`/api/cancel/${b.dataset.cancel}`, {});
            toast(result.message);
        }
        catch (error) {
            toast(error.message);
        }
    });
    document.querySelectorAll("[data-result]").forEach(b => b.onclick = () => {
        state.selected = b.dataset.result;
        resetFilters();
        go("inbox");
    });
}
all("[data-page]").forEach(button => button.onclick = () => go(button.dataset.page));
window.addEventListener("beforeunload", e => {
    if (state.draft) {
        e.preventDefault();
        e.returnValue = "";
    }
});
refresh().catch(error => {
    $("#app").innerHTML = `<section class="empty-state"><h2>Workspace unavailable</h2><p>${E(error.message)}</p>Restart the local server and refresh this page.</section>`;
});
