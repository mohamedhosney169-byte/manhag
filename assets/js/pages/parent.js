/* لوحة ولي الأمر */
import { api } from "../backend.js";
import { requireSession } from "../guard.js";
import * as ui from "../ui.js";

ui.initTheme();
ui.applyAppName();

const session = await requireSession({ roles: ["parent", "manager"], allowPending: false });

if (session) {
  const me = session.profile;
  ui.renderShell({ active: "parent", profile: me, title: "لوحة ولي الأمر", subtitle: "متابعة الأبناء" });
  ui.hydrateIcons();

  let children = [];
  let selectedId = null;

  async function loadChildren() {
    const box = ui.qs("#childrenList");
    ui.listState(box, { kind: "loading", title: "جاري تحميل الأبناء…" });
    try { children = await api.myChildren(); }
    catch (err) {
      ui.listState(box, { kind: "error", title: "تعذّر تحميل الأبناء", detail: err.message || "", retry: loadChildren });
      return;
    }
    ui.listReady(box);
    renderChildren();
  }

  function renderChildren() {
    const box = ui.qs("#childrenList");
    if (!children.length) {
      box.innerHTML = `<div class="empty">${ui.icon("users")}<strong>مفيش أبناء مرتبطين</strong>ابعت طلب ربط من الفورم اللي جنبك.</div>`;
      return;
    }
    box.innerHTML = children.map((c) => `
      <div class="row row--between" style="border-bottom:1px solid var(--line);padding:.5rem 0">
        <div>
          <strong class="small">${ui.esc(c.fullName || c.username)}</strong>
          <div class="tiny muted" dir="ltr">@${ui.esc(c.username)}</div>
        </div>
        <div class="row" style="gap:.4rem">
          ${c.status === "approved"
            ? `<span class="badge badge--active">مرتبط</span>
               <button class="btn btn--ghost btn--sm" type="button" data-open-child="${c.studentId}">متابعة</button>`
            : `<span class="badge badge--pending">بانتظار موافقة الطالب</span>`}
        </div>
      </div>`).join("");
  }

  async function openChild(studentId) {
    selectedId = studentId;
    const child = children.find((c) => c.studentId === studentId);
    ui.qs("#childCard").hidden = false;
    ui.qs("#childName").textContent = child?.fullName || "الطالب";
    ui.qs("#childMeta").textContent = `@${child?.username || ""}`;
    await loadChildData();
  }

  async function loadChildData() {
    const studentId = selectedId;
    if (!studentId) return;
    const panels = [ui.qs("#childExams"), ui.qs("#childAssignments"), ui.qs("#childAttendance")];
    panels.forEach((el) => ui.listState(el, { kind: "loading", title: "جاري تحميل بيانات الطالب…" }));
    try {
      const data = await api.childProgress(studentId);
      if (studentId !== selectedId) return;
      panels.slice(0, 2).forEach(ui.listReady);
      ui.qs("#childExams").innerHTML = data.exams.length
        ? data.exams.map((e) => `
            <div class="row row--between" style="border-bottom:1px solid var(--line);padding:.4rem 0">
              <span class="small">${ui.esc(e.title)}</span>
              <span class="badge ${e.score >= e.totalPoints * 0.5 ? "badge--active" : "badge--pending"}">${e.score} / ${e.totalPoints}</span>
            </div>`).join("")
        : `<p class="small muted">مفيش نتائج اختبارات بعد.</p>`;

      ui.qs("#childAssignments").innerHTML = data.assignments.length
        ? data.assignments.map((a) => `
            <div class="row row--between" style="border-bottom:1px solid var(--line);padding:.4rem 0">
              <span class="small">${ui.esc(a.title.slice(0, 18))}</span>
              <span class="badge ${a.score === null ? "badge--pending" : "badge--active"}">${a.score === null ? "بانتظار التصحيح" : `الدرجة ${a.score}`}</span>
            </div>`).join("")
        : `<p class="small muted">مفيش تسليمات بعد.</p>`;

      try {
        const att = await api.studentAttendance(studentId);
        if (studentId !== selectedId) return;
        ui.listReady(panels[2]);
        const sm = att && att.summary;
        ui.qs("#childAttendance").innerHTML = sm && sm.total
          ? `<div class="row row--between" style="padding:.3rem 0">
               <span class="small">حاضر ${sm.present} · متأخر ${sm.late} · غائب ${sm.absent}</span>
               <span class="badge ${Number(sm.percent) >= 75 ? "badge--active" : "badge--pending"}">${sm.percent === null ? "—" : `${sm.percent}%`}</span>
             </div>`
          : `<p class="small muted">مفيش سجل حضور لسه.</p>`;
      } catch (e) {
        if (studentId === selectedId) ui.listState(panels[2], { kind: "error", title: "تعذّر تحميل الحضور", retry: loadChildData });
      }
    } catch (err) {
      if (studentId === selectedId) panels.forEach((el) => ui.listState(el, { kind: "error", title: "تعذّر تحميل بيانات الطالب", retry: loadChildData }));
    }
  }

  ui.qs("#linkForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const btn = ui.qs("#linkBtn");
    const identifier = ui.qs("#linkIdentifier").value.trim();
    ui.showError(ui.qs("#linkError"), "");
    if (!identifier) return ui.showError(ui.qs("#linkError"), "اكتب اسم المستخدم أو البريد");
    ui.setBusy(btn, true, "بيتم الإرسال…");
    try {
      await api.requestParentLink(identifier);
      ui.qs("#linkIdentifier").value = "";
      await loadChildren();
      ui.toast("تم إرسال الطلب — لازم الطالب يوافق عليه", "ok", 5000);
    } catch (err) {
      const msg = String(err.message || "");
      ui.showError(ui.qs("#linkError"), msg.includes("student_not_found") ? "مفيش طالب نشط بالبيانات دي" : (msg || "تعذّر إرسال الطلب"));
    } finally { ui.setBusy(btn, false); }
  });

  ui.qs("#refreshChild").addEventListener("click", loadChildData);

  document.addEventListener("click", (e) => {
    const open = e.target.closest("[data-open-child]");
    if (open) openChild(open.dataset.openChild);
  });

  try {
    await loadChildren();
    const approved = children.find((c) => c.status === "approved");
    if (approved) await openChild(approved.studentId);
    await api.recordSession(`${navigator.platform || "جهاز"} · ولي أمر`).catch(() => {});
  } catch (err) {
    console.error(err);
    ui.toast(err.message || "تعذّر تحميل البيانات", "err");
  }
}
