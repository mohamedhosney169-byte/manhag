/* ==========================================================================
   games.js — الألعاب التعليمية: اختيار من متعدد، توصيل، ترتيب + منشئ لعبة
   ========================================================================== */

import { focusLayer, listState, listReady } from "./ui.js";

function esc(v) {
  return String(v == null ? "" : v).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

const KINDS = {
  mcq: { label: "اختيار من متعدد", hint: "كل سطر: السؤال | اختيار١ | اختيار٢ | اختيار٣ | رقم الإجابة الصحيحة (يبدأ من 1)" },
  match: { label: "توصيل", hint: "كل سطر: الطرف الأول = الطرف التاني" },
  order: { label: "ترتيب", hint: "كل سطر خطوة، وبالترتيب الصح من فوق لتحت" }
};

function shuffle(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/* ------------------------------ اللعب ------------------------------ */
export function playGame(game, onDone, opts = {}) {
  const wrap = document.createElement("div");
  wrap.className = "presenter";
  wrap.innerHTML = `
    <div class="presenter__bar">
      <strong>${esc(game.title)}</strong>
      <div class="row" style="gap:.4rem">
        <span class="badge badge--active" data-g-score>0</span>
        <button class="btn btn--danger btn--sm" type="button" data-g-close>خروج</button>
      </div>
    </div>
    <div class="presenter__stage" style="align-items:flex-start;justify-content:center">
      <div class="card" style="max-width:760px;width:100%" data-g-body></div>
    </div>`;
  document.body.appendChild(wrap);
  const body = wrap.querySelector("[data-g-body]");
  const scoreEl = wrap.querySelector("[data-g-score]");
  const close = () => { wrap.remove(); releaseFocus(); };
  const releaseFocus = focusLayer(wrap, game.title || "اللعبة", close);
  wrap.querySelector("[data-g-close]").addEventListener("click", close);

  const data = game.data || {};
  const answers = [];
  let score = 0;
  let total = 0;

  let finishing = false;
  const finish = async () => {
    if (finishing || !wrap.isConnected) return;
    finishing = true;
    let message = `نتيجة المعاينة ${score} من ${total}`;
    let failed = false;
    if (onDone) {
      body.innerHTML = '<p class="empty" role="status">جاري حفظ النتيجة…</p>';
      try {
        const res = await onDone(answers);
        if (res?.score == null || res?.total == null || !Number.isFinite(Number(res.score)) || !Number.isFinite(Number(res.total))) throw new Error("invalid response");
        message = `نتيجتك ${Number(res.score)} من ${Number(res.total)}`;
      } catch {
        failed = true;
        message = "تعذّر تأكيد حفظ النتيجة. ارجع لقائمة الألعاب وتأكد إن اللعبة لسه متاحة.";
      }
    }
    if (!wrap.isConnected) return;
    body.innerHTML = `
      <div class="card__head"><div><h3>خلصت اللعبة</h3><p class="muted small" role="status">${esc(message)}</p></div></div>
      <div style="padding:0 1rem 1rem">
        <button class="btn btn--primary" type="button" data-g-again>${failed ? "رجوع لقائمة الألعاب" : "العب تاني"}</button>
      </div>`;
    body.querySelector("[data-g-again]").focus();
    body.querySelector("[data-g-again]").addEventListener("click", () => { close(); if (!failed) playGame(game, onDone, opts); });
  };

  if (game.kind === "mcq") {
    const items = data.items || [];
    total = items.length;
    let i = 0;
    const draw = () => {
      if (!wrap.isConnected) return;
      if (i >= items.length) { finish(); return; }
      const it = items[i];
      body.innerHTML = `
        <div class="card__head"><div><h3>${esc(it.q)}</h3><p class="muted small">سؤال ${i + 1} من ${items.length}</p></div></div>
        <div style="padding:0 1rem 1rem;display:flex;flex-direction:column;gap:.5rem">
          ${(it.options || []).map((o, k) => `<button class="btn btn--ghost" type="button" data-opt="${k}">${esc(o)}</button>`).join("")}
        </div>`;
      if (i > 0) { const heading = body.querySelector("h3"); heading.tabIndex = -1; heading.focus(); }
      body.querySelectorAll("[data-opt]").forEach((b) => b.addEventListener("click", () => {
        const k = Number(b.dataset.opt);
        answers[i] = k;
        const ok = k === Number(it.answer);
        b.classList.remove("btn--ghost");
        b.classList.add(ok ? "btn--ok" : "btn--danger");
        if (ok) score += 1;
        scoreEl.textContent = `${score}`;
        body.querySelectorAll("[data-opt]").forEach((x) => { x.disabled = true; });
        setTimeout(() => { i += 1; draw(); }, 700);
      }));
    };
    draw();
    return;
  }

  if (game.kind === "match") {
    const pairs = data.pairs || [];
    total = pairs.length;
    const left = shuffle(pairs.map((p, idx) => ({ text: p.a, idx })));
    const right = shuffle(pairs.map((p, idx) => ({ text: p.b, idx })));
    let picked = null;
    const draw = () => {
      body.innerHTML = `
        <div class="card__head"><div><h3>وصّل كل طرف باللي يناسبه</h3><p class="muted small">اضغط على الطرف الأول وبعدين التاني</p></div></div>
        <div style="padding:0 1rem 1rem;display:grid;grid-template-columns:1fr 1fr;gap:.8rem">
          <div class="stack">${left.map((x) => `<button class="btn btn--ghost" type="button" data-left="${x.idx}">${esc(x.text)}</button>`).join("")}</div>
          <div class="stack">${right.map((x) => `<button class="btn btn--ghost" type="button" data-right="${x.idx}">${esc(x.text)}</button>`).join("")}</div>
        </div>`;
      body.querySelectorAll("[data-left]").forEach((b) => b.addEventListener("click", () => {
        body.querySelectorAll("[data-left]").forEach((x) => x.classList.remove("btn--primary"));
        b.classList.add("btn--primary");
        picked = Number(b.dataset.left);
      }));
      body.querySelectorAll("[data-right]").forEach((b) => b.addEventListener("click", () => {
        if (picked === null) return;
        const k = Number(b.dataset.right);
        answers[picked] = k;
        if (k === picked) {
          score += 1;
          scoreEl.textContent = `${score}`;
          b.disabled = true;
          body.querySelectorAll(`[data-left="${picked}"]`).forEach((x) => { x.disabled = true; x.classList.add("btn--ok"); x.classList.remove("btn--primary"); });
          b.classList.add("btn--ok");
          picked = null;
          if (score >= total) setTimeout(finish, 500);
        } else {
          b.classList.add("btn--danger");
          setTimeout(() => b.classList.remove("btn--danger"), 500);
        }
      }));
    };
    draw();
    return;
  }

  // order
  const steps = (data.items || []).map((x) => (typeof x === "string" ? x : x.text));
  total = steps.length;
  const shuffled = shuffle(steps.map((t, i) => ({ t, i })));
  let pickedOrder = [];
  body.innerHTML = `
    <div class="card__head"><div><h3>رتّب الخطوات صح</h3><p class="muted small">اضغط على الخطوات بالترتيب من الأول للآخر</p></div></div>
    <div style="padding:0 1rem 1rem">
      <div data-chosen class="stack" style="margin-bottom:.8rem"></div>
      <div data-pool class="stack">
        ${shuffled.map((x) => `<button class="btn btn--ghost" type="button" data-step="${x.i}">${esc(x.t)}</button>`).join("")}
      </div>
    </div>`;
  const chosen = body.querySelector("[data-chosen]");
  body.querySelectorAll("[data-step]").forEach((b) => b.addEventListener("click", () => {
    const idx = Number(b.dataset.step);
    pickedOrder.push(idx);
    answers.push(idx);
    b.disabled = true;
    b.classList.add("btn--primary");
    const chip = document.createElement("div");
    chip.className = "badge badge--active";
    chip.textContent = `${pickedOrder.length}. ${steps[idx]}`;
    chosen.appendChild(chip);
    if (pickedOrder.length === steps.length) {
      const ok = pickedOrder.every((v, k) => v === k);
      score = pickedOrder.filter((v, k) => v === k).length;
      scoreEl.textContent = `${score}`;
      setTimeout(() => {
        body.querySelector("[data-chosen]").insertAdjacentHTML("beforebegin",
          `<div class="notice ${ok ? "notice--ok" : "notice--warn"} small">${ok ? "ترتيب صح كامل ✓" : "فيه خطوات في مكانها الغلط"} (${score} من ${total})</div>`);
        finish();
      }, 500);
    }
  }));
}

/* ------------------------------ المنشئ ------------------------------ */
function defaultData(kind) {
  if (kind === "mcq") return { items: [{ q: "٢ + ٢ = ؟", options: ["٣", "٤", "٥"], answer: 1 }] };
  if (kind === "match") return { pairs: [{ a: "٢+٢", b: "٤" }, { a: "٥+٥", b: "١٠" }] };
  return { items: [{ text: "نقرأ السؤال" }, { text: "نحدد المعطيات" }, { text: "نكتب الحل" }] };
}

function toText(kind, data) {
  if (kind === "mcq") {
    return (data.items || []).map((it) => `${it.q} | ${(it.options || []).join(" | ")} | ${Number(it.answer) + 1}`).join("\n");
  }
  if (kind === "match") return (data.pairs || []).map((p) => `${p.a} = ${p.b}`).join("\n");
  return (data.items || []).map((x) => (typeof x === "string" ? x : x.text)).join("\n");
}

function fromText(kind, text) {
  const lines = String(text || "").split("\n").map((l) => l.trim()).filter(Boolean);
  if (kind === "mcq") {
    return { items: lines.map((l) => {
      const parts = l.split("|").map((p) => p.trim());
      const ans = Number(parts[parts.length - 1]) - 1;
      const q = parts[0];
      const options = parts.slice(1, -1);
      return { q, options, answer: Number.isFinite(ans) && ans >= 0 ? ans : 0 };
    }).filter((it) => it.q && it.options.length >= 2) };
  }
  if (kind === "match") {
    return { pairs: lines.map((l) => {
      const [a, b] = l.split("=").map((p) => (p || "").trim());
      return { a, b };
    }).filter((p) => p.a && p.b) };
  }
  return { items: lines.map((t) => ({ text: t })) };
}

export function mountGames(host, opts) {
  const api = opts.api;
  const classId = opts.classId;
  const canEdit = !!opts.canEdit;

  let games = [];
  let editing = null;
  let board = null;

  host.innerHTML = `
    <div class="card" style="margin-bottom:1rem">
      <div class="card__head">
        <div><h3>${canEdit ? "ألعابي" : "ألعاب الفصل"}</h3><p class="muted small">${canEdit ? "اعمل لعبة من قالب جاهز، انشرها، وشوف نتايج الطلاب." : "العب ونتيجتك بتتسجل للمعلم."}</p></div>
        ${canEdit ? '<button class="btn btn--primary btn--sm" type="button" data-game-new>+ لعبة</button>' : ""}
      </div>
      <div data-game-list style="padding:0 1rem 1rem"></div>
    </div>
    <div data-game-editor hidden></div>
    <div data-game-board hidden></div>`;

  const listBox = host.querySelector("[data-game-list]");
  const editorBox = host.querySelector("[data-game-editor]");
  const boardBox = host.querySelector("[data-game-board]");

  function renderList() {
    if (!games.length) {
      listBox.innerHTML = `<div class="empty">${canEdit ? "مفيش ألعاب لسه — اضغط «+ لعبة»." : "المعلم لسه منشرش ألعاب."}</div>`;
      return;
    }
    listBox.innerHTML = games.map((g) => `
      <div class="card" style="margin-bottom:.6rem;box-shadow:none">
        <div class="row row--between" style="gap:.5rem;flex-wrap:wrap;align-items:center">
          <div>
            <strong>${esc(g.title)}</strong>
            <span class="badge ${g.isPublished ? "badge--active" : "badge--pending"}">${g.isPublished ? "منشورة" : "مسودة"}</span>
            <div class="small muted">${KINDS[g.kind] ? KINDS[g.kind].label : g.kind}${g.myBest !== null && g.myBest !== undefined ? ` · أفضل نتيجة ${g.myBest}` : ""}${canEdit ? ` · ${g.plays} محاولة` : ""}</div>
          </div>
          <div class="row" style="gap:.35rem;flex-wrap:wrap">
            <button class="btn btn--primary btn--sm" type="button" data-game-play="${esc(g.id)}">العب</button>
            ${canEdit ? `<button class="btn btn--ghost btn--sm" type="button" data-game-edit="${esc(g.id)}">تعديل</button>
            <button class="btn btn--ghost btn--sm" type="button" data-game-results="${esc(g.id)}">النتايج</button>
            <button class="btn btn--danger btn--sm" type="button" data-game-del="${esc(g.id)}">حذف</button>` : ""}
          </div>
        </div>
      </div>`).join("");
  }

  function renderEditor() {
    if (!editing) { editorBox.hidden = true; editorBox.innerHTML = ""; return; }
    editorBox.hidden = false;
    editorBox.innerHTML = `
      <div class="card">
        <div class="card__head">
          <div><h3>${editing.id ? "تعديل اللعبة" : "لعبة جديدة"}</h3><p class="muted small">${KINDS[editing.kind].hint}</p></div>
          <button class="btn btn--ghost btn--sm" type="button" data-game-close>إغلاق</button>
        </div>
        <div style="padding:0 1rem 1rem">
          <div class="field"><label>عنوان اللعبة</label><input class="input" aria-label="عنوان اللعبة" data-game-title value="${esc(editing.title)}"></div>
          <div class="row" style="gap:.4rem;flex-wrap:wrap;margin-bottom:.6rem">
            ${Object.entries(KINDS).map(([k, v]) => `<button class="btn btn--sm ${editing.kind === k ? "btn--primary" : "btn--ghost"}" type="button" data-game-kind="${k}">${v.label}</button>`).join("")}
          </div>
          <div class="field"><label>المحتوى</label>
            <textarea class="textarea" aria-label="محتوى اللعبة" data-game-text style="min-height:160px">${esc(toText(editing.kind, editing.data))}</textarea></div>
          <div class="row" style="gap:.4rem;flex-wrap:wrap">
            <button class="btn btn--ghost btn--sm" type="button" data-game-preview>معاينة</button>
            <button class="btn btn--primary btn--sm" type="button" data-game-save>حفظ</button>
            <button class="btn btn--ok btn--sm" type="button" data-game-publish>حفظ ونشر للفصل</button>
          </div>
        </div>
      </div>`;
  }

  async function showBoard(gameId) {
    boardBox.hidden = false;
    boardBox.innerHTML = `<div class="card"><div class="card__head"><div><h3>نتايج اللعبة</h3></div></div><div style="padding:0 1rem 1rem"><div class="skeleton" style="height:70px"></div></div></div>`;
    try {
      const res = await api.gameResults(gameId);
      boardBox.innerHTML = `
        <div class="card">
          <div class="card__head">
            <div><h3>نتايج اللعبة</h3><p class="muted small">${res.plays} محاولة · ${res.students} طالب · متوسط ${res.average === null ? "—" : `${res.average}%`}</p></div>
            <button class="btn btn--ghost btn--sm" type="button" data-game-board-close>إغلاق</button>
          </div>
          <div style="padding:0 1rem 1rem">
            ${(res.rows || []).length
              ? `<div class="table-wrap"><table class="table"><thead><tr><th>الطالب</th><th>النتيجة</th><th>التاريخ</th></tr></thead><tbody>
                  ${res.rows.map((r) => `<tr><td data-label="الطالب">${esc(r.name)}</td><td data-label="النتيجة">${r.score} / ${r.total}</td><td data-label="التاريخ">${esc(new Date(r.at).toLocaleString("ar-EG-u-nu-latn"))}</td></tr>`).join("")}
                </tbody></table></div>`
              : '<p class="small muted">لسه محدش لعب.</p>'}
          </div>
        </div>`;
      boardBox.querySelector("[data-game-board-close]").addEventListener("click", () => { boardBox.hidden = true; });
    } catch (e) {
      boardBox.innerHTML = `<div class="card"><p class="small muted" style="padding:1rem">${esc(e.message || "تعذّر تحميل النتايج")}</p></div>`;
    }
  }

  async function refresh() {
    listState(listBox, { kind: "loading", title: "جاري تحميل الألعاب…" });
    try {
      const res = await api.classGames(classId);
      games = res.games || [];
    } catch (e) {
      listState(listBox, { kind: "error", iconName: "cap", title: "تعذّر تحميل الألعاب", detail: e.message || "", retry: refresh });
      return;
    }
    listReady(listBox);
    renderList();
  }

  const onClick = async (e) => {
    if (!host.contains(e.target)) return;
    const q = (sel) => e.target.closest(sel);

    if (q("[data-game-new]")) {
      editing = { id: null, kind: "mcq", title: "لعبة جديدة", data: defaultData("mcq"), isPublished: false };
      renderEditor();
      return;
    }
    const edit = q("[data-game-edit]");
    if (edit) {
      const g = games.find((x) => x.id === edit.dataset.gameEdit);
      if (!g) return;
      editing = { id: g.id, kind: g.kind, title: g.title, data: g.data || {}, isPublished: g.isPublished };
      renderEditor();
      return;
    }
    const play = q("[data-game-play]");
    if (play) {
      const g = games.find((x) => x.id === play.dataset.gamePlay);
      if (!g) return;
      playGame(g, async (answers) => {
        const res = await api.submitGameAnswers(g.id, answers);
        void refresh();
        return res;
      });
      return;
    }
    const results = q("[data-game-results]");
    if (results) { showBoard(results.dataset.gameResults); return; }
    const del = q("[data-game-del]");
    if (del) {
      if (!confirm("حذف اللعبة ونتايجها؟")) return;
      try { await api.deleteGame(del.dataset.gameDel); await refresh(); } catch (err) { alert(err.message || "تعذّر الحذف"); }
      return;
    }
    const kindBtn = q("[data-game-kind]");
    if (kindBtn && editing) {
      const k = kindBtn.dataset.gameKind;
      if (k !== editing.kind) {
        if (!confirm("تبديل نوع اللعبة هيستبدل المحتوى. تكمل؟")) return;
        editing.kind = k;
        editing.data = defaultData(k);
        renderEditor();
      }
      return;
    }
    const preview = q("[data-game-preview]");
    if (preview && editing) {
      const text = editorBox.querySelector("[data-game-text]").value;
      playGame({ title: editing.title, kind: editing.kind, data: fromText(editing.kind, text) }, null, { preview: true });
      return;
    }
    const save = q("[data-game-save]");
    const publish = q("[data-game-publish]");
    if ((save || publish) && editing) {
      const btn = save || publish;
      const title = editorBox.querySelector("[data-game-title]").value.trim();
      const data = fromText(editing.kind, editorBox.querySelector("[data-game-text]").value);
      const count = editing.kind === "match" ? (data.pairs || []).length : (data.items || []).length;
      if (!title) { alert("اكتب عنوان اللعبة"); return; }
      if (count < 2) { alert("محتاج عنصرين على الأقل"); return; }
      btn.disabled = true;
      try {
        const res = await api.saveGame({ classId, id: editing.id, kind: editing.kind, title, data, publish: !!publish });
        editing.id = (res && res.id) || editing.id;
        await refresh();
        editing = null;
        renderEditor();
      } catch (err) { alert(err.message || "تعذّر الحفظ"); }
      btn.disabled = false;
      return;
    }
    if (q("[data-game-close]")) { editing = null; renderEditor(); }
  };
  document.addEventListener("click", onClick);

  renderEditor();
  refresh();
  return { refresh, destroy: () => document.removeEventListener("click", onClick) };
}
