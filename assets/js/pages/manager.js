/* لوحة المدير: قائمة المستخدمين، إضافة شخص، تغيير الدور، إيقاف، وطلبات الانضمام */
import { api } from "../backend.js";
import { ROLES } from "../config.js";
import { requireSession } from "../guard.js";
import * as ui from "../ui.js";
import { mountBottomNav } from "../bottomnav.js";

ui.initTheme();
ui.applyAppName();

const session = await requireSession({ roles: ["manager"], allowPending: false });

if (session) {
  const me = session.profile;
  ui.renderShell({ active: "manager", profile: me, title: "لوحة المدير", subtitle: "إدارة المستخدمين والأدوار" });
  mountBottomNav("manager");

  let users = [];
  let usersReady = false;
  let requests = [];
  let unsubUsers = null;
  let unsubRequests = null;

  const body = ui.qs("#usersBody");
  const requestsList = ui.qs("#requestsList");
  const searchInput = ui.qs("#searchInput");
  const roleFilter = ui.qs("#roleFilter");
  const statusFilter = ui.qs("#statusFilter");
  const usersCount = ui.qs("#usersCount");
  const reqCount = ui.qs("#reqCount");

  /* ------------------------------ التابات ------------------------------ */
  ui.qsa(".tab").forEach((tab) => {
    tab.addEventListener("click", () => {
      ui.qsa(".tab").forEach((t) => t.classList.toggle("is-active", t === tab));
      ui.qs("#tab-users").hidden = tab.dataset.tab !== "users";
      ui.qs("#tab-requests").hidden = tab.dataset.tab !== "requests";
      ui.qs("#tab-platform").hidden = tab.dataset.tab !== "platform";
      ui.qs("#tab-withdrawals").hidden = tab.dataset.tab !== "withdrawals";
      ui.qs("#tab-courses").hidden = tab.dataset.tab !== "courses";
      if (tab.dataset.tab === "platform") loadCommissionBoard();
      if (tab.dataset.tab === "withdrawals") loadWithdrawals();
      if (tab.dataset.tab === "courses") loadCoursesBoard();
    });
  });


  /* ------------------------------ طلبات السحب ------------------------------ */
  async function loadWithdrawals() {
    const pendingBox = ui.qs("#wdPending");
    const historyBox = ui.qs("#wdHistory");
    let board;
    [pendingBox, historyBox].forEach((el) => ui.listState(el, { kind: "loading", title: "جاري تحميل طلبات السحب…" }));
    try {
      board = await api.managerWithdrawalsBoard();
    } catch (err) {
      [pendingBox, historyBox].forEach((el) => ui.listState(el, { kind: "error", iconName: "chart", title: "تعذّر تحميل طلبات السحب", detail: err.message || "", retry: loadWithdrawals }));
      return;
    }
    [pendingBox, historyBox].forEach(ui.listReady);
    const pending = board.pending || [];
    const badge = ui.qs("#wdCount");
    if (badge) { badge.hidden = !pending.length; badge.textContent = String(pending.length); }

    pendingBox.innerHTML = pending.length ? pending.map((w) => `
      <div class="row row--between" style="border-bottom:1px solid var(--line);padding:.6rem 0;gap:.6rem;align-items:flex-start">
        <div>
          <strong class="small">${ui.esc(w.teacherName)}</strong>
          <div class="tiny muted">مبلغ ${money(w.amount)} · المتاح عنده ${money(w.teacherDue)}</div>
          <div class="tiny muted" dir="ltr">محفظة: ${ui.esc(w.wallet)}</div>
          <div class="tiny muted">${ui.fmtDateTime(w.requestedAt)}</div>
        </div>
        <div class="row" style="gap:.4rem;flex-wrap:wrap;justify-content:flex-end">
          <button class="btn btn--ok btn--sm" type="button" data-wd-approve="${ui.esc(w.id)}">تم التحويل</button>
          <button class="btn btn--danger btn--sm" type="button" data-wd-reject="${ui.esc(w.id)}">رفض</button>
        </div>
      </div>`).join("") : `<div class="empty">${ui.icon("chart")}<strong>مفيش طلبات سحب</strong>طلبات المعلمين هتظهر هنا.</div>`;

    const history = board.history || [];
    historyBox.innerHTML = history.length ? history.map((w) => `
      <div class="row row--between" style="border-bottom:1px solid var(--line);padding:.45rem 0">
        <div><strong class="small">${ui.esc(w.teacherName)}</strong>
          <div class="tiny muted">${money(w.amount)}${w.reference ? ` · مرجع ${ui.esc(w.reference)}` : ""}</div></div>
        <div style="text-align:end">
          <span class="badge badge--${w.status === "approved" ? "active" : "rejected"}">${w.status === "approved" ? "اتحوّل" : "مرفوض"}</span>
          <div class="tiny muted">${ui.fmtDateTime(w.requestedAt)}</div></div>
      </div>`).join("") : `<p class="small muted">مفيش طلبات قديمة.</p>`;
  }

  ui.qs("#wdRefresh")?.addEventListener("click", loadWithdrawals);

  /* ------------------------------ الكورسات ------------------------------ */
  async function loadCoursesBoard() {
    const pendingBox = ui.qs("#coursePending");
    const listBox = ui.qs("#courseList");
    let board;
    [pendingBox, listBox].forEach((el) => ui.listState(el, { kind: "loading", title: "جاري تحميل الكورسات…" }));
    try {
      board = await api.managerCoursesBoard();
    } catch (err) {
      [pendingBox, listBox].forEach((el) => ui.listState(el, { kind: "error", iconName: "book", title: "تعذّر تحميل الكورسات", detail: err.message || "", retry: loadCoursesBoard }));
      return;
    }
    [pendingBox, listBox].forEach(ui.listReady);
    const pending = board.pending || [];
    const badge = ui.qs("#courseCount");
    if (badge) { badge.hidden = !pending.length; badge.textContent = String(pending.length); }

    pendingBox.innerHTML = pending.length ? pending.map((p) => `
      <div class="row row--between" style="border-bottom:1px solid var(--line);padding:.55rem 0;gap:.6rem;align-items:flex-start">
        <div>
          <strong class="small">${ui.esc(p.studentName)}</strong>
          <div class="tiny muted">${ui.esc(p.courseTitle)} · المعلم ${ui.esc(p.teacherName)} · ${money(p.amount)}</div>
          <div class="tiny muted">${ui.fmtDateTime(p.submittedAt)}</div>
        </div>
        <div class="row" style="gap:.4rem;flex-wrap:wrap;justify-content:flex-end">
          ${p.proofPath ? `<button class="btn btn--ghost btn--sm" type="button" data-comm-proof="${ui.esc(p.proofPath)}">صورة التحويل</button>` : ""}
          <button class="btn btn--ok btn--sm" type="button" data-comm-confirm="${ui.esc(p.id)}">تأكيد</button>
          <button class="btn btn--danger btn--sm" type="button" data-comm-reject="${ui.esc(p.id)}">رفض</button>
        </div>
      </div>`).join("") : `<div class="empty">${ui.icon("book")}<strong>مفيش شراء مستني</strong>شراء الطلاب للكورسات هيتأكد من هنا.</div>`;

    const courses = board.courses || [];
    listBox.innerHTML = courses.length ? `<div class="table-wrap"><table class="table">
      <thead><tr><th>الكورس</th><th>المعلم</th><th>السعر</th><th>طلاب</th><th>مبيعات</th><th>نصيب المنصة</th><th>الحالة</th></tr></thead>
      <tbody>${courses.map((c) => `<tr>
        <td data-label="الكورس"><strong class="small">${ui.esc(c.title)}</strong></td>
        <td data-label="المعلم"><span class="small">${ui.esc(c.teacherName)}</span></td>
        <td data-label="السعر"><span class="small">${ui.priceLabel(c.price)}</span></td>
        <td data-label="طلاب">${Number(c.students || 0)}</td>
        <td data-label="مبيعات">${money(c.sales)}</td>
        <td data-label="نصيب المنصة">${money(c.platformShare)}</td>
        <td data-label="الحالة">${c.isPublished ? '<span class="badge badge--active">منشور</span>' : '<span class="badge badge--pending">مسودة</span>'}</td>
      </tr>`).join("")}</tbody></table></div>` : `<div class="empty">${ui.icon("book")}<strong>مفيش كورسات</strong>لسه مفيش معلم نشر كورس.</div>`;
  }

  ui.qs("#courseRefresh")?.addEventListener("click", loadCoursesBoard);

  document.addEventListener("click", async (e) => {
    const approve = e.target.closest("[data-wd-approve]");
    const reject = e.target.closest("[data-wd-reject]");
    if (!approve && !reject) return;
    const btn = approve || reject;
    const id = approve ? approve.dataset.wdApprove : reject.dataset.wdReject;
    let ref = null;
    if (approve) {
      ref = prompt("رقم عملية التحويل (اختياري)؟", "");
      if (ref === null) return;
      if (!confirm("متأكد إنك حوّلت المبلغ للمعلم؟")) return;
    }
    ui.setBusy(btn, true, "…");
    try {
      await api.decideWithdrawal(id, !!approve, ref || null);
      await loadWithdrawals();
      ui.toast(approve ? "اتسجل التحويل" : "اترفض الطلب ورجع المبلغ للمتاح", "ok", 4000);
    } catch (err) {
      ui.toast(err.message || "تعذّر تحديث الطلب", "err");
      ui.setBusy(btn, false);
    }
  });

  /* ------------------------------ الاشتراكات والعمولة ------------------------------ */
  let commBoard = { pct: 20, wallet: "", totals: {}, teachers: [], pending: [], payouts: [] };
  const money = (n) => `${Number(n || 0).toLocaleString("en-US")} جنيه`;

  async function loadCommissionBoard() {
    const payments = ui.qs("#platPayments");
    [payments].forEach((el) => ui.listState(el, { kind: "loading", title: "جاري تحميل الدفعات…" }));
    try {
      commBoard = await api.managerCommissionBoard();
    } catch (err) {
      [payments].forEach((el) => ui.listState(el, { kind: "error", iconName: "chart", title: "تعذّر تحميل الدفعات", detail: err.message || "", retry: loadCommissionBoard }));
      return;
    }
    [payments].forEach(ui.listReady);
    renderCommissionBoard();
  }

  function renderCommissionBoard() {
    const b = commBoard;
    const totals = b.totals || {};
    const pending = b.pending || [];

    const badge = ui.qs("#platCount");
    if (badge) {
      badge.hidden = !pending.length;
      badge.textContent = String(pending.length);
    }

    const pctInput = ui.qs("#commPct");
    if (pctInput && document.activeElement !== pctInput) pctInput.value = Number(b.pct || 0);
    const wallet = ui.qs("#commWallet");
    if (wallet) wallet.textContent = b.wallet || "—";

    const stats = ui.qs("#commStats");
    if (stats) {
      stats.innerHTML = `
        <div class="grid grid--stats">
          <div class="stat"><div class="stat__icon">${ui.icon("chart")}</div>
            <div><div class="stat__num">${Number(totals.confirmed || 0)}</div><div class="stat__label">إجمالي المحصّل (جنيه)</div></div></div>
          <div class="stat"><div class="stat__icon" style="background:var(--brand-soft);color:var(--brand-500)">${ui.icon("chart")}</div>
            <div><div class="stat__num">${Number(totals.platform || 0)}</div><div class="stat__label">نصيب المنصة</div></div></div>
          <div class="stat"><div class="stat__icon" style="background:var(--warn-soft);color:var(--warn)">${ui.icon("clock")}</div>
            <div><div class="stat__num">${Number(totals.due || 0)}</div><div class="stat__label">مستحق للمعلمين</div></div></div>
          <div class="stat"><div class="stat__icon" style="background:var(--ok-soft);color:var(--ok)">${ui.icon("users")}</div>
            <div><div class="stat__num">${Number(totals.paidOut || 0)}</div><div class="stat__label">اتحوّل للمعلمين</div></div></div>
        </div>`;
    }

    const payBox = ui.qs("#platPayments");
    if (payBox) {
      payBox.innerHTML = pending.length
        ? pending.map((p) => `
          <div class="row row--between" style="border-bottom:1px solid var(--line);padding:.55rem 0;gap:.6rem;align-items:flex-start">
            <div>
              <strong class="small">${ui.esc(p.studentName)}</strong>
              <div class="tiny muted">المعلم: ${ui.esc(p.teacherName || "—")} · ${Number(p.amount)} جنيه · ${ui.fmtDateTime(p.submittedAt)}</div>
              ${p.reference ? `<div class="tiny muted" dir="ltr">من: ${ui.esc(p.reference)}</div>` : ""}
              ${p.note ? `<div class="tiny muted">«${ui.esc(p.note)}»</div>` : ""}
            </div>
            <div class="row" style="gap:.4rem;flex-wrap:wrap;justify-content:flex-end">
              ${p.proofPath ? `<button class="btn btn--ghost btn--sm" type="button" data-comm-proof="${ui.esc(p.proofPath)}">صورة التحويل</button>` : ""}
              <button class="btn btn--ok btn--sm" type="button" data-comm-confirm="${p.id}">تأكيد</button>
              <button class="btn btn--danger btn--sm" type="button" data-comm-reject="${p.id}">رفض</button>
            </div>
          </div>`).join("")
        : `<div class="empty">${ui.icon("chart")}<strong>مفيش دفعات مستنية</strong>دفعات الطلاب اللي محتاجة تأكيد هتظهر هنا.</div>`;
    }

    const tBox = ui.qs("#commTeachers");
    if (tBox) {
      const list = b.teachers || [];
      tBox.innerHTML = list.length ? `
        <div class="table-wrap">
          <table class="table">
            <thead><tr><th>المعلم</th><th>طلاب مشتركين</th><th>إجمالي المدفوع</th><th>نصيب المعلم</th><th>اتحوّل</th><th>مستحق</th><th style="text-align:end">تحويل</th></tr></thead>
            <tbody>
              ${list.map((t) => `
                <tr>
                  <td data-label="المعلم"><strong class="small">${ui.esc(t.teacherName)}</strong></td>
                  <td data-label="طلاب">${Number(t.activeSubs || 0)}</td>
                  <td data-label="إجمالي">${money(t.total)}</td>
                  <td data-label="نصيب">${money(t.share)}</td>
                  <td data-label="اتحوّل">${money(t.paidOut)}</td>
                  <td data-label="مستحق"><strong>${money(t.due)}</strong></td>
                  <td data-label="تحويل" style="text-align:end">
                    <button class="btn btn--primary btn--sm" type="button" data-comm-payout="${ui.esc(t.teacherId)}"
                      data-due="${Number(t.due || 0)}" data-name="${ui.esc(t.teacherName)}" ${Number(t.due) > 0 ? "" : "disabled"}>تم التحويل للمعلم</button>
                  </td>
                </tr>`).join("")}
            </tbody>
          </table>
        </div>` : `<div class="empty">${ui.icon("users")}<strong>مفيش معلمين عندهم اشتراكات</strong>لما طلاب يشتركوا مع معلم هتظهر مستحقاته هنا.</div>`;
    }

    const poBox = ui.qs("#commPayouts");
    if (poBox) {
      const list = b.payouts || [];
      poBox.innerHTML = list.length ? list.map((po) => `
        <div class="row row--between" style="border-bottom:1px solid var(--line);padding:.45rem 0">
          <span class="small">${ui.esc(po.teacherName || "—")} · ${money(po.amount)}</span>
          <span class="tiny muted">${ui.fmtDateTime(po.createdAt)}${po.note ? ` · ${ui.esc(po.note)}` : ""}</span>
        </div>`).join("") : `<p class="small muted">مفيش تحويلات لسه.</p>`;
    }
  }

  ui.qs("#platRefresh").addEventListener("click", loadCommissionBoard);

  const pctForm = ui.qs("#commPctForm");
  if (pctForm) {
    pctForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      const btn = ui.qs("#commPctSave");
      const val = Number(ui.qs("#commPct").value);
      if (!Number.isFinite(val) || val < 0 || val > 100) { ui.toast("النسبة لازم تكون من 0 لـ 100", "err"); return; }
      ui.setBusy(btn, true, "…");
      try {
        await api.setPlatformCommissionPct(val);
        await loadCommissionBoard();
        ui.toast(`اتحفظت النسبة ${val}% — بتطبق على الدفعات الجديدة`, "ok", 4000);
      } catch (err) {
        ui.toast(err.message || "تعذّر حفظ النسبة", "err");
      } finally {
        ui.setBusy(btn, false);
      }
    });
  }

  document.addEventListener("click", (e) => {
    const st = e.target.closest("[data-student]");
    if (st) window.open(`student-profile.html?student=${encodeURIComponent(st.dataset.student)}`, "_blank", "noopener");
  });

  document.addEventListener("click", async (e) => {
    const proof = e.target.closest("[data-comm-proof]");
    if (proof) {
      try { window.open(await api.paymentProofUrl(proof.dataset.commProof), "_blank", "noopener"); }
      catch (err) { ui.toast(err.message || "تعذّر فتح الصورة", "err"); }
      return;
    }

    const confirmBtn = e.target.closest("[data-comm-confirm]");
    const rejectBtn = e.target.closest("[data-comm-reject]");
    if (confirmBtn || rejectBtn) {
      const btn = confirmBtn || rejectBtn;
      const id = confirmBtn ? confirmBtn.dataset.commConfirm : rejectBtn.dataset.commReject;
      if (confirmBtn && !confirm("متأكد إن التحويل وصل لمحفظة المنصة؟ الاشتراك هيتفعّل على طول.")) return;
      ui.setBusy(btn, true, "…");
      try {
        await api.confirmPayment(id, !!confirmBtn, "");
        await loadCommissionBoard();
        if (ui.qs("#tab-courses") && !ui.qs("#tab-courses").hidden) await loadCoursesBoard();
        ui.toast(confirmBtn ? "تم تأكيد الدفع وتفعيل الاشتراك" : "تم رفض الدفعة", "ok", 4000);
      } catch (err) {
        ui.toast(err.message || "تعذّر تحديث الدفعة", "err");
        ui.setBusy(btn, false);
      }
      return;
    }

    const payout = e.target.closest("[data-comm-payout]");
    if (payout) {
      const due = Number(payout.dataset.due || 0);
      const name = payout.dataset.name || "";
      if (!(due > 0)) return;
      if (!confirm(`تسجيل تحويل ${due} جنيه لـ ${name}؟ المستحق هيتصفّر.`)) return;
      ui.setBusy(payout, true, "…");
      try {
        await api.recordTeacherPayout(payout.dataset.commPayout, "");
        await loadCommissionBoard();
        ui.toast("اتسجل التحويل والمستحق اتصفّر", "ok", 4000);
      } catch (err) {
        ui.toast(err.message || "تعذّر تسجيل التحويل", "err");
        ui.setBusy(payout, false);
      }
    }
  });

  function openHashTab() {
    ui.qsa(".tab[data-tab]").find((tab) => tab.dataset.tab === location.hash.slice(1))?.click();
  }
  window.addEventListener("hashchange", openHashTab);
  openHashTab();

  /* ------------------------------ رسم المستخدمين ------------------------------ */
  function roleSelect(uid, current, disabled) {
    const options = Object.entries(ROLES).map(([key, val]) =>
      `<option value="${key}" ${current === key ? "selected" : ""}>${ui.esc(val.label)}</option>`
    ).join("");
    return `<select class="select" data-role-select="${uid}" ${disabled ? "disabled" : ""}
              aria-label="تغيير الدور" style="min-width:120px">
              ${current ? "" : `<option value="" selected>بدون دور</option>`}
              ${options}
            </select>`;
  }

  function renderUsers() {
    if (!usersReady) return;
    const term = searchInput.value.trim().toLowerCase();
    const rf = roleFilter.value;
    const sf = statusFilter.value;

    const list = users.filter((u) => {
      const name = (u.profile?.fullName || "").toLowerCase();
      const uname = (u.meta?.username || "").toLowerCase();
      const email = (u.meta?.email || "").toLowerCase();
      const matchesTerm = !term || name.includes(term) || uname.includes(term) || email.includes(term);
      const matchesRole = !rf || (rf === "none" ? !u.role : u.role === rf);
      const matchesStatus = !sf || u.status === sf;
      return matchesTerm && matchesRole && matchesStatus;
    });

    usersCount.textContent = String(users.length);

    if (!list.length) {
      body.innerHTML = `
        <tr><td colspan="5">
          <div class="empty">${ui.icon("search")}<strong>مفيش نتائج</strong>جرّب كلمة بحث تانية أو غيّر الفلاتر.</div>
        </td></tr>`;
      return;
    }

    body.innerHTML = list.map((u) => {
      const isMe = u.meta?.uid === me.meta?.uid;
      const name = u.profile?.fullName || u.meta?.username || "بدون اسم";
      const suspended = u.status === "suspended";
      return `
        <tr>
          <td data-label="المستخدم">
            <div class="cell-user">
              ${ui.avatarHTML(u)}
              <div>
                <strong>${ui.esc(name)}${isMe ? ' <span class="badge">أنت</span>' : ""}</strong>
                <span dir="ltr">@${ui.esc(u.meta?.username || "—")} · ${ui.esc(u.meta?.email || "—")}</span>
              </div>
            </div>
          </td>
          <td data-label="الدور">${roleSelect(u.meta.uid, u.role, isMe)}</td>
          <td data-label="الحالة">${ui.statusBadge(u.status)}</td>
          <td data-label="تاريخ التسجيل"><span class="small muted">${ui.fmtDate(u.meta?.createdAt)}</span></td>
          <td data-label="إجراءات">
            <div class="actions">
              ${u.role === "student"
                ? `<button class="btn btn--ghost btn--sm" type="button" data-student="${u.meta.uid}">الملف</button>`
                : ""}
              <a class="btn btn--ghost btn--sm" href="subscriptions.html?user=${u.meta.uid}">اشتراك</a>
              ${isMe
                ? `<span class="small muted">حسابك</span>`
                : suspended
                  ? `<button class="btn btn--ok btn--sm" data-activate="${u.meta.uid}">تفعيل</button>`
                  : `<button class="btn btn--danger btn--sm" data-suspend="${u.meta.uid}">إيقاف</button>`}
            </div>
          </td>
        </tr>`;
    }).join("");
  }

  /* ------------------------------ رسم الطلبات ------------------------------ */
  function renderRequests() {
    reqCount.hidden = requests.length === 0;
    reqCount.textContent = String(requests.length);

    if (!requests.length) {
      requestsList.innerHTML = `
        <div class="empty">${ui.icon("check")}<strong>مفيش طلبات معلّقة</strong>كل الطلبات تمت مراجعتها.</div>`;
      return;
    }

    requestsList.innerHTML = requests.map((r) => `
      <div class="card" style="margin-bottom:.7rem;box-shadow:none">
        <div class="row row--between" style="align-items:flex-start">
          <div class="cell-user">
            ${ui.avatarHTML({ profile: { fullName: r.fullName } })}
            <div>
              <strong>${ui.esc(r.fullName)}</strong>
              <span class="small muted" dir="ltr">@${ui.esc(r.username)} · ${ui.esc(r.email || "")}</span>
            </div>
          </div>
          <div class="row">
            <select class="select" data-req-role="${r.uid}" style="min-width:130px" aria-label="الدور عند الموافقة">
              ${Object.entries(ROLES).map(([key, val]) =>
                `<option value="${key}" ${r.requestedRole === key ? "selected" : ""}>${ui.esc(val.label)}</option>`
              ).join("")}
            </select>
            <button class="btn btn--ok btn--sm" data-approve="${r.uid}">موافقة</button>
            <button class="btn btn--danger btn--sm" data-reject="${r.uid}">رفض</button>
          </div>
        </div>
        <p class="small muted" style="margin:.6rem 0 0">
          طلب دور ${ui.roleBadge(r.requestedRole)} — بتاريخ ${ui.fmtDateTime(r.createdAt)}
        </p>
      </div>`).join("");
  }

  /* ------------------------------ الأحداث ------------------------------ */
  searchInput.addEventListener("input", renderUsers);
  roleFilter.addEventListener("change", renderUsers);
  statusFilter.addEventListener("change", renderUsers);

  body.addEventListener("change", async (e) => {
    const sel = e.target.closest("[data-role-select]");
    if (!sel) return;
    const uid = sel.dataset.roleSelect;
    const role = sel.value;
    if (!role) return;
    try {
      await api.setRole(uid, role);
      ui.toast(`تم تحديث الدور إلى «${ROLES[role]?.label || role}»`, "ok");
    } catch (err) {
      ui.toast(err.message || "تعذّر تحديث الدور", "err");
      renderUsers();
    }
  });

  body.addEventListener("click", async (e) => {
    const suspendBtn = e.target.closest("[data-suspend]");
    const activateBtn = e.target.closest("[data-activate]");

    if (suspendBtn) {
      const uid = suspendBtn.dataset.suspend;
      const user = users.find((u) => u.meta.uid === uid);
      if (!confirm(`إيقاف حساب «${user?.profile?.fullName || ""}»؟ مش هيقدر يدخل المنصة لحد ما تفعّله تاني.`)) return;
      ui.setBusy(suspendBtn, true, "…");
      try {
        await api.setStatus(uid, "suspended");
        ui.toast("تم إيقاف الحساب", "ok");
      } catch (err) {
        ui.toast(err.message || "تعذّر إيقاف الحساب", "err");
        ui.setBusy(suspendBtn, false);
      }
    }

    if (activateBtn) {
      const uid = activateBtn.dataset.activate;
      ui.setBusy(activateBtn, true, "…");
      try {
        await api.setStatus(uid, "active");
        ui.toast("تم تفعيل الحساب", "ok");
      } catch (err) {
        ui.toast(err.message || "تعذّر تفعيل الحساب", "err");
        ui.setBusy(activateBtn, false);
      }
    }
  });

  requestsList.addEventListener("click", async (e) => {
    const approveBtn = e.target.closest("[data-approve]");
    const rejectBtn = e.target.closest("[data-reject]");

    if (approveBtn) {
      const uid = approveBtn.dataset.approve;
      const role = requestsList.querySelector(`[data-req-role="${uid}"]`)?.value;
      ui.setBusy(approveBtn, true, "…");
      try {
        await api.decideRoleRequest(uid, { approve: true, role });
        ui.toast(`تمت الموافقة بدور «${ROLES[role]?.label || role}»`, "ok");
      } catch (err) {
        ui.toast(err.message || "تعذّرت الموافقة", "err");
        ui.setBusy(approveBtn, false);
      }
    }

    if (rejectBtn) {
      const uid = rejectBtn.dataset.reject;
      if (!confirm("رفض الطلب؟ الحساب هيفضل موجود لكن بدون دور.")) return;
      ui.setBusy(rejectBtn, true, "…");
      try {
        await api.decideRoleRequest(uid, { approve: false });
        ui.toast("تم رفض الطلب", "ok");
      } catch (err) {
        ui.toast(err.message || "تعذّر رفض الطلب", "err");
        ui.setBusy(rejectBtn, false);
      }
    }
  });

  /* ------------------------------ إضافة شخص ------------------------------ */
  const addModal = ui.qs("#addModal");
  const addForm = ui.qs("#addForm");
  const addError = ui.qs("#addError");
  const addSubmit = ui.qs("#addSubmit");

  let creatingAccount = false;
  const addBtn = ui.qs("#addBtn");
  const closeAdd = () => {
    if (creatingAccount) return;
    addModal.hidden = true;
    addForm.reset();
    addBtn.focus();
  };
  addBtn.addEventListener("click", () => {
    addForm.reset();
    ui.qs("#aRole").value = "student";
    ui.showError(addError, "");
    addModal.hidden = false;
    ui.qs("#aFullName").focus();
  });
  ui.qs("#addCancel").addEventListener("click", closeAdd);
  addModal.addEventListener("click", (e) => { if (e.target === addModal) closeAdd(); });
  addModal.addEventListener("keydown", (e) => { if (e.key === "Escape") closeAdd(); });

  addForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (creatingAccount) return;
    ui.showError(addError, "");
    const payload = {
      fullName: ui.qs("#aFullName").value.trim(),
      username: ui.qs("#aUsername").value.trim(),
      email: ui.qs("#aEmail").value.trim(),
      password: ui.qs("#aPassword").value,
      role: ui.qs("#aRole").value,
      phone: ui.qs("#aPhone").value.trim()
    };
    if (payload.fullName.length < 3) return ui.showError(addError, "اكتب الاسم الكامل");
    if (!/^[a-zA-Z0-9._]{3,20}$/.test(payload.username)) return ui.showError(addError, "اسم المستخدم غير صالح");
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(payload.email)) return ui.showError(addError, "البريد الإلكتروني غير صحيح");
    if (payload.password.length < 6) return ui.showError(addError, "كلمة المرور 6 حروف على الأقل");

    creatingAccount = true;
    ui.setBusy(addSubmit, true, "بيتم الإنشاء…");
    try {
      await api.createPerson(payload);
      creatingAccount = false;
      closeAdd();
      ui.toast("تمت إضافة الحساب", "ok");
    } catch (err) {
      ui.showError(addError, err.message || "تعذّرت الإضافة");
    } finally {
      creatingAccount = false;
      ui.setBusy(addSubmit, false);
    }
  });

  /* ------------------------------ التحديث الحي ------------------------------ */
  function loadDirectory(kind) {
    const people = kind === "users";
    const region = people ? body : requestsList;
    const columns = people ? 5 : undefined;
    const subject = people ? "المستخدمين" : "الطلبات";
    let active = true;
    if (people) { unsubUsers?.(); usersReady = false; }
    else unsubRequests?.();
    ui.listState(region, { kind: "loading", title: `جاري تحميل ${subject}…`, columns });
    const onError = () => {
      if (!active) return;
      if (people) usersReady = false;
      ui.listState(region, { kind: "error", title: `تعذّر تحميل ${subject}`, retry: () => loadDirectory(kind), columns });
    };
    const onData = (list) => {
      if (!active) return;
      region.setAttribute("aria-busy", "false");
      if (people) {
        usersReady = true;
        users = [...list].sort((a, b) => (a.profile?.fullName || "").localeCompare(b.profile?.fullName || "", "ar"));
        renderUsers();
      } else { requests = list; renderRequests(); }
    };
    let stop;
    try { stop = people ? api.watchUsers(onData, onError) : api.watchRoleRequests(onData, onError); }
    catch { onError(); }
    const dispose = () => { active = false; if (typeof stop === "function") stop(); };
    if (people) unsubUsers = dispose;
    else unsubRequests = dispose;
  }
  loadDirectory("users");
  loadDirectory("requests");

  /* عدّاد الدفعات المستنية في تاب الاشتراكات والعمولة */
  loadCommissionBoard().catch((err) => console.warn(err));

  window.addEventListener("beforeunload", () => {
    try { unsubUsers?.(); unsubRequests?.(); } catch (e) { /* تجاهل */ }
  });
}
