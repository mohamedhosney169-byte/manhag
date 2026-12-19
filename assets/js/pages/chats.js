/* ==========================================================================
   chats.js — صفحة المحادثات: قايمة المحادثات + الأصدقاء
   ========================================================================== */

import { api } from "../backend.js?v=20261219-1055";
import * as ui from "../ui.js?v=20261219-1055";
import { requireSession } from "../guard.js?v=20261219-1055";

const session = await requireSession();
if (!session) throw new Error("no session");

let threads = [];
let friends = { friends: [], incoming: [], outgoing: [] };
let teachers = [];
let teacherQuery = "";
const isTeacher = session.profile?.role === "teacher";
let search = "";
let unsubscribe = null;

ui.renderShell({
  active: "chats",
  profile: session.profile,
  title: "المحادثات",
  subtitle: "كلامك مع المعلمين وأصحابك — لحظي"
});

/* ------------------------------ المحادثات ------------------------------ */
function threadRow(t) {
  const unread = Number(t.unread || 0);
  return `
    <a class="card chatrow${unread ? " is-unread" : ""}" href="chat.html?with=${encodeURIComponent(t.otherId)}" style="display:block;margin-bottom:.6rem">
      <div class="row row--between" style="gap:.6rem;align-items:flex-start">
        <div style="min-width:0;flex:1">
          <div class="row" style="gap:.45rem;align-items:center;flex-wrap:wrap">
            <strong>${ui.esc(t.otherName || "مستخدم")}</strong>
            ${t.otherRole ? `<span class="tiny muted">${ui.esc(roleLabel(t.otherRole))}</span>` : ""}
            ${unread ? `<span class="badge badge--active">${unread} جديد</span>` : ""}
          </div>
          <div class="small muted" style="margin-top:.25rem;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">
            ${t.lastMine ? "أنت: " : ""}${ui.esc(t.lastMessage || "ابدأ المحادثة")}
          </div>
        </div>
        <span class="tiny muted">${t.lastAt ? ui.fmtChatTime(t.lastAt) : ""}</span>
      </div>
    </a>`;
}

function roleLabel(role) {
  return { teacher: "معلم", student: "طالب", manager: "إدارة", parent: "ولي أمر" }[role] || role || "";
}

let threadsReady = false;
function renderThreads() {
  if (!threadsReady) return;
  const box = ui.qs("#threadsList");
  const cnt = ui.qs("#cntThreads");
  if (cnt) cnt.textContent = threads.length;
  const list = threads.filter((t) => !search || String(t.otherName || "").toLowerCase().includes(search));
  if (!list.length) {
    ui.listState(box, { iconName: "chat", title: search ? "مفيش نتائج للبحث" : "مفيش محادثات", detail: search ? "جرّب اسم تاني." : "ابدأ محادثة من الأصدقاء، أو من ملف المعلم لو اشتراكك ساري." });
    return;
  }
  box.innerHTML = list.map(threadRow).join("");
}

/* ------------------------------ الأصدقاء ------------------------------ */
function friendRow(f) {
  return `
    <div class="card" style="margin-bottom:.6rem">
      <div class="row row--between" style="gap:.6rem;align-items:center;flex-wrap:wrap">
        <div>
          <strong>${ui.esc(f.name)}</strong>
          <span class="tiny muted" style="margin-inline-start:.4rem">@${ui.esc(f.username || "")}</span>
        </div>
        <a class="btn btn--primary btn--sm" href="chat.html?with=${encodeURIComponent(f.userId)}">محادثة</a>
      </div>
    </div>`;
}

function requestRow(r, incoming) {
  return `
    <div class="card" style="margin-bottom:.6rem">
      <div class="row row--between" style="gap:.6rem;align-items:center;flex-wrap:wrap">
        <div>
          <strong>${ui.esc(r.name)}</strong>
          <span class="tiny muted" style="margin-inline-start:.4rem">@${ui.esc(r.username || "")}</span>
          <div class="tiny muted">${incoming ? "طلب صداقة وصل لك" : "الطلب مستني موافقته"} · ${ui.fmtDateTime(r.at)}</div>
        </div>
        ${incoming
          ? `<div class="row" style="gap:.35rem">
               <button class="btn btn--ok btn--sm" type="button" data-accept="${ui.esc(r.id)}">قبول</button>
               <button class="btn btn--ghost btn--sm" type="button" data-reject="${ui.esc(r.id)}">رفض</button>
             </div>`
          : '<span class="badge badge--pending">بانتظار الموافقة</span>'}
      </div>
    </div>`;
}

function renderFriends() {
  const box = ui.qs("#friendsList");
  const cnt = ui.qs("#cntFriends");
  if (cnt) cnt.textContent = (friends.friends || []).length;
  const parts = [];
  if ((friends.incoming || []).length) {
    parts.push(`<h3 class="small" style="margin:.2rem 0 .5rem">طلبات وصلتك (${friends.incoming.length})</h3>`);
    parts.push(friends.incoming.map((r) => requestRow(r, true)).join(""));
  }
  if ((friends.friends || []).length) {
    parts.push(`<h3 class="small" style="margin:.8rem 0 .5rem">أصدقاؤك (${friends.friends.length})</h3>`);
    parts.push(friends.friends.map(friendRow).join(""));
  }
  if ((friends.outgoing || []).length) {
    parts.push(`<h3 class="small" style="margin:.8rem 0 .5rem">طلبات بعتها</h3>`);
    parts.push(friends.outgoing.map((r) => requestRow(r, false)).join(""));
  }
  box.innerHTML = parts.length
    ? parts.join("")
    : `<div class="card"><div class="empty">${ui.icon("friends")}<strong>مفيش أصدقاء لسه</strong>ابعت طلب صداقة باسم المستخدم أو الإيميل من الفوق.</div></div>`;
}

/* ------------------------------ التحميل ------------------------------ */
async function loadThreads() {
  const box = ui.qs("#threadsList");
  threadsReady = false;
  ui.listState(box, { kind: "loading", title: "جاري تحميل المحادثات…" });
  try { threads = await api.myThreads(); }
  catch (err) {
    ui.listState(box, { kind: "error", iconName: "chat", title: "تعذّر تحميل المحادثات", detail: err.message || "", retry: loadThreads });
    return;
  }
  threadsReady = true;
  ui.listReady(box);
  renderThreads();
}

/* --------------------- v14: قايمة المعلمين (للمعلم) --------------------- */
function teacherRow(t) {
  return `
    <div class="card" style="margin-bottom:.6rem">
      <div class="row row--between" style="gap:.6rem;align-items:center;flex-wrap:wrap">
        <div style="min-width:0">
          <strong>${ui.esc(t.name)}</strong>
          <span class="tiny muted" style="margin-inline-start:.4rem">@${ui.esc(t.username || "")}</span>
          <div class="tiny muted">${ui.esc(t.specialization || t.headline || "معلم")}</div>
        </div>
        <a class="btn btn--primary btn--sm" href="chat.html?with=${encodeURIComponent(t.id)}">محادثة</a>
      </div>
    </div>`;
}

function renderTeachers() {
  const box = ui.qs("#friendsList");
  const cnt = ui.qs("#cntFriends");
  if (cnt) cnt.textContent = teachers.length;
  const q = teacherQuery.toLowerCase();
  const list = teachers.filter((t) => !q
    || String(t.name || "").toLowerCase().includes(q)
    || String(t.username || "").toLowerCase().includes(q)
    || String(t.specialization || "").toLowerCase().includes(q));
  if (!list.length) {
    ui.listState(box, { iconName: "friends", title: q ? "مفيش معلمين بالاسم ده" : "مفيش معلمين تانيين لسه", detail: q ? "جرّب اسم تاني." : "أول ما ينضم معلمين تانيين هيظهروا هنا." });
    return;
  }
  box.innerHTML = list.map(teacherRow).join("");
}

async function loadTeachers() {
  const box = ui.qs("#friendsList");
  ui.listState(box, { kind: "loading", title: "جاري تحميل المعلمين…" });
  try { teachers = await api.listPlatformTeachers(); }
  catch (err) {
    ui.listState(box, { kind: "error", iconName: "friends", title: "تعذّر تحميل قايمة المعلمين", detail: err.message || "", retry: loadTeachers });
    return;
  }
  ui.listReady(box);
  renderTeachers();
}

async function loadFriends() {
  if (isTeacher) return loadTeachers();
  const box = ui.qs("#friendsList");
  ui.listState(box, { kind: "loading", title: "جاري تحميل الأصدقاء…" });
  try { friends = await api.myFriends(); }
  catch (err) {
    ui.listState(box, { kind: "error", iconName: "friends", title: "تعذّر تحميل الأصدقاء", detail: err.message || "", retry: loadFriends });
    return;
  }
  ui.listReady(box);
  renderFriends();
}

/* ------------------------------ الأحداث ------------------------------ */
function showTab(name) {
  ui.qsa(".tab[data-tab]").forEach((t) => t.classList.toggle("is-active", t.dataset.tab === name));
  ui.qs("#tab-threads").hidden = name !== "threads";
  ui.qs("#tab-friends").hidden = name !== "friends";
  if (name === "friends") loadFriends();
}

ui.qsa(".tab[data-tab]").forEach((t) => t.addEventListener("click", () => showTab(t.dataset.tab)));

ui.qs("#threadSearch").addEventListener("input", (e) => {
  search = e.target.value.trim().toLowerCase();
  renderThreads();
});

ui.qs("#newChatBtn").addEventListener("click", async () => {
  await loadFriends();
  const list = ui.qs("#newChatList");
  if (isTeacher) {
    const q = teacherQuery.toLowerCase();
    const ts = teachers.filter((t) => !q || String(t.name || "").toLowerCase().includes(q)
      || String(t.username || "").toLowerCase().includes(q));
    list.innerHTML = ts.length
      ? ts.map((t) => `<a class="card" style="display:block;margin-bottom:.5rem" href="chat.html?with=${encodeURIComponent(t.id)}">
          <strong>${ui.esc(t.name)}</strong> <span class="tiny muted">${ui.esc(t.specialization || "")}</span></a>`).join("")
      : `<div class="empty">${ui.icon("friends")}<strong>مفيش معلمين</strong>مفيش معلمين تانيين على المنصة لسه.</div>`;
    ui.qs("#newChatModal").hidden = false;
    return;
  }
  const fs = friends.friends || [];
  list.innerHTML = fs.length
    ? fs.map((f) => `<a class="card" style="display:block;margin-bottom:.5rem" href="chat.html?with=${encodeURIComponent(f.userId)}">
        <strong>${ui.esc(f.name)}</strong> <span class="tiny muted">@${ui.esc(f.username || "")}</span></a>`).join("")
    : `<div class="empty">${ui.icon("friends")}<strong>مفيش أصدقاء</strong>ضيف صديق الأول من تبويب الأصدقاء.</div>`;
  ui.qs("#newChatModal").hidden = false;
});

ui.qsa("[data-close]").forEach((b) => b.addEventListener("click", () => { ui.qs(`#${b.dataset.close}`).hidden = true; }));
ui.qsa(".modal").forEach((m) => m.addEventListener("click", (e) => { if (e.target === m) m.hidden = true; }));

ui.qs("#addFriendBtn").addEventListener("click", async (e) => {
  const btn = e.currentTarget;
  const input = ui.qs("#friendQuery");
  const err = ui.qs("#friendError");
  err.hidden = true;
  const q = input.value.trim();
  if (!q) { err.textContent = "اكتب اسم المستخدم أو الإيميل"; err.hidden = false; return; }
  ui.setBusy(btn, true, "بيتبعت…");
  try {
    const res = await api.addFriend(q);
    input.value = "";
    await loadFriends();
    ui.toast(res && res.status === "accepted" ? `بقيتوا أصدقاء مع ${res.name}` : "الطلب اتبعت — استنى موافقته", "ok");
  } catch (e2) {
    err.textContent = e2.message || "تعذّر إرسال الطلب";
    err.hidden = false;
  }
  ui.setBusy(btn, false);
});

document.addEventListener("click", async (e) => {
  const acc = e.target.closest("[data-accept]");
  const rej = e.target.closest("[data-reject]");
  if (!acc && !rej) return;
  const btn = acc || rej;
  ui.setBusy(btn, true, "…");
  try {
    await api.decideFriendRequest(btn.dataset.accept || btn.dataset.reject, !!acc);
    await loadFriends();
    ui.toast(acc ? "تم القبول — تقدروا تتكلموا" : "اترفض الطلب", "ok");
  } catch (err) {
    ui.toast(err.message || "تعذّر تحديث الطلب", "err");
    ui.setBusy(btn, false);
  }
});

/* ------------------------------ التشغيل ------------------------------ */
if (isTeacher) {
  const sub = ui.qs('.page__head .muted');
  if (sub) sub.textContent = "محادثاتك مع معلمي المنصة — اختار معلم وابدأ على طول";
  const tab = ui.qs('.tab[data-tab="friends"]');
  if (tab) tab.innerHTML = 'المعلمين <span class="count" id="cntFriends">0</span>';
  const card = ui.qs("#friendCard");
  if (card) {
    card.innerHTML = `
      <div class="card__head">
        <div><h3>معلمين المنصة</h3><p class="muted small">اختار معلم وابدأ محادثة معاه على طول — من غير طلبات صداقة.</p></div>
      </div>
      <div class="field" style="margin:0">
        <label for="teacherQuery">بحث بالاسم أو التخصص</label>
        <input class="input" id="teacherQuery" placeholder="مثال: رياضيات أو أ. أحمد">
      </div>`;
    const q = ui.qs("#teacherQuery");
    if (q) q.addEventListener("input", (e) => { teacherQuery = e.target.value.trim(); renderTeachers(); });
  }
  const modal = ui.qs("#newChatTitle");
  if (modal) modal.textContent = "محادثة مع معلم";
}

if (location.hash === "#friends") showTab("friends");
await Promise.all([loadThreads(), loadFriends()]);

try {
  unsubscribe = api.subscribeInbox({
    onMessage: () => loadThreads(),
    onNotification: () => loadFriends()
  });
} catch (e) { /* مش مشكلة — التحديث اليدوي شغال */ }

window.addEventListener("beforeunload", () => { if (unsubscribe) unsubscribe(); });
