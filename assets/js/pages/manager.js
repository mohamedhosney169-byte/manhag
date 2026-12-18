/* لوحة المدير: قائمة المستخدمين، إضافة شخص، تغيير الدور، إيقاف، وطلبات الانضمام */
import { api } from "../backend.js";
import { ROLES } from "../config.js";
import { requireSession } from "../guard.js";
import * as ui from "../ui.js";

ui.initTheme();
ui.applyAppName();

const session = await requireSession({ roles: ["manager"], allowPending: false });

if (session) {
  const me = session.profile;
  ui.renderShell({ active: "manager", profile: me, title: "لوحة المدير", subtitle: "إدارة المستخدمين والأدوار" });

  let users = [];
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
      if (tab.dataset.tab === "platform") loadPlatformBoard();
    });
  });

  /* ------------------------------ اشتراكات المعلمين ------------------------------ */
  let platformBoard = { plans: [], payments: [], subscriptions: [], wallet: "" };

  async function loadPlatformBoard() {
    try {
      platformBoard = await api.managerPlatformBoard();
    } catch (err) {
      ui.qs("#platPayments").innerHTML = `<div class="empty">${ui.icon("chart")}<strong>تعذّر تحميل الطلبات</strong>${ui.esc(err.message || "")}</div>`;
      return;
    }
    renderPlatformBoard();
  }

  function renderPlatformBoard() {
    const pending = (platformBoard.payments || []).filter((p) => p.status === "submitted");
    const badge = ui.qs("#platCount");
    if (badge) {
      badge.hidden = !pending.length;
      badge.textContent = String(pending.length);
    }

    const plansBox = ui.qs("#platPlans");
    if (plansBox) {
      plansBox.innerHTML = `
        <div class="table-wrap">
          <table class="table">
            <thead><tr><th>الباقة</th><th>السعر (جنيه)</th><th>المدة (يوم)</th><th>مفعّلة</th><th style="text-align:end">حفظ</th></tr></thead>
            <tbody>
              ${(platformBoard.plans || []).map((p) => `
                <tr data-plan-row="${ui.esc(p.code)}">
                  <td data-label="الباقة">
                    <input class="input" data-plan-name="${ui.esc(p.code)}" value="${ui.esc(p.name)}" style="max-width:160px">
                  </td>
                  <td data-label="السعر"><input class="input" type="number" min="0" step="1" data-plan-price="${ui.esc(p.code)}" value="${Number(p.price)}" style="max-width:120px"></td>
                  <td data-label="المدة"><input class="input" type="number" min="1" step="1" data-plan-days="${ui.esc(p.code)}" value="${Number(p.days)}" style="max-width:100px"></td>
                  <td data-label="مفعّلة"><input type="checkbox" data-plan-active="${ui.esc(p.code)}" ${p.active ? "checked" : ""}></td>
                  <td data-label="حفظ" style="text-align:end">
                    <button class="btn btn--primary btn--sm" type="button" data-save-plan="${ui.esc(p.code)}">حفظ</button>
                  </td>
                </tr>`).join("")}
            </tbody>
          </table>
        </div>
        <p class="tiny muted" style="margin:.5rem 0 0">محفظة فودافون كاش اللي بتظهر للمعلم: <strong dir="ltr">${ui.esc(platformBoard.wallet || "")}</strong></p>`;
    }

    const payBox = ui.qs("#platPayments");
    if (payBox) {
      const list = platformBoard.payments || [];
      payBox.innerHTML = list.length
        ? list.map((p) => `
          <div class="row row--between" style="border-bottom:1px solid var(--line);padding:.55rem 0;gap:.6rem;align-items:flex-start">
            <div>
              <strong class="small">${ui.esc(p.teacherName)}</strong>
              <div class="tiny muted" dir="ltr">@${ui.esc(p.username)}</div>
              <div class="tiny muted">باقة ${ui.esc(p.planCode)} · ${Number(p.amount)} جنيه · ${ui.fmtDateTime(p.submittedAt)}</div>
              ${p.reference ? `<div class="tiny muted" dir="ltr">من: ${ui.esc(p.reference)}</div>` : ""}
              ${p.note ? `<div class="tiny muted">«${ui.esc(p.note)}»</div>` : ""}
            </div>
            <div class="row" style="gap:.4rem;flex-wrap:wrap;justify-content:flex-end">
              ${p.proofPath ? `<button class="btn btn--ghost btn--sm" type="button" data-plat-proof="${ui.esc(p.proofPath)}">صورة التحويل</button>` : ""}
              ${p.status === "submitted"
                ? `<button class="btn btn--ok btn--sm" type="button" data-plat-confirm="${p.id}">تأكيد</button>
                   <button class="btn btn--danger btn--sm" type="button" data-plat-reject="${p.id}">رفض</button>`
                : `<span class="badge badge--${p.status === "confirmed" ? "active" : "rejected"}">${p.status === "confirmed" ? "مؤكد" : "مرفوض"}</span>`}
            </div>
          </div>`).join("")
        : `<div class="empty">${ui.icon("chart")}<strong>مفيش طلبات اشتراك</strong>طلبات المعلمين هتظهر هنا.</div>`;
    }

    const subsBody = ui.qs("#platSubs");
    if (subsBody) {
      const list = platformBoard.subscriptions || [];
      subsBody.innerHTML = list.length
        ? list.map((s) => `
          <tr>
            <td data-label="المعلم"><strong class="small">${ui.esc(s.teacherName)}</strong></td>
            <td data-label="الباقة"><span class="small">${ui.esc(s.planCode || "—")}</span></td>
            <td data-label="من"><span class="small muted">${ui.fmtDate(s.startsOn)}</span></td>
            <td data-label="لحد"><span class="small muted">${s.endsOn ? ui.fmtDate(s.endsOn) : "—"}</span></td>
            <td data-label="الحالة">${s.canUse
              ? '<span class="badge badge--active">ساري</span>'
              : '<span class="badge badge--suspended">منتهي</span>'}</td>
          </tr>`).join("")
        : `<tr><td colspan="5"><div class="empty">${ui.icon("users")}<strong>مفيش اشتراكات</strong>لسه مفيش معلم مشترك.</div></td></tr>`;
    }
  }

  ui.qs("#platRefresh").addEventListener("click", loadPlatformBoard);

  document.addEventListener("click", async (e) => {
    const proof = e.target.closest("[data-plat-proof]");
    if (proof) {
      try { window.open(await api.paymentProofUrl(proof.dataset.platProof), "_blank", "noopener"); }
      catch (err) { ui.toast(err.message || "تعذّر فتح الصورة", "err"); }
      return;
    }

    const savePlan = e.target.closest("[data-save-plan]");
    if (savePlan) {
      const code = savePlan.dataset.savePlan;
      ui.setBusy(savePlan, true, "…");
      try {
        await api.savePlatformPlan({
          code,
          name: ui.qs(`[data-plan-name="${code}"]`).value.trim(),
          price: ui.qs(`[data-plan-price="${code}"]`).value,
          days: ui.qs(`[data-plan-days="${code}"]`).value,
          active: ui.qs(`[data-plan-active="${code}"]`).checked
        });
        await loadPlatformBoard();
        ui.toast("اتحفظت الباقة", "ok", 2500);
      } catch (err) {
        ui.toast(err.message || "تعذّر الحفظ", "err");
        ui.setBusy(savePlan, false);
      }
      return;
    }

    const confirmBtn = e.target.closest("[data-plat-confirm]");
    const rejectBtn = e.target.closest("[data-plat-reject]");
    if (confirmBtn || rejectBtn) {
      const btn = confirmBtn || rejectBtn;
      const id = confirmBtn ? confirmBtn.dataset.platConfirm : rejectBtn.dataset.platReject;
      if (confirmBtn && !confirm("متأكد إن التحويل وصل؟ الاشتراك هيتفعّل على طول.")) return;
      ui.setBusy(btn, true, "…");
      try {
        await api.confirmPlatformPayment(id, !!confirmBtn, "");
        await loadPlatformBoard();
        ui.toast(confirmBtn ? "تم تأكيد الاشتراك" : "تم رفض الطلب", "ok", 4000);
      } catch (err) {
        ui.toast(err.message || "تعذّر تحديث الطلب", "err");
        ui.setBusy(btn, false);
      }
    }
  });
  if (location.hash === "#requests") ui.qs('.tab[data-tab="requests"]')?.click();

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

  ui.qs("#addBtn").addEventListener("click", () => {
    addForm.reset();
    ui.qs("#aPassword").value = "123456";
    ui.qs("#aRole").value = "student";
    ui.showError(addError, "");
    addModal.hidden = false;
    ui.qs("#aFullName").focus();
  });
  ui.qs("#addCancel").addEventListener("click", () => { addModal.hidden = true; });
  addModal.addEventListener("click", (e) => { if (e.target === addModal) addModal.hidden = true; });

  addForm.addEventListener("submit", async (e) => {
    e.preventDefault();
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

    ui.setBusy(addSubmit, true, "بيتم الإنشاء…");
    try {
      await api.createPerson(payload);
      addModal.hidden = true;
      ui.toast("تمت إضافة الحساب", "ok");
    } catch (err) {
      ui.showError(addError, err.message || "تعذّرت الإضافة");
      ui.setBusy(addSubmit, false);
    }
  });

  /* ------------------------------ التحديث الحي ------------------------------ */
  try {
    unsubUsers = api.watchUsers((list) => {
      users = list.sort((a, b) => (a.profile?.fullName || "").localeCompare(b.profile?.fullName || "", "ar"));
      renderUsers();
    });
    unsubRequests = api.watchRoleRequests((list) => {
      requests = list;
      renderRequests();
    });
  } catch (err) {
    console.error(err);
    ui.toast("تعذّر تحميل البيانات", "err");
  }

  /* عدّاد طلبات اشتراك المعلمين في التاب */
  loadPlatformBoard().catch((err) => console.warn(err));

  window.addEventListener("beforeunload", () => {
    try { unsubUsers?.(); unsubRequests?.(); } catch (e) { /* تجاهل */ }
  });
}
