/* لوحة المعلم — فصول، طلاب، منهج، اختبارات، حصص، إشعارات، دردشة */
import { api } from "../backend.js";
import { ROLES } from "../config.js";
import { requireSession } from "../guard.js";
import * as ui from "../ui.js";

ui.initTheme();
ui.applyAppName();

const session = await requireSession({ roles: ["teacher", "manager"], allowPending: false });

if (session) {
  const me = session.profile;
  ui.renderShell({ active: "teacher", profile: me, title: "لوحة المعلم", subtitle: "فصولك وطلابك" });
  ui.hydrateIcons();

  /* حالة اشتراك المعلم في المنصة (المرحلة 5) */
  let plat = null;
  let platformLocked = false;
  let buyPlan = null;
  try {
    plat = await api.myPlatformSubscription();
    platformLocked = me.role === "teacher" && plat && plat.canUseTools === false;
  } catch (err) {
    console.warn("platform state:", err);
  }

  const CLASS_KEY = "manhag_current_class";
  const $ = (s) => ui.qs(s);

  let classes = [];
  let currentId = localStorage.getItem(CLASS_KEY) || null;
  let students = [], units = [], lessons = [], materials = [], exams = [], sessions = [], notifications = [];
  let classMsgs = [], dmMsgs = [];
  let joinRequests = [];
  let board = { requests: [], payments: [], subscribers: [], revenue: {} };
  let chatTimer = null;

  const cur = () => classes.find((c) => c.id === currentId) || null;

  /* ------------------------------ أدوات ------------------------------ */
  const money = () => "";
  const fmtLocal = (iso) => {
    if (!iso) return "";
    const d = new Date(iso);
    const off = d.getTimezoneOffset();
    return new Date(d.getTime() - off * 60000).toISOString().slice(0, 16);
  };
  const fmtSize = (b) => {
    const n = Number(b || 0);
    if (!n) return "";
    if (n < 1024) return `${n} بايت`;
    if (n < 1048576) return `${(n / 1024).toFixed(0)} ك.ب`;
    return `${(n / 1048576).toFixed(1)} م.ب`;
  };
  const sessionBadge = (s) => {
    if (s === "live") return '<span class="badge badge--active">شغالة دلوقتي</span>';
    if (s === "ended") return '<span class="badge">انتهت</span>';
    if (s === "cancelled") return '<span class="badge badge--rejected">ملغاة</span>';
    return '<span class="badge badge--pending">قادمة</span>';
  };

  function showTab(name) {
    ui.qsa(".tab").forEach((t) => t.classList.toggle("is-active", t.dataset.tab === name));
    ["classes", "students", "joins", "subs", "platform", "curriculum", "exams", "sessions", "notifications", "chat"].forEach((k) => {
      const sec = ui.qs(`#tab-${k}`);
      if (sec) sec.hidden = k !== name;
    });
    ui.qs("#classBar").hidden = !currentId || name === "classes" || name === "joins" || name === "subs" || name === "platform";
    if (name === "platform") renderPlatformCard(ui.qs("#platformCard"), false);
    if (name === "chat") loadChat();
    if (name === "joins") loadJoinRequests();
    if (name === "subs") loadSubs();
    if (name === "notifications") loadNotifications();
  }

  /* ------------------------------ تحميل ------------------------------ */
  async function renderEarnings() {
    const sec = ui.qs("#tab-classes");
    if (!sec) return;
    let e = null;
    try { e = await api.teacherEarnings(); } catch (err) { console.warn(err); }
    if (!e) return;
    let box = ui.qs("#earningsCard");
    if (!box) {
      box = document.createElement("div");
      box.id = "earningsCard";
      box.style.marginBottom = "1rem";
      sec.insertBefore(box, sec.firstChild);
    }
    const pct = e.commissionMode === "percent" ? `${e.teacherPct}%` : "بدون نسبة";
    box.innerHTML = `
      <div class="grid grid--stats">
        <div class="stat"><div class="stat__icon">${ui.icon("users")}</div>
          <div><div class="stat__num">${e.studentsCount}</div><div class="stat__label">طالب مشترك</div></div></div>
        <div class="stat"><div class="stat__icon" style="background:var(--ok-soft);color:var(--ok)">${ui.icon("chart")}</div>
          <div><div class="stat__num">${e.payingStudents}</div><div class="stat__label">طالب باشتراك ساري</div></div></div>
        <div class="stat"><div class="stat__icon" style="background:var(--accent-soft);color:var(--accent-600)">${ui.icon("chart")}</div>
          <div><div class="stat__num">${Math.round(e.teacherShare)}</div><div class="stat__label">نصيبك (${pct})</div></div></div>
        <div class="stat"><div class="stat__icon" style="background:var(--brand-soft);color:var(--brand-500)">${ui.icon("chart")}</div>
          <div><div class="stat__num">${Math.round(e.totalPaid)}</div><div class="stat__label">إجمالي المدفوع لطلابك</div></div></div>
      </div>`;
  }

  async function loadClasses() {
    classes = await api.listClasses();
    await renderEarnings();
    if (!classes.find((c) => c.id === currentId)) currentId = classes[0]?.id || null;
    if (currentId) localStorage.setItem(CLASS_KEY, currentId);
    renderClassSelect();
    renderClasses();
  }

  async function loadClassData() {
    if (!currentId) {
      students = []; units = []; lessons = []; materials = []; exams = []; sessions = [];
      renderStudents(); renderCurriculum(); renderExams(); renderSessions();
      return;
    }
    const [st, un, ls, mt, ex, se] = await Promise.all([
      api.classStudents(currentId),
      api.listUnits(currentId),
      api.listLessons(currentId),
      api.listMaterials(currentId),
      api.listExams(currentId),
      api.listSessions(currentId)
    ]);
    students = st; units = un; lessons = ls; materials = mt; exams = ex; sessions = se;
    renderStudents(); renderCurriculum(); renderExams(); renderSessions(); fillStudentSelects();
  }

  async function loadNotifications() {
    try {
      notifications = await api.listNotifications(30);
      renderNotifications();
    } catch (err) { ui.toast(err.message || "تعذّر تحميل التنبيهات", "err"); }
  }

  async function loadChat() {
    if (!currentId) return;
    try {
      classMsgs = await api.listClassMessages(currentId);
      renderChat();
      const dmId = ui.qs("#dmStudent")?.value;
      if (dmId) { dmMsgs = await api.listDirectMessages(dmId); renderDm(); }
    } catch (err) { ui.toast(err.message || "تعذّرت الدردشة", "err"); }
  }

  /* ------------------------------ فصولي ------------------------------ */
  function renderClassSelect() {
    const sel = ui.qs("#classSelect");
    sel.innerHTML = classes.map((c) => `<option value="${c.id}">${ui.esc(c.name)}</option>`).join("");
    if (currentId) sel.value = currentId;
    const c = cur();
    ui.qs("#classMeta").textContent = c ? `${c.studentCount} طالب · كود الدعوة ${c.inviteCode}` : "";
    ui.qs("#studentsCount").hidden = !c;
    ui.qs("#studentsCount").textContent = c ? String(c.studentCount) : "0";
  }

  function renderClasses() {
    const box = ui.qs("#classesGrid");
    if (!classes.length) {
      box.innerHTML = `
        <div class="card" style="grid-column:1/-1">
          <div class="empty">${ui.icon("book")}<strong>لسه مفيش فصول</strong>ابدأ بإنشاء أول فصل، وبعدها ضيف طلابك.</div>
        </div>`;
      return;
    }
    box.innerHTML = classes.map((c) => `
      <div class="card">
        <div class="card__head">
          <div>
            <h3 style="margin-bottom:.15rem">${ui.esc(c.name)}</h3>
            <p class="muted small" style="margin:0">${ui.esc(c.gradeLevel || "بدون صف دراسي")}</p>
          </div>
          <span class="badge badge--teacher">${c.studentCount} طالب</span>
        </div>
        <p class="small muted" style="min-height:2.4em">${ui.esc(c.description || "بدون وصف")}</p>
        <div class="row" style="gap:.4rem;margin-bottom:.7rem">
          <span class="badge" dir="ltr">${ui.esc(c.inviteCode)}</span>
          <button class="btn btn--ghost btn--sm" type="button" data-copy="${ui.esc(c.inviteCode)}">نسخ الكود</button>
        </div>
        <div class="row" style="gap:.4rem">
          <button class="btn btn--primary btn--sm" type="button" data-open-class="${c.id}">فتح الفصل</button>
          <button class="btn btn--ghost btn--sm" type="button" data-edit-class="${c.id}">تعديل</button>
          <button class="btn btn--danger btn--sm" type="button" data-delete-class="${c.id}">حذف</button>
        </div>
      </div>`).join("");
  }

  /* ------------------------------ الطلاب ------------------------------ */
  function renderStudents() {
    const body = ui.qs("#studentsBody");
    if (!body) return;
    if (!students.length) {
      body.innerHTML = `<tr><td colspan="4"><div class="empty">${ui.icon("users")}<strong>مفيش طلاب في الفصل</strong>ضيف طالب بالبريد أو اسم المستخدم.</div></td></tr>`;
      return;
    }
    body.innerHTML = students.map((s) => `
      <tr>
        <td data-label="الطالب">
          <div class="cell-user">
            ${ui.avatarHTML({ profile: { fullName: s.fullName } })}
            <div><strong>${ui.esc(s.fullName || s.username)}</strong><span dir="ltr">@${ui.esc(s.username)}</span></div>
          </div>
        </td>
        <td data-label="البريد"><span class="small" dir="ltr">${ui.esc(s.email)}</span></td>
        <td data-label="الانضمام"><span class="small muted">${ui.fmtDate(s.joinedAt)}</span></td>
        <td data-label="إجراءات">
          <div class="actions">
            <button class="btn btn--ghost btn--sm" type="button" data-dm-student="${s.uid}">رسالة</button>
            <button class="btn btn--danger btn--sm" type="button" data-remove-student="${s.uid}">إزالة</button>
          </div>
        </td>
      </tr>`).join("");
  }

  function fillStudentSelects() {
    const opts = students.map((s) => `<option value="${s.uid}">${ui.esc(s.fullName || s.username)}</option>`).join("");
    const dm = ui.qs("#dmStudent");
    if (dm) dm.innerHTML = opts || `<option value="">مفيش طلاب</option>`;
    const nt = ui.qs("#notifyTarget");
    if (nt) nt.innerHTML = `<option value="">كل طلاب الفصل</option>` + opts;
  }

  /* ------------------------------ اشتراك المنصة ------------------------------ */
  async function loadPlatform() {
    try {
      plat = await api.myPlatformSubscription();
    } catch (err) {
      console.warn(err);
      return;
    }
    renderPlatformCard(ui.qs("#platformCard"), false);
    if (platformLocked) renderPlatformCard(ui.qs("#platformLock"), true);
  }

  function renderPlatformCard(box, lock) {
    if (!box) return;
    if (!plat) {
      box.innerHTML = '<div class="card"><div class="empty"><strong>تعذّر تحميل حالة الاشتراك</strong></div></div>';
      return;
    }
    const plans = plat.plans || [];
    const status = plat.status || "none";
    const active = status === "active" && plat.canUseTools !== false;
    const ends = plat.endsOn ? ui.fmtDate(plat.endsOn) : "";
    const days = plat.daysLeft;

    const head = lock
      ? `<h3 style="margin:0 0 .3rem">اشتراكك في المنصة انتهى</h3>
         <p class="muted small" style="margin:0">أدوات المعلم (الفصول، الدروس، الاختبارات، الحصص) مقفولة لحد ما تجدد الاشتراك.</p>`
      : `<div class="card__head"><div><h3>اشتراكك في المنصة</h3>
           <p class="muted small">باقة شهرية أو ربع سنوية أو سنوية — بتفتح أدوات المعلم.</p></div>
           ${active ? '<span class="badge badge--active">ساري</span>' : '<span class="badge badge--rejected">مقفول</span>'}</div>`;

    const statusLine = active
      ? `<div class="notice notice--ok"><span data-icon="check"></span><div>
           اشتراكك ساري${plat.planName ? ` (${ui.esc(plat.planName)})` : ""} لحد <strong>${ends}</strong>${days !== null && days !== undefined ? ` — باقي ${days} يوم` : ""}.
         </div></div>`
      : `<div class="notice notice--warn"><span data-icon="lock"></span><div>
           ${status === "expired" ? "اشتراكك انتهى." : "مفيش اشتراك مفعّل."} اختار باقة وحوّل المبلغ عشان تفتح أدواتك.
         </div></div>`;

    const soon = plat.expiringSoon
      ? `<div class="notice notice--warn" style="margin-top:.6rem"><span data-icon="clock"></span><div>
           اشتراكك هينتهي ${ends} — جدد قبل الميعاد عشان أدواتك متتقفلش.
         </div></div>` : "";

    const pending = plat.pendingPayment
      ? `<div class="notice notice--info" style="margin-top:.6rem"><span data-icon="clock"></span><div>
           إثبات تحويل بمبلغ ${Number(plat.pendingPayment.amount)} جنيه وصل ومستني تأكيد الإدارة.
         </div></div>` : "";

    const planBtns = plans.map((p) => `
      <button class="btn ${active ? "btn--ghost" : "btn--primary"} btn--sm" type="button"
        data-buy-plan="${ui.esc(p.code)}" data-plan-price="${p.price}" data-plan-name="${ui.esc(p.name)}">
        ${ui.esc(p.name)} — ${Number(p.price)} جنيه / ${p.days} يوم
      </button>`).join(" ");

    box.innerHTML = `<div class="card">
      ${head}
      ${statusLine}${soon}${pending}
      <div style="margin-top:.8rem">
        <div class="small muted" style="margin-bottom:.4rem">اختار الباقة:</div>
        <div class="row" style="gap:.5rem;flex-wrap:wrap">${planBtns || '<span class="small muted">مفيش باقات متاحة — كلّم الإدارة.</span>'}</div>
      </div>
      <div class="notice notice--info" style="margin-top:.8rem"><span data-icon="info"></span><div class="small">
        الدفع على فودافون كاش: <strong dir="ltr">${ui.esc(plat.wallet || "")}</strong> — بعد التحويل ارفع صورة التحويل، والإدارة بتأكد وتفعّل الاشتراك.
      </div></div>
    </div>`;
    ui.hydrateIcons(box);
  }

  /* ------------------------------ الاشتراكات والمدفوعات ------------------------------ */
  const kindText = (k) => (k === "session" ? "حصة" : "محتوى");

  async function loadSubs() {
    try {
      board = await api.teacherSubscriptionBoard();
    } catch (err) {
      ui.toast(err.message || "تعذّر تحميل الاشتراكات", "err");
      return;
    }
    renderSubs();
    fillTeacherForm();
  }

  function fillTeacherForm() {
    if (!ui.qs("#tpForm") || ui.qs("#tpForm").dataset.filled === "1") return;
    api.teacherProfile(me.meta.uid).then((p) => {
      if (!p) return;
      ui.qs("#tpHeadline").value = p.headline || "";
      ui.qs("#tpSubjects").value = p.subjects || "";
      ui.qs("#tpAbout").value = p.about || "";
      ui.qs("#tpContentPrice").value = Number(p.contentPrice || 0);
      ui.qs("#tpContentDays").value = Number(p.contentDays || 30);
      ui.qs("#tpSessionPrice").value = Number(p.sessionPrice || 0);
      ui.qs("#tpExperience").value = p.experience || "";
      ui.qs("#tpPaymentNote").value = p.paymentNote || "";
      ui.qs("#tpPublic").checked = p.isPublic !== false;
      ui.qs("#tpForm").dataset.filled = "1";
    }).catch((err) => console.warn(err));
  }

  function renderSubs() {
    const pendingReq = (board.requests || []).filter((r) => r.status === "pending");
    const pendingPay = (board.payments || []).filter((p) => p.status === "submitted");
    const activeSubs = (board.subscribers || []).filter((s) => s.canChat);

    const badge = ui.qs("#subsCount");
    if (badge) {
      const n = pendingReq.length + pendingPay.length;
      badge.hidden = !n;
      badge.textContent = String(n);
    }

    const rev = board.revenue || {};
    const stats = ui.qs("#subsStats");
    if (stats) {
      stats.innerHTML = `
        <div class="stat"><div class="stat__icon">${ui.icon("chart")}</div>
          <div><div class="stat__num">${Number(rev.confirmed || 0)}</div><div class="stat__label">إجمالي المتحصل (جنيه)</div></div></div>
        <div class="stat"><div class="stat__icon" style="background:var(--ok-soft);color:var(--ok)">${ui.icon("chart")}</div>
          <div><div class="stat__num">${Math.round(Number(rev.teacherShare || 0))}</div><div class="stat__label">نصيبك${rev.commissionMode === "percent" ? ` (${rev.teacherPct}%)` : ""}</div></div></div>
        <div class="stat"><div class="stat__icon" style="background:var(--accent-soft);color:var(--accent-600)">${ui.icon("users")}</div>
          <div><div class="stat__num">${activeSubs.length}</div><div class="stat__label">اشتراك ساري</div></div></div>
        <div class="stat"><div class="stat__icon" style="background:var(--warn-soft);color:var(--warn)">${ui.icon("clock")}</div>
          <div><div class="stat__num">${pendingPay.length}</div><div class="stat__label">دفعة مستنية تأكيد</div></div></div>`;
    }

    const reqBox = ui.qs("#subRequests");
    if (reqBox) {
      const list = board.requests || [];
      reqBox.innerHTML = list.length
        ? list.map((r) => `
          <div class="row row--between" style="border-bottom:1px solid var(--line);padding:.55rem 0;gap:.6rem;align-items:flex-start">
            <div>
              <strong class="small">${ui.esc(r.studentName)}</strong>
              <div class="tiny muted" dir="ltr">@${ui.esc(r.username)}</div>
              <div class="tiny muted">اشتراك ${kindText(r.kind)} · ${Number(r.price)} جنيه · ${ui.fmtDate(r.createdAt)}</div>
              ${r.note ? `<div class="tiny muted">«${ui.esc(r.note)}»</div>` : ""}
            </div>
            <div class="row" style="gap:.4rem;flex-wrap:wrap;justify-content:flex-end">
              ${r.status === "pending"
                ? `<button class="btn btn--ok btn--sm" type="button" data-approve-sub="${r.id}">موافقة</button>
                   <button class="btn btn--danger btn--sm" type="button" data-reject-sub="${r.id}">رفض</button>`
                : `<span class="badge badge--${r.status === "active" ? "active" : r.status === "rejected" ? "rejected" : "pending"}">${
                    r.status === "active" ? "مفعّل" : r.status === "approved" ? "بانتظار الدفع" : "مرفوض"}</span>`}
            </div>
          </div>`).join("")
        : `<div class="empty">${ui.icon("chart")}<strong>مفيش طلبات اشتراك</strong>لما طالب يطلب اشتراك هيظهر هنا.</div>`;
    }

    const payBox = ui.qs("#subPayments");
    if (payBox) {
      const list = board.payments || [];
      payBox.innerHTML = list.length
        ? list.map((p) => `
          <div class="row row--between" style="border-bottom:1px solid var(--line);padding:.55rem 0;gap:.6rem;align-items:flex-start">
            <div>
              <strong class="small">${ui.esc(p.studentName)}</strong>
              <div class="tiny muted">${Number(p.amount)} جنيه · ${kindText(p.kind)} · ${ui.fmtDateTime(p.submittedAt)}</div>
              ${p.reference ? `<div class="tiny muted" dir="ltr">من: ${ui.esc(p.reference)}</div>` : ""}
              ${p.note ? `<div class="tiny muted">«${ui.esc(p.note)}»</div>` : ""}
            </div>
            <div class="row" style="gap:.4rem;flex-wrap:wrap;justify-content:flex-end">
              ${p.proofPath ? `<button class="btn btn--ghost btn--sm" type="button" data-proof="${ui.esc(p.proofPath)}">صورة التحويل</button>` : ""}
              ${p.status === "submitted"
                ? `<button class="btn btn--ok btn--sm" type="button" data-confirm-pay="${p.id}">تأكيد</button>
                   <button class="btn btn--danger btn--sm" type="button" data-reject-pay="${p.id}">رفض</button>`
                : `<span class="badge badge--${p.status === "confirmed" ? "active" : "rejected"}">${p.status === "confirmed" ? "مؤكد" : "مرفوض"}</span>`}
            </div>
          </div>`).join("")
        : `<div class="empty">${ui.icon("chart")}<strong>مفيش مدفوعات</strong>الدفعات اللي الطلاب بيبعتها هتظهر هنا.</div>`;
    }

    const subsBody = ui.qs("#subsBody");
    if (subsBody) {
      const list = board.subscribers || [];
      subsBody.innerHTML = list.length
        ? list.map((s) => `
          <tr>
            <td data-label="الطالب"><strong class="small">${ui.esc(s.studentName)}</strong></td>
            <td data-label="النوع"><span class="small">${kindText(s.kind)}</span></td>
            <td data-label="من"><span class="small muted">${ui.fmtDate(s.startsOn)}</span></td>
            <td data-label="لحد"><span class="small muted">${s.endsOn ? ui.fmtDate(s.endsOn) : "مفتوح"}</span></td>
            <td data-label="الحالة">${s.canChat
              ? '<span class="badge badge--active">ساري</span>'
              : '<span class="badge badge--suspended">منتهي</span>'}</td>
          </tr>`).join("")
        : `<tr><td colspan="5"><div class="empty">${ui.icon("users")}<strong>مفيش مشتركين</strong>لسه محدش اشترك معاك.</div></td></tr>`;
    }
  }

  /* ------------------------------ طلبات الانضمام ------------------------------ */
  async function loadJoinRequests() {
    try {
      joinRequests = await api.teacherJoinRequests(null);
    } catch (err) {
      ui.toast(err.message || "تعذّر تحميل طلبات الانضمام", "err");
      return;
    }
    renderJoinRequests();
  }

  const joinBadge = (s) => {
    if (s === "pending") return '<span class="badge badge--pending">بانتظار الموافقة</span>';
    if (s === "approved") return '<span class="badge badge--active">مقبول</span>';
    if (s === "rejected") return '<span class="badge badge--rejected">مرفوض</span>';
    return `<span class="badge">${ui.esc(s || "")}</span>`;
  };

  function renderJoinRequests() {
    const pending = joinRequests.filter((r) => r.status === "pending");
    const badge = ui.qs("#joinsCount");
    if (badge) {
      badge.hidden = !pending.length;
      badge.textContent = String(pending.length);
    }

    const box = ui.qs("#joinPendingList");
    if (box) {
      box.innerHTML = pending.length
        ? pending.map((r) => `
          <div class="row row--between" style="border-bottom:1px solid var(--line);padding:.6rem 0;gap:.6rem;align-items:flex-start">
            <div class="cell-user">
              ${ui.avatarHTML({ profile: { fullName: r.studentName } })}
              <div>
                <strong class="small">${ui.esc(r.studentName)}</strong>
                <span dir="ltr">@${ui.esc(r.username)}</span>
                <div class="tiny muted">${ui.esc(r.className)} · ${ui.fmtDate(r.createdAt)}</div>
                ${r.message ? `<div class="tiny muted">«${ui.esc(r.message)}»</div>` : ""}
              </div>
            </div>
            <div class="actions">
              <button class="btn btn--ok btn--sm" type="button" data-approve-join="${r.id}">موافقة</button>
              <button class="btn btn--danger btn--sm" type="button" data-reject-join="${r.id}">رفض</button>
            </div>
          </div>`).join("")
        : `<div class="empty">${ui.icon("users")}<strong>مفيش طلبات جديدة</strong>لما طالب يبعت طلب انضمام لفصلك هتلاقيه هنا.</div>`;
    }

    const body = ui.qs("#joinAllBody");
    if (body) {
      body.innerHTML = joinRequests.length
        ? joinRequests.map((r) => `
          <tr>
            <td data-label="الطالب">
              <div><strong class="small">${ui.esc(r.studentName)}</strong>
              <div class="tiny muted" dir="ltr">@${ui.esc(r.username)} · ${ui.esc(r.email)}</div></div>
            </td>
            <td data-label="الفصل"><span class="small">${ui.esc(r.className)}</span></td>
            <td data-label="تاريخ الطلب"><span class="small muted">${ui.fmtDateTime(r.createdAt)}</span></td>
            <td data-label="الحالة">${joinBadge(r.status)}</td>
          </tr>`).join("")
        : `<tr><td colspan="4"><div class="empty">${ui.icon("users")}<strong>مفيش طلبات</strong>لسه محدش طلب ينضم لفصولك.</div></td></tr>`;
    }
  }

  /* ------------------------------ المنهج ------------------------------ */
  function renderCurriculum() {
    const uBox = ui.qs("#unitsList");
    uBox.innerHTML = units.length
      ? units.map((u) => `
        <div class="row row--between" style="border:1px solid var(--line);border-radius:10px;padding:.5rem .7rem">
          <span class="small"><strong>${ui.esc(u.title)}</strong></span>
          <button class="btn btn--danger btn--sm" type="button" data-delete-unit="${u.id}">حذف</button>
        </div>`).join("")
      : `<p class="small muted">مفيش وحدات بعد.</p>`;

    const sel = ui.qs("#lessonUnit");
    sel.innerHTML = `<option value="">بدون وحدة</option>` +
      units.map((u) => `<option value="${u.id}">${ui.esc(u.title)}</option>`).join("");

    const box = ui.qs("#lessonsList");
    if (!lessons.length) {
      box.innerHTML = `<div class="empty">${ui.icon("book")}<strong>مفيش دروس</strong>أضف درس من الفورم اللي فوق.</div>`;
      return;
    }
    box.innerHTML = lessons.map((l) => {
      const unit = units.find((u) => u.id === l.unitId);
      const files = materials.filter((m) => m.lessonId === l.id);
      return `
        <div class="card" style="margin-bottom:.7rem;box-shadow:none">
          <div class="row row--between" style="align-items:flex-start">
            <div class="grow">
              <strong>${ui.esc(l.title)}</strong>
              <span class="badge" style="margin-inline-start:.4rem">${ui.esc(unit?.title || "بدون وحدة")}</span>
              ${l.isPublished ? "" : '<span class="badge badge--pending">غير منشور</span>'}
              ${l.isPreview ? '<span class="badge badge--active">معاينة عامة</span>' : ""}
            </div>
            <div class="row" style="gap:.35rem">
              <button class="btn btn--ghost btn--sm" type="button" data-preview-lesson="${l.id}">${l.isPreview ? "إلغاء المعاينة" : "معاينة عامة"}</button>
              <button class="btn btn--ghost btn--sm" type="button" data-edit-lesson="${l.id}">تعديل</button>
              <button class="btn btn--danger btn--sm" type="button" data-delete-lesson="${l.id}">حذف</button>
            </div>
          </div>
          ${l.content ? `<p class="small muted" style="margin:.5rem 0 0">${ui.esc(l.content.slice(0, 220))}${l.content.length > 220 ? "…" : ""}</p>` : ""}
          <div class="row" style="gap:.4rem;margin-top:.6rem;align-items:center">
            <input class="input" type="file" data-file-for="${l.id}" style="max-width:240px">
            <button class="btn btn--primary btn--sm" type="button" data-upload-material="${l.id}">رفع ملف للدرس</button>
            ${files.map((m) => `
              <span class="badge">
                ${ui.icon("book")} ${ui.esc(m.title)} ${fmtSize(m.sizeBytes)}
                <button class="btn btn--ghost btn--sm" type="button" data-download-material="${m.id}" style="padding:0 .35rem">فتح</button>
                <button class="btn btn--ghost btn--sm" type="button" data-preview-material="${m.id}" style="padding:0 .35rem">${m.isPreview ? "إلغاء المعاينة" : "معاينة"}</button>
                <button class="btn btn--danger btn--sm" type="button" data-delete-material="${m.id}" style="padding:0 .35rem">حذف</button>
              </span>`).join("")}
          </div>
        </div>`;
    }).join("");
  }

  /* ------------------------------ الاختبارات ------------------------------ */
  function renderExams() {
    const box = ui.qs("#examsList");
    if (!exams.length) {
      box.innerHTML = `<div class="empty">${ui.icon("check")}<strong>مفيش اختبارات</strong>أنشئ اختبار بأسئلة اختيار من متعدد وحدد موعده.</div>`;
      return;
    }
    box.innerHTML = exams.map((e) => `
      <div class="card" style="margin-bottom:.7rem;box-shadow:none">
        <div class="row row--between" style="align-items:flex-start">
          <div>
            <strong>${ui.esc(e.title)}</strong>
            ${e.isPublished ? '<span class="badge badge--active" style="margin-inline-start:.4rem">منشور</span>' : '<span class="badge badge--pending" style="margin-inline-start:.4rem">مسودة</span>'}
            <div class="small muted" style="margin-top:.25rem">
              ${e.questions.length} سؤال · ${e.totalPoints} درجة
              ${e.opensAt ? ` · يفتح ${ui.fmtDateTime(e.opensAt)}` : ""}
              ${e.closesAt ? ` · يقفل ${ui.fmtDateTime(e.closesAt)}` : ""}
              ${e.durationMinutes ? ` · ${e.durationMinutes} دقيقة` : ""}
            </div>
          </div>
          <div class="row" style="gap:.35rem">
            ${e.isPublished ? "" : `<button class="btn btn--ok btn--sm" type="button" data-publish-exam="${e.id}">نشر لطلاب الفصل</button>`}
            <button class="btn btn--danger btn--sm" type="button" data-delete-exam="${e.id}">حذف</button>
          </div>
        </div>
        <details style="margin-top:.5rem">
          <summary class="small muted" style="cursor:pointer">عرض الأسئلة</summary>
          <ol class="small" style="margin:.5rem 0 0;padding-inline-start:1.2rem">
            ${e.questions.map((q) => `<li>${ui.esc(q.question)} <span class="muted">(${q.points} درجة)</span></li>`).join("")}
          </ol>
        </details>
      </div>`).join("");
  }

  /* ------------------------------ الحصص ------------------------------ */
  function renderSessions() {
    const box = ui.qs("#sessionsList");
    if (!sessions.length) {
      box.innerHTML = `<div class="empty">${ui.icon("clock")}<strong>مفيش حصص</strong>ضيف حصة بموعدها، وابدأها في وقتها.</div>`;
      return;
    }
    box.innerHTML = sessions.map((s) => `
      <div class="card" style="margin-bottom:.7rem;box-shadow:none;${s.status === "live" ? "border-color:var(--ok)" : ""}">
        <div class="row row--between" style="align-items:flex-start">
          <div>
            <strong>${ui.esc(s.title)}</strong> ${sessionBadge(s.status)}
            <div class="small muted" style="margin-top:.25rem">
              ${ui.fmtDateTime(s.startsAt)}${s.endsAt ? ` → ${ui.fmtDateTime(s.endsAt)}` : ""}
              ${s.location ? ` · ${ui.esc(s.location)}` : ""}
            </div>
            ${s.meetingUrl ? `<a class="small" href="${ui.esc(s.meetingUrl)}" target="_blank" rel="noopener" dir="ltr">${ui.esc(s.meetingUrl)}</a>` : ""}
          </div>
          <div class="row" style="gap:.35rem">
            ${s.status === "live"
              ? `<button class="btn btn--ghost btn--sm" type="button" data-end-session="${s.id}">إنهاء الحصة</button>`
              : `<button class="btn btn--ok btn--sm" type="button" data-start-session="${s.id}">بدء الحصة</button>`}
            <button class="btn btn--danger btn--sm" type="button" data-delete-session="${s.id}">حذف</button>
          </div>
        </div>
      </div>`).join("");
  }

  /* ------------------------------ الإشعارات ------------------------------ */
  function renderNotifications() {
    const box = ui.qs("#notificationsList");
    if (!notifications.length) {
      box.innerHTML = `<div class="empty">${ui.icon("bell")}<strong>مفيش تنبيهات</strong>ابعت أول تنبيه من الفورم.</div>`;
      return;
    }
    box.innerHTML = notifications.map((n) => `
      <div style="border-bottom:1px solid var(--line);padding:.55rem 0">
        <div class="row row--between">
          <strong class="small">${ui.esc(n.title)}</strong>
          <span class="tiny muted">${ui.fmtDateTime(n.createdAt)}</span>
        </div>
        ${n.body ? `<div class="small muted">${ui.esc(n.body)}</div>` : ""}
        <div class="tiny muted">${n.recipientId ? "لطالب واحد" : "لكل الفصل"}</div>
      </div>`).join("");
  }

  /* ------------------------------ الدردشة ------------------------------ */
  function bubble(m, mine) {
    return `<div style="align-self:${mine ? "flex-start" : "flex-end"};max-width:85%;
        background:${mine ? "var(--brand-soft)" : "var(--surface-2)"};
        border:1px solid var(--line);border-radius:12px;padding:.45rem .7rem">
        <div class="small">${ui.esc(m.body)}</div>
        <div class="tiny muted" style="margin-top:.15rem">${ui.fmtDateTime(m.createdAt)}</div>
      </div>`;
  }

  function renderChat() {
    const box = ui.qs("#classChat");
    if (!box) return;
    box.innerHTML = classMsgs.length
      ? classMsgs.map((m) => bubble(m, m.senderId === me.meta.uid)).join("")
      : `<p class="small muted">مفيش رسائل في الفصل ده بعد.</p>`;
    box.scrollTop = box.scrollHeight;
  }

  function renderDm() {
    const box = ui.qs("#dmChat");
    if (!box) return;
    box.innerHTML = dmMsgs.length
      ? dmMsgs.map((m) => bubble(m, m.senderId === me.meta.uid)).join("")
      : `<p class="small muted">مفيش رسائل فردية بعد.</p>`;
    box.scrollTop = box.scrollHeight;
  }

  /* ------------------------------ أحداث عامة ------------------------------ */
  ui.qsa(".tab").forEach((t) => t.addEventListener("click", () => showTab(t.dataset.tab)));

  ui.qs("#classSelect").addEventListener("change", async (e) => {
    currentId = e.target.value;
    localStorage.setItem(CLASS_KEY, currentId);
    renderClassSelect();
    await loadClassData();
    ui.toast("تم تبديل الفصل", "ok", 1500);
  });

  ui.qsa(".modal").forEach((m) => m.addEventListener("click", (e) => { if (e.target === m) m.hidden = true; }));

  document.addEventListener("click", (e) => {
    const buy = e.target.closest("[data-buy-plan]");
    if (!buy) return;
    buyPlan = buy.dataset.buyPlan;
    ui.qs("#platMeta").textContent = `باقة ${buy.dataset.planName} — ${Number(buy.dataset.planPrice)} جنيه`;
    ui.qs("#platAmount").value = Number(buy.dataset.planPrice);
    ui.qs("#platReference").value = "";
    ui.qs("#platNote").value = "";
    ui.qs("#platProof").value = "";
    ui.showError(ui.qs("#platError"), "");
    ui.qs("#platModal").hidden = false;
  });

  ui.qs("#platSubmit").addEventListener("click", async () => {
    const btn = ui.qs("#platSubmit");
    const file = ui.qs("#platProof").files?.[0] || null;
    if (!buyPlan) return;
    if (!file) return ui.showError(ui.qs("#platError"), "ارفع صورة التحويل");
    ui.setBusy(btn, true, "بيتبعت…");
    ui.showError(ui.qs("#platError"), "");
    try {
      await api.submitPlatformPayment({
        planCode: buyPlan,
        amount: ui.qs("#platAmount").value,
        reference: ui.qs("#platReference").value.trim(),
        proofFile: file,
        note: ui.qs("#platNote").value.trim()
      });
      ui.qs("#platModal").hidden = true;
      await loadPlatform();
      ui.toast("الإثبات اتبعت — استنى تأكيد الإدارة", "ok", 6000);
    } catch (err) {
      ui.showError(ui.qs("#platError"), err.message || "تعذّر إرسال الإثبات");
    } finally {
      ui.setBusy(btn, false);
    }
  });
  ui.qsa("[data-close]").forEach((b) => b.addEventListener("click", () => { ui.qs(`#${b.dataset.close}`).hidden = true; }));

  /* ----- الفصل ----- */
  ui.qs("#newClassBtn").addEventListener("click", () => {
    ui.qs("#classForm").reset();
    ui.qs("#clsId").value = "";
    ui.qs("#classModalTitle").textContent = "فصل جديد";
    ui.showError(ui.qs("#classError"), "");
    ui.qs("#classModal").hidden = false;
    ui.qs("#clsName").focus();
  });

  ui.qs("#classForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const id = ui.qs("#clsId").value;
    const payload = {
      name: ui.qs("#clsName").value.trim(),
      gradeLevel: ui.qs("#clsGrade").value.trim(),
      description: ui.qs("#clsDesc").value.trim()
    };
    if (payload.name.length < 2) return ui.showError(ui.qs("#classError"), "اكتب اسم الفصل");
    const btn = ui.qs("#classSubmit");
    ui.setBusy(btn, true, "بيتم الحفظ…");
    try {
      if (id) await api.updateClass(id, payload);
      else {
        const created = await api.createClass(payload);
        currentId = created.id;
        localStorage.setItem(CLASS_KEY, currentId);
      }
      ui.qs("#classModal").hidden = true;
      await loadClasses();
      await loadClassData();
      ui.toast("تم حفظ الفصل", "ok");
    } catch (err) {
      ui.showError(ui.qs("#classError"), err.message || "تعذّر الحفظ");
    } finally { ui.setBusy(btn, false); }
  });

  /* ----- الطلاب ----- */
  ui.qs("#addStudentForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const btn = ui.qs("#addStudentBtn");
    const identifier = ui.qs("#studentIdentifier").value.trim();
    ui.showError(ui.qs("#studentError"), "");
    if (!identifier) return ui.showError(ui.qs("#studentError"), "اكتب البريد أو اسم المستخدم");
    if (!currentId) return ui.showError(ui.qs("#studentError"), "اختار فصل الأول");
    ui.setBusy(btn, true, "بيتم البحث…");
    try {
      const user = await api.findUserForClass(identifier);
      if (!user) throw new Error("مفيش حساب نشط بالبريد أو اسم المستخدم ده");
      await api.addStudentToClass(currentId, user.uid);
      ui.qs("#studentIdentifier").value = "";
      await loadClasses();
      await loadClassData();
      ui.toast(`تمت إضافة ${user.fullName || user.username}`, "ok");
    } catch (err) {
      ui.showError(ui.qs("#studentError"), err.message || "تعذّرت الإضافة");
    } finally { ui.setBusy(btn, false); }
  });

  /* ----- الوحدات والدروس ----- */
  ui.qs("#unitForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!currentId) return ui.toast("اختار فصل الأول", "err");
    const title = ui.qs("#unitTitle").value.trim();
    if (title.length < 2) return ui.toast("اكتب اسم الوحدة", "err");
    try {
      await api.createUnit({ classId: currentId, title, sortOrder: units.length + 1 });
      ui.qs("#unitTitle").value = "";
      units = await api.listUnits(currentId);
      renderCurriculum();
      ui.toast("تمت إضافة الوحدة", "ok");
    } catch (err) { ui.toast(err.message || "تعذّرت الإضافة", "err"); }
  });

  ui.qs("#lessonForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const btn = ui.qs("#lessonSubmit");
    ui.showError(ui.qs("#lessonError"), "");
    const editId = ui.qs("#lessonForm").dataset.editId || null;
    const payload = {
      id: editId,
      classId: currentId,
      unitId: ui.qs("#lessonUnit").value || null,
      title: ui.qs("#lessonTitle").value.trim(),
      content: ui.qs("#lessonContent").value.trim(),
      sortOrder: Number(ui.qs("#lessonOrder").value || 0),
      isPublished: true
    };
    if (!payload.title) return ui.showError(ui.qs("#lessonError"), "اكتب عنوان الدرس");
    if (!currentId) return ui.showError(ui.qs("#lessonError"), "اختار فصل الأول");
    const file = ui.qs("#lessonFile").files?.[0];

    ui.setBusy(btn, true, file ? "بيرفع الملف…" : "بيتم الحفظ…");
    try {
      const saved = await api.saveLesson(payload);
      if (file) {
        await api.uploadMaterial({ classId: currentId, lessonId: saved.id, title: file.name, file });
      }
      delete ui.qs("#lessonForm").dataset.editId;
      ui.qs("#lessonForm").reset();
      await loadClassData();
      ui.toast("تم حفظ الدرس", "ok");
    } catch (err) {
      ui.showError(ui.qs("#lessonError"), err.message || "تعذّر الحفظ");
    } finally { ui.setBusy(btn, false); }
  });

  /* ----- الاختبارات ----- */
  function questionBlock(i) {
    return `
      <div class="card" data-q="${i}" style="box-shadow:none;padding:.7rem">
        <div class="field" style="margin-bottom:.5rem">
          <label>السؤال ${i + 1}</label>
          <input class="input" data-q-text placeholder="نص السؤال">
        </div>
        <div class="row" style="gap:.4rem">
          <input class="input grow" data-q-opt="0" placeholder="اختيار 1">
          <input class="input grow" data-q-opt="1" placeholder="اختيار 2">
        </div>
        <div class="row" style="gap:.4rem;margin-top:.4rem">
          <input class="input grow" data-q-opt="2" placeholder="اختيار 3">
          <input class="input grow" data-q-opt="3" placeholder="اختيار 4">
        </div>
        <div class="row" style="gap:.4rem;margin-top:.4rem">
          <select class="select" data-q-correct style="max-width:180px">
            <option value="0">الصح: اختيار 1</option>
            <option value="1">الصح: اختيار 2</option>
            <option value="2">الصح: اختيار 3</option>
            <option value="3">الصح: اختيار 4</option>
          </select>
          <input class="input" data-q-points type="number" min="0" step="0.5" value="1" style="max-width:110px" placeholder="درجة">
          <button class="btn btn--danger btn--sm" type="button" data-remove-q>حذف السؤال</button>
        </div>
      </div>`;
  }

  ui.qs("#newExamBtn").addEventListener("click", () => {
    if (!currentId) return ui.toast("اختار فصل الأول", "err");
    ui.qs("#examForm").reset();
    ui.qs("#questionsList").innerHTML = "";
    addQuestion();
    ui.showError(ui.qs("#examError"), "");
    ui.qs("#examModal").hidden = false;
  });

  function addQuestion() {
    const list = ui.qs("#questionsList");
    list.insertAdjacentHTML("beforeend", questionBlock(list.children.length));
  }
  ui.qs("#addQuestionBtn").addEventListener("click", addQuestion);
  ui.qs("#questionsList").addEventListener("click", (e) => {
    const rm = e.target.closest("[data-remove-q]");
    if (rm) rm.closest("[data-q]").remove();
  });

  ui.qs("#examForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const btn = ui.qs("#examSubmit");
    ui.showError(ui.qs("#examError"), "");
    const title = ui.qs("#exTitle").value.trim();
    if (!title) return ui.showError(ui.qs("#examError"), "اكتب عنوان الاختبار");

    const questions = [];
    ui.qsa("[data-q]", ui.qs("#questionsList")).forEach((block) => {
      const text = block.querySelector("[data-q-text]").value.trim();
      const opts = Array.from(block.querySelectorAll("[data-q-opt]")).map((i) => i.value.trim());
      const filled = opts.filter(Boolean);
      if (!text || filled.length < 2) return;
      questions.push({
        question: text,
        options: filled,
        correctIndex: Math.min(Number(block.querySelector("[data-q-correct]").value || 0), filled.length - 1),
        points: Number(block.querySelector("[data-q-points]").value || 1)
      });
    });
    if (!questions.length) return ui.showError(ui.qs("#examError"), "ضيف سؤال واحد على الأقل باختيارين");

    ui.setBusy(btn, true, "بيتم الحفظ…");
    try {
      await api.createExam({
        classId: currentId,
        title,
        description: "",
        opensAt: ui.qs("#exOpens").value ? new Date(ui.qs("#exOpens").value).toISOString() : null,
        closesAt: ui.qs("#exCloses").value ? new Date(ui.qs("#exCloses").value).toISOString() : null,
        durationMinutes: ui.qs("#exDuration").value || null,
        questions
      });
      ui.qs("#examModal").hidden = true;
      await loadClassData();
      ui.toast("تم إنشاء الاختبار", "ok");
    } catch (err) {
      ui.showError(ui.qs("#examError"), err.message || "تعذّر الحفظ");
    } finally { ui.setBusy(btn, false); }
  });

  /* ----- الحصص ----- */
  ui.qs("#newSessionBtn").addEventListener("click", () => {
    if (!currentId) return ui.toast("اختار فصل الأول", "err");
    ui.qs("#sessionForm").reset();
    ui.showError(ui.qs("#sessionError"), "");
    ui.qs("#ssStart").value = fmtLocal(new Date().toISOString());
    ui.qs("#sessionModal").hidden = false;
  });

  ui.qs("#sessionForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const btn = ui.qs("#sessionSubmit");
    ui.showError(ui.qs("#sessionError"), "");
    const title = ui.qs("#ssTitle").value.trim();
    const start = ui.qs("#ssStart").value;
    if (!title) return ui.showError(ui.qs("#sessionError"), "اكتب عنوان الحصة");
    if (!start) return ui.showError(ui.qs("#sessionError"), "حدد وقت البداية");

    ui.setBusy(btn, true, "بيتم الحفظ…");
    try {
      await api.createSession({
        classId: currentId,
        title,
        startsAt: new Date(start).toISOString(),
        endsAt: ui.qs("#ssEnd").value ? new Date(ui.qs("#ssEnd").value).toISOString() : null,
        location: ui.qs("#ssPlace").value.trim(),
        meetingUrl: ui.qs("#ssUrl").value.trim()
      });
      ui.qs("#sessionModal").hidden = true;
      await loadClassData();
      ui.toast("تمت إضافة الحصة", "ok");
    } catch (err) {
      ui.showError(ui.qs("#sessionError"), err.message || "تعذّر الحفظ");
    } finally { ui.setBusy(btn, false); }
  });

  /* ----- الإشعارات ----- */
  ui.qs("#notifyForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const btn = ui.qs("#notifySubmit");
    ui.showError(ui.qs("#notifyError"), "");
    const title = ui.qs("#notifyTitle").value.trim();
    if (!title) return ui.showError(ui.qs("#notifyError"), "اكتب عنوان التنبيه");
    if (!currentId) return ui.showError(ui.qs("#notifyError"), "اختار فصل الأول");
    ui.setBusy(btn, true, "بيتم الإرسال…");
    try {
      await api.createNotification({
        classId: currentId,
        recipientId: ui.qs("#notifyTarget").value || null,
        title,
        body: ui.qs("#notifyBody").value.trim(),
        kind: "teacher"
      });
      ui.qs("#notifyForm").reset();
      await loadNotifications();
      ui.toast("تم إرسال التنبيه", "ok");
    } catch (err) {
      ui.showError(ui.qs("#notifyError"), err.message || "تعذّر الإرسال");
    } finally { ui.setBusy(btn, false); }
  });

  /* ----- الدردشة ----- */
  ui.qs("#classChatForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const input = ui.qs("#classChatInput");
    const body = input.value.trim();
    if (!body) return;
    input.value = "";
    try {
      await api.sendClassMessage(currentId, body);
      await loadChat();
    } catch (err) { ui.toast(err.message || "تعذّر الإرسال", "err"); }
  });

  const dmHint = (studentId) => {
    const el = ui.qs("#dmHint");
    if (!el) return;
    const sub = (board.subscribers || []).find((s) => s.studentId === studentId);
    if (sub && sub.canChat) {
      el.textContent = `اشتراك ${kindText(sub.kind)} ساري — الرسائل مفتوحة.`;
    } else if (sub) {
      el.textContent = "الاشتراك منتهي — الشات مقفول لحد التجديد.";
    } else {
      el.textContent = "الطالب ده مش عنده اشتراك ساري — الرسائل بينكم مقفولة.";
    }
  };

  ui.qs("#dmStudent").addEventListener("change", async () => {
    const id = ui.qs("#dmStudent").value;
    if (!id) return;
    dmHint(id);
    dmMsgs = await api.listDirectMessages(id);
    renderDm();
  });

  ui.qs("#dmForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const input = ui.qs("#dmInput");
    const id = ui.qs("#dmStudent").value;
    const body = input.value.trim();
    if (!body || !id) return;
    input.value = "";
    try {
      await api.sendDirectMessage(id, body);
      dmMsgs = await api.listDirectMessages(id);
      renderDm();
    } catch (err) { ui.toast(err.message || "تعذّر الإرسال", "err"); }
  });

  ui.qs("#refreshChatBtn").addEventListener("click", loadChat);

  ui.qs("#tpForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const btn = ui.qs("#tpSaveBtn");
    ui.setBusy(btn, true, "بيتحفظ…");
    ui.showError(ui.qs("#tpError"), "");
    try {
      await api.saveTeacherProfile({
        headline: ui.qs("#tpHeadline").value.trim(),
        subjects: ui.qs("#tpSubjects").value.trim(),
        about: ui.qs("#tpAbout").value.trim(),
        contentPrice: ui.qs("#tpContentPrice").value,
        contentDays: ui.qs("#tpContentDays").value,
        sessionPrice: ui.qs("#tpSessionPrice").value,
        experience: ui.qs("#tpExperience").value,
        paymentNote: ui.qs("#tpPaymentNote").value.trim(),
        isPublic: ui.qs("#tpPublic").checked
      });
      ui.qs("#tpForm").dataset.filled = "1";
      await loadSubs();
      ui.toast("اتحفظت إعدادات ملفك وأسعارك", "ok", 4000);
    } catch (err) {
      ui.showError(ui.qs("#tpError"), err.message || "تعذّر الحفظ");
    } finally {
      ui.setBusy(btn, false);
    }
  });

  /* ----- أحداث الأزرار المتكررة ----- */
  document.addEventListener("click", async (e) => {
    const t = e.target;
    const copy = t.closest("[data-copy]");
    if (copy) {
      try { await navigator.clipboard.writeText(copy.dataset.copy); ui.toast("تم نسخ الكود", "ok", 1500); }
      catch { ui.toast(copy.dataset.copy, "ok", 3000); }
      return;
    }

    const openClass = t.closest("[data-open-class]");
    if (openClass) {
      currentId = openClass.dataset.openClass;
      localStorage.setItem(CLASS_KEY, currentId);
      renderClassSelect();
      await loadClassData();
      showTab("students");
      return;
    }

    const editClass = t.closest("[data-edit-class]");
    if (editClass) {
      const c = classes.find((x) => x.id === editClass.dataset.editClass);
      if (!c) return;
      ui.qs("#clsId").value = c.id;
      ui.qs("#clsName").value = c.name;
      ui.qs("#clsGrade").value = c.gradeLevel || "";
      ui.qs("#clsDesc").value = c.description || "";
      ui.qs("#classModalTitle").textContent = "تعديل الفصل";
      ui.qs("#classModal").hidden = false;
      return;
    }

    const delClass = t.closest("[data-delete-class]");
    if (delClass) {
      if (!confirm("حذف الفصل؟ هيتحذف معاه الطلاب المشتركين والدروس والاختبارات والحصص.")) return;
      try {
        await api.deleteClass(delClass.dataset.deleteClass);
        if (currentId === delClass.dataset.deleteClass) { currentId = null; localStorage.removeItem(CLASS_KEY); }
        await loadClasses();
        await loadClassData();
        ui.toast("تم حذف الفصل", "ok");
      } catch (err) { ui.toast(err.message || "تعذّر الحذف", "err"); }
      return;
    }

    const rmStudent = t.closest("[data-remove-student]");
    if (rmStudent) {
      if (!confirm("إزالة الطالب من الفصل؟")) return;
      try {
        await api.removeStudentFromClass(currentId, rmStudent.dataset.removeStudent);
        await loadClasses();
        await loadClassData();
        ui.toast("تمت الإزالة", "ok");
      } catch (err) { ui.toast(err.message || "تعذّرت الإزالة", "err"); }
      return;
    }

    const dmBtn = t.closest("[data-dm-student]");
    if (dmBtn) {
      showTab("chat");
      ui.qs("#dmStudent").value = dmBtn.dataset.dmStudent;
      dmMsgs = await api.listDirectMessages(dmBtn.dataset.dmStudent);
      renderDm();
      ui.qs("#dmInput").focus();
      return;
    }

    const delUnit = t.closest("[data-delete-unit]");
    if (delUnit) {
      if (!confirm("حذف الوحدة؟ دروسها هتفضل بدون وحدة.")) return;
      try {
        await api.deleteUnit(delUnit.dataset.deleteUnit);
        units = await api.listUnits(currentId);
        lessons = await api.listLessons(currentId);
        renderCurriculum();
      } catch (err) { ui.toast(err.message || "تعذّر الحذف", "err"); }
      return;
    }

    const editLesson = t.closest("[data-edit-lesson]");
    if (editLesson) {
      const l = lessons.find((x) => x.id === editLesson.dataset.editLesson);
      if (!l) return;
      ui.qs("#lessonForm").dataset.editId = l.id;
      ui.qs("#lessonTitle").value = l.title;
      ui.qs("#lessonUnit").value = l.unitId || "";
      ui.qs("#lessonContent").value = l.content || "";
      ui.qs("#lessonOrder").value = l.sortOrder || 0;
      showTab("curriculum");
      ui.qs("#lessonTitle").focus();
      ui.toast("بتعدّل درس موجود — اضغط حفظ الدرس", "ok", 2500);
      return;
    }

    const delLesson = t.closest("[data-delete-lesson]");
    if (delLesson) {
      if (!confirm("حذف الدرس؟")) return;
      try {
        await api.deleteLesson(delLesson.dataset.deleteLesson);
        await loadClassData();
        ui.toast("تم حذف الدرس", "ok");
      } catch (err) { ui.toast(err.message || "تعذّر الحذف", "err"); }
      return;
    }

    const uploadBtn = t.closest("[data-upload-material]");
    if (uploadBtn) {
      const lessonId = uploadBtn.dataset.uploadMaterial;
      const input = ui.qs(`[data-file-for="${lessonId}"]`);
      const file = input?.files?.[0];
      if (!file) return ui.toast("اختار ملف الأول", "err");
      ui.setBusy(uploadBtn, true, "بيرفع…");
      try {
        await api.uploadMaterial({ classId: currentId, lessonId, title: file.name, file });
        await loadClassData();
        ui.toast("تم رفع الملف", "ok");
      } catch (err) {
        ui.toast(err.message || "تعذّر الرفع", "err");
        ui.setBusy(uploadBtn, false);
      }
      return;
    }

    const dl = t.closest("[data-download-material]");
    if (dl) {
      const m = materials.find((x) => x.id === dl.dataset.downloadMaterial);
      if (!m) return;
      try {
        const url = await api.materialUrl(m.filePath);
        window.open(url, "_blank", "noopener");
      } catch (err) { ui.toast(err.message || "تعذّر فتح الملف", "err"); }
      return;
    }

    const dmMat = t.closest("[data-delete-material]");
    if (dmMat) {
      const m = materials.find((x) => x.id === dmMat.dataset.deleteMaterial);
      if (!m || !confirm("حذف الملف؟")) return;
      try {
        await api.deleteMaterial(m.id, m.filePath);
        await loadClassData();
        ui.toast("تم حذف الملف", "ok");
      } catch (err) { ui.toast(err.message || "تعذّر الحذف", "err"); }
      return;
    }

    const publish = t.closest("[data-publish-exam]");
    if (publish) {
      ui.setBusy(publish, true, "…");
      try {
        await api.publishExam(publish.dataset.publishExam, students.map((s) => s.uid));
        await loadClassData();
        ui.toast("تم نشر الاختبار لطلاب الفصل", "ok");
      } catch (err) {
        ui.toast(err.message || "تعذّر النشر", "err");
        ui.setBusy(publish, false);
      }
      return;
    }

    const delExam = t.closest("[data-delete-exam]");
    if (delExam) {
      if (!confirm("حذف الاختبار وأسئلته؟")) return;
      try {
        await api.deleteExam(delExam.dataset.deleteExam);
        await loadClassData();
        ui.toast("تم حذف الاختبار", "ok");
      } catch (err) { ui.toast(err.message || "تعذّر الحذف", "err"); }
      return;
    }

    const approveSub = t.closest("[data-approve-sub]");
    const rejectSub = t.closest("[data-reject-sub]");
    if (approveSub || rejectSub) {
      const btn = approveSub || rejectSub;
      const id = approveSub ? approveSub.dataset.approveSub : rejectSub.dataset.rejectSub;
      ui.setBusy(btn, true, "…");
      try {
        const res = await api.decideSubscriptionRequest(id, !!approveSub, "");
        await loadSubs();
        ui.toast(res === "active" ? "الاشتراك اتفعّل والشات اتفتح" : (approveSub ? "تمت الموافقة — الطالب هيدفع" : "تم رفض الطلب"), "ok", 5000);
      } catch (err) {
        ui.toast(err.message || "تعذّر تحديث الطلب", "err");
        ui.setBusy(btn, false);
      }
      return;
    }

    const confirmPay = t.closest("[data-confirm-pay]");
    const rejectPay = t.closest("[data-reject-pay]");
    if (confirmPay || rejectPay) {
      const btn = confirmPay || rejectPay;
      const id = confirmPay ? confirmPay.dataset.confirmPay : rejectPay.dataset.rejectPay;
      if (confirmPay && !confirm("متأكد إن التحويل وصل؟ الاشتراك هيتفعّل على طول.")) return;
      ui.setBusy(btn, true, "…");
      try {
        await api.confirmPayment(id, !!confirmPay, "");
        await loadSubs();
        ui.toast(confirmPay ? "تم تأكيد الدفعة — الاشتراك اتفعّل" : "تم رفض الدفعة", "ok", 5000);
      } catch (err) {
        ui.toast(err.message || "تعذّر تحديث الدفعة", "err");
        ui.setBusy(btn, false);
      }
      return;
    }

    const proof = t.closest("[data-proof]");
    if (proof) {
      try { window.open(await api.paymentProofUrl(proof.dataset.proof), "_blank", "noopener"); }
      catch (err) { ui.toast(err.message || "تعذّر فتح الصورة", "err"); }
      return;
    }

    const previewLesson = t.closest("[data-preview-lesson]");
    if (previewLesson) {
      const id = previewLesson.dataset.previewLesson;
      const l = lessons.find((x) => x.id === id);
      try {
        await api.setLessonPreview(id, !(l && l.isPreview));
        await loadClassData();
        ui.toast("اتحدّثت معاينة الدرس", "ok", 1500);
      } catch (err) { ui.toast(err.message || "تعذّر التحديث", "err"); }
      return;
    }

    const previewMaterial = t.closest("[data-preview-material]");
    if (previewMaterial) {
      const id = previewMaterial.dataset.previewMaterial;
      const m = materials.find((x) => x.id === id);
      try {
        await api.setMaterialPreview(id, !(m && m.isPreview));
        await loadClassData();
        ui.toast("اتحدّثت معاينة الملف", "ok", 1500);
      } catch (err) { ui.toast(err.message || "تعذّر التحديث", "err"); }
      return;
    }

    const joinApprove = t.closest("[data-approve-join]");
    const joinReject = t.closest("[data-reject-join]");
    if (joinApprove || joinReject) {
      const btn = joinApprove || joinReject;
      const id = joinApprove ? joinApprove.dataset.approveJoin : joinReject.dataset.rejectJoin;
      ui.setBusy(btn, true, "…");
      try {
        await api.decideJoinRequest(id, !!joinApprove);
        await loadJoinRequests();
        await loadClasses();
        await loadClassData();
        ui.toast(joinApprove ? "تمت الموافقة — الطالب بقى في الفصل" : "تم رفض الطلب", "ok");
      } catch (err) {
        ui.toast(err.message || "تعذّر تحديث الطلب", "err");
        ui.setBusy(btn, false);
      }
      return;
    }

    const startBtn = t.closest("[data-start-session]");
    if (startBtn) {
      ui.setBusy(startBtn, true, "…");
      try {
        await api.setSessionStatus(startBtn.dataset.startSession, "live");
        await loadClassData();
        ui.toast("الحصة شغالة دلوقتي — ظاهرة للطلاب", "ok");
      } catch (err) {
        ui.toast(err.message || "تعذّر البدء", "err");
        ui.setBusy(startBtn, false);
      }
      return;
    }

    const endBtn = t.closest("[data-end-session]");
    if (endBtn) {
      ui.setBusy(endBtn, true, "…");
      try {
        await api.setSessionStatus(endBtn.dataset.endSession, "ended");
        await loadClassData();
        ui.toast("تم إنهاء الحصة", "ok");
      } catch (err) {
        ui.toast(err.message || "تعذّر الإنهاء", "err");
        ui.setBusy(endBtn, false);
      }
      return;
    }

    const delSession = t.closest("[data-delete-session]");
    if (delSession) {
      if (!confirm("حذف الحصة؟")) return;
      try {
        await api.deleteSession(delSession.dataset.deleteSession);
        await loadClassData();
        ui.toast("تم حذف الحصة", "ok");
      } catch (err) { ui.toast(err.message || "تعذّر الحذف", "err"); }
      return;
    }
  });

  /* ------------------------------ التشغيل ------------------------------ */
  if (platformLocked) {
    /* اشتراك المنصة منتهي: قفل الأدوات مع رسالة تجديد واضحة */
    ui.qsa(".tabs").forEach((el) => { el.hidden = true; });
    ["classes", "students", "joins", "subs", "platform", "curriculum", "exams",
     "sessions", "notifications", "chat"].forEach((k) => {
      const sec = ui.qs(`#tab-${k}`);
      if (sec) sec.hidden = true;
    });
    ui.qs("#classBar").hidden = true;
    ui.qs("#newClassBtn").hidden = true;
    ui.qs("#platformLock").hidden = false;
    renderPlatformCard(ui.qs("#platformLock"), true);
  } else {
    try {
      await loadClasses();
      await loadClassData();
      await loadJoinRequests();
      await loadSubs();
      showTab(classes.length ? "classes" : "classes");
      chatTimer = setInterval(() => {
        if (!ui.qs("#tab-chat").hidden) loadChat();
      }, 15000);
    } catch (err) {
      console.error(err);
      ui.toast(err.message || "تعذّر تحميل بيانات المعلم", "err");
    }
  }
}
