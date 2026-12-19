/* لوحة المعلم — فصول، طلاب، منهج، اختبارات، حصص، إشعارات، دردشة */
import { api } from "../backend.js?v=20261219-1055";
import { ROLES } from "../config.js?v=20261219-1055";
import { requireSession } from "../guard.js?v=20261219-1055";
import * as ui from "../ui.js?v=20261219-1055";
import { mountBottomNav } from "../bottomnav.js?v=20261219-1055";
import { mountWhiteboard } from "../whiteboard.js?v=20261219-1055";
import { mountStudio } from "../slides.js?v=20261219-1055";
import { mountGames } from "../games.js?v=20261219-1055";
import { mountLabs } from "../labs.js?v=20261219-1055";

ui.initTheme();
ui.applyAppName();

const session = await requireSession({ roles: ["teacher", "manager"], allowPending: false });

if (session) {
  const me = session.profile;
  ui.renderShell({ active: "teacher", profile: me, title: "لوحة المعلم", subtitle: "فصولك وطلابك" });
  ui.hydrateIcons();
  if (me.role === "teacher") mountBottomNav("teacher");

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
    ["classes", "students", "joins", "subs", "comm", "courses", "curriculum", "exams", "homework", "attendance", "board", "studio", "games", "lab", "sessions", "notifications", "chat"].forEach((k) => {
      const sec = ui.qs(`#tab-${k}`);
      if (sec) sec.hidden = k !== name;
    });
    ui.qs("#classBar").hidden = !currentId || name === "classes" || name === "joins" || name === "subs" || name === "comm";
    if (name === "comm") loadCommission();
    if (name === "courses") loadCourses();
    if (name === "chat") loadChat();
    if (name === "joins") loadJoinRequests();
    if (name === "subs") loadSubs();
    if (name === "notifications") loadNotifications();
    if (name === "attendance") loadAttendance();
    if (name === "board") loadBoard();
    if (name === "studio") loadStudio();
    if (name === "games") loadGames();
    if (name === "lab") loadLab();
    else lab?.pause?.();
    if (name === "homework") loadHomework();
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
      api.listClassSessions(currentId)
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
      if (dmId) await loadDm(dmId);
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
            <div><strong>${studentBtn(s.uid, s.fullName || s.username)}</strong><span dir="ltr">@${ui.esc(s.username)}</span></div>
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

  /* ------------------------------ فتح ملف الطالب ------------------------------ */
  const studentBtn = (id, name) => (id
    ? `<button class="studentlink" type="button" data-student="${ui.esc(id)}" title="افتح ملف الطالب">${ui.esc(name)}</button>`
    : ui.esc(name));

  /* ------------------------------ مستحقاتي من اشتراكات الطلاب ------------------------------ */
  let commission = null;

  async function loadCommission() {
    const box = ui.qs("#commCard");
    if (!box) return;
    ui.listState(box, { kind: "loading", title: "جاري تحميل المستحقات…" });
    try {
      commission = await api.teacherCommissionSummary();
    } catch (err) {
      ui.listState(box, { kind: "error", iconName: "chart", title: "تعذّر تحميل المستحقات", detail: err.message || "", retry: loadCommission });
      return;
    }
    ui.listReady(box);
    renderCommission();
  }

  function renderCommission() {
    const box = ui.qs("#commCard");
    if (!box || !commission) return;
    const c = commission;
    const money = (n) => `${Number(n || 0).toLocaleString("en-US")} جنيه`;
    const payments = (c.payments || []).slice(0, 12);

    box.innerHTML = `
      <div class="grid grid--stats">
        <div class="stat"><div class="stat__icon">${ui.icon("chart")}</div>
          <div><div class="stat__num">${Number(c.total || 0)}</div><div class="stat__label">إجمالي اشتراكات طلابك (جنيه)</div></div></div>
        <div class="stat"><div class="stat__icon" style="background:var(--ok-soft);color:var(--ok)">${ui.icon("chart")}</div>
          <div><div class="stat__num">${Number(c.share || 0)}</div><div class="stat__label">نصيبك بعد نسبة المنصة ${Number(c.pct || 0)}%</div></div></div>
        <div class="stat"><div class="stat__icon" style="background:var(--brand-soft);color:var(--brand-500)">${ui.icon("users")}</div>
          <div><div class="stat__num">${Number(c.paidOut || 0)}</div><div class="stat__label">اتحوّل لك</div></div></div>
        <div class="stat"><div class="stat__icon" style="background:var(--warn-soft);color:var(--warn)">${ui.icon("clock")}</div>
          <div><div class="stat__num">${Number(c.due || 0)}</div><div class="stat__label">لسه مستحق</div></div></div>
      </div>

      <div class="card" style="margin-top:1rem" id="withdrawCard">
        <div class="card__head"><div><h3>اطلب سحب رصيد</h3>
          <p class="muted small">المتاح للدولوقتي: <strong>${money(c.due)}</strong>${Number(c.pendingWithdrawals || 0) > 0 ? ` · في ${money(c.pendingWithdrawals)} طلبات سحب معلّقة` : ""}</p></div></div>
        <form id="withdrawForm" class="row" style="gap:.5rem;align-items:flex-end;flex-wrap:wrap">
          <div class="field" style="margin:0;min-width:150px">
            <label for="wdAmount">المبلغ (جنيه)</label>
            <input class="input" id="wdAmount" type="number" min="1" step="1" inputmode="decimal" required>
          </div>
          <div class="field" style="margin:0;min-width:190px">
            <label for="wdWallet">رقم المحفظة اللي تستلم عليها</label>
            <input class="input" id="wdWallet" dir="ltr" placeholder="01xxxxxxxxx" required>
          </div>
          <button class="btn btn--primary" type="submit" id="wdSubmit">اطلب سحب</button>
        </form>
        <div id="wdList" style="margin-top:.8rem"></div>
      </div>

      <div class="card" style="margin-top:1rem">
        <div class="card__head"><div><h3>آخر الدفعات</h3>
          <p class="muted small">النسبة بتتسجل وقت الدفع، فتغييرها بعد كده مبيأثرش على الدفعات القديمة.</p></div></div>
        ${payments.length ? payments.map((p) => `
          <div class="row row--between" style="border-bottom:1px solid var(--line);padding:.55rem 0;gap:.6rem">
            <div>
              <strong class="small">${studentBtn(p.studentId, p.studentName)}</strong>
              <div class="tiny muted">${kindText(p.kind)} · ${money(p.amount)} · ${ui.fmtDateTime(p.submittedAt)}</div>
              ${p.status === "confirmed"
                ? `<div class="tiny muted">نصيبك ${money(p.teacherShare)} · المنصة ${money(p.platformShare)} (${Number(p.platformPct)}%)${p.paidOut ? " · اتحوّل" : ""}</div>`
                : ""}
            </div>
            <div>${p.status === "confirmed"
              ? `<span class="badge badge--active">مؤكد</span>`
              : p.status === "rejected"
                ? `<span class="badge badge--rejected">مرفوض</span>`
                : `<span class="badge badge--pending">مستني تأكيد الإدارة</span>`}</div>
          </div>`).join("") : `<div class="empty">${ui.icon("chart")}<strong>مفيش دفعات لسه</strong>لما طالب يدفع ويتم التأكيد هتظهر هنا.</div>`}
      </div>

      <div class="card" style="margin-top:1rem">
        <div class="card__head"><div><h3>التحويلات اللي وصلتك</h3></div></div>
        ${(c.payouts || []).length ? (c.payouts || []).map((po) => `
          <div class="row row--between" style="border-bottom:1px solid var(--line);padding:.45rem 0">
            <span class="small">${money(po.amount)}</span>
            <span class="tiny muted">${ui.fmtDateTime(po.createdAt)}${po.note ? ` · ${ui.esc(po.note)}` : ""}</span>
          </div>`).join("") : `<p class="small muted">مفيش تحويلات لسه.</p>`}
      </div>`;

    renderWithdrawals();
  }

  /* ------------------------------ طلبات السحب ------------------------------ */
  let withdrawals = { available: 0, requests: [] };

  function withdrawalBadge(st) {
    if (st === "approved") return '<span class="badge badge--active">اتحوّل</span>';
    if (st === "rejected") return '<span class="badge badge--rejected">مرفوض</span>';
    return '<span class="badge badge--pending">مستني المدير</span>';
  }

  function renderWithdrawals() {
    const box = ui.qs("#wdList");
    if (!box) return;
    const list = withdrawals.requests || [];
    box.innerHTML = list.length ? list.map((w) => `
      <div class="row row--between" style="border-bottom:1px solid var(--line);padding:.45rem 0">
        <div><strong class="small">${money(w.amount)}</strong>
          <div class="tiny muted" dir="ltr">${ui.esc(w.wallet)}</div>
          ${w.reference ? `<div class="tiny muted" dir="ltr">مرجع: ${ui.esc(w.reference)}</div>` : ""}</div>
        <div style="text-align:end">${withdrawalBadge(w.status)}
          <div class="tiny muted">${ui.fmtDateTime(w.requestedAt)}</div></div>
      </div>`).join("") : `<p class="small muted">مفيش طلبات سحب لسه.</p>`;
  }

  async function loadWithdrawals() {
    try {
      withdrawals = await api.teacherWithdrawals();
    } catch (err) {
      withdrawals = { available: 0, requests: [] };
    }
    renderWithdrawals();
  }

  document.addEventListener("submit", async (e) => {
    if (e.target.id !== "withdrawForm") return;
    e.preventDefault();
    const btn = ui.qs("#wdSubmit");
    const amount = Number(ui.qs("#wdAmount").value);
    const wallet = ui.qs("#wdWallet").value.trim();
    if (!(amount > 0)) return ui.toast("اكتب مبلغ صحيح", "err");
    if (!wallet) return ui.toast("اكتب رقم المحفظة", "err");
    ui.setBusy(btn, true, "بيتبعت…");
    try {
      await api.requestWithdrawal(amount, wallet);
      ui.qs("#wdAmount").value = "";
      await loadCommission();
      await loadWithdrawals();
      ui.toast("طلب السحب اتبعت للإدارة", "ok", 4000);
    } catch (err) {
      ui.toast(err.message || "تعذّر إرسال الطلب", "err");
    } finally {
      ui.setBusy(btn, false);
    }
  });

  /* ------------------------------ كورساتي ------------------------------ */
  let myCourses = [];
  let lessonCourse = null;

  async function loadCourses() {
    const box = ui.qs("#coursesBox");
    if (!box) return;
    ui.listState(box, { kind: "loading", title: "جاري تحميل الكورسات…" });
    try {
      myCourses = await api.teacherCourses();
    } catch (err) {
      ui.listState(box, { kind: "error", iconName: "book", title: "تعذّر تحميل الكورسات", detail: err.message || "", retry: loadCourses });
      return;
    }
    ui.listReady(box);
    renderCourses();
  }

  function statCard(icon, num, label, tone) {
    const style = tone ? `style="background:var(--${tone}-soft);color:var(--${tone})"` : "";
    return `<div class="stat"><div class="stat__icon" ${style}>${ui.icon(icon)}</div>
      <div><div class="stat__num">${Number(num || 0).toLocaleString("en-US")}</div><div class="stat__label">${ui.esc(label)}</div></div></div>`;
  }

  function renderCourses() {
    const box = ui.qs("#coursesBox");
    if (!box) return;
    const totalSales = myCourses.reduce((a, c) => a + Number(c.sales || 0), 0);
    const totalEarn = myCourses.reduce((a, c) => a + Number(c.earnings || 0), 0);
    box.innerHTML = `
      <div class="grid grid--stats">
        ${statCard("book", myCourses.length, "كورسات عندك")}
        ${statCard("chart", totalSales, "إجمالي المبيعات (جنيه)", "brand")}
        ${statCard("users", totalEarn, "نصيبك بعد نسبة المنصة", "ok")}
      </div>

      <div class="card" style="margin-top:1rem">
        <div class="card__head"><div><h3>كورس جديد</h3>
          <p class="muted small">انشره في المتجر عشان الطلاب يشوفوه. السعر صفر = كورس مجاني.</p></div></div>
        <form id="courseForm">
          <div class="field"><label for="courseTitle">اسم الكورس</label>
            <input class="input" id="courseTitle" required></div>
          <div class="field"><label for="courseDesc">وصف مختصر</label>
            <textarea class="input" id="courseDesc" rows="2" style="resize:vertical"></textarea></div>
          <div class="row" style="gap:.5rem;flex-wrap:wrap">
            <div class="field" style="margin:0;min-width:140px"><label for="coursePrice">السعر (جنيه)</label>
              <input class="input" id="coursePrice" type="number" min="0" step="1" value="0" inputmode="decimal"></div>
            <label class="switch" style="margin:0;flex:1"><div class="switch__text"><strong>انشره في المتجر</strong><span>يظهر للطلاب</span></div>
              <input type="checkbox" id="coursePublished"></label>
          </div>
          <button class="btn btn--primary" type="submit" id="courseSubmit" style="margin-top:.7rem">إنشاء الكورس</button>
        </form>
      </div>

      <div class="card" style="margin-top:1rem">
        <div class="card__head"><div><h3>كورساتك</h3></div><span class="badge">${myCourses.length}</span></div>
        ${myCourses.length ? myCourses.map((c) => `
          <div class="row row--between" style="border-bottom:1px solid var(--line);padding:.6rem 0;gap:.6rem;align-items:flex-start">
            <div>
              <strong class="small">${ui.esc(c.title)}</strong>
              ${c.isPublished ? '<span class="badge badge--active" style="margin-inline-start:.4rem">منشور</span>' : '<span class="badge badge--pending" style="margin-inline-start:.4rem">مسودة</span>'}
              <div class="tiny muted">${ui.priceLabel(c.price)} · ${Number(c.lessonsCount || 0)} درس · ${Number(c.students || 0)} طالب</div>
              <div class="tiny muted">مبيعات ${money(c.sales)} · نصيبك ${money(c.earnings)}${Number(c.pendingPurchases || 0) ? ` · ${Number(c.pendingPurchases)} شراء مستني التأكيد` : ""}</div>
            </div>
            <div class="row" style="gap:.35rem;flex-wrap:wrap;justify-content:flex-end">
              <button class="btn btn--ghost btn--sm" type="button" data-lessons="${ui.esc(c.id)}">الدروس</button>
              <button class="btn btn--ghost btn--sm" type="button" data-toggle-course="${ui.esc(c.id)}" data-pub="${c.isPublished ? "1" : "0"}">${c.isPublished ? "إلغاء النشر" : "نشر"}</button>
              <button class="btn btn--danger btn--sm" type="button" data-del-course="${ui.esc(c.id)}">حذف</button>
            </div>
          </div>`).join("") : `<div class="empty">${ui.icon("book")}<strong>مفيش كورسات</strong>ابدأ بكورس جديد فوق.</div>`}
      </div>`;
    ui.hydrateIcons();
  }

  document.addEventListener("submit", async (e) => {
    if (e.target.id !== "courseForm") return;
    e.preventDefault();
    const btn = ui.qs("#courseSubmit");
    ui.setBusy(btn, true, "بيتحفظ…");
    try {
      await api.saveCourse({
        title: ui.qs("#courseTitle").value.trim(),
        description: ui.qs("#courseDesc").value.trim(),
        price: ui.qs("#coursePrice").value,
        published: ui.qs("#coursePublished").checked
      });
      ui.qs("#courseForm").reset();
      ui.qs("#coursePrice").value = "0";
      await loadCourses();
      ui.toast("اتعمل الكورس", "ok", 3000);
    } catch (err) {
      ui.toast(err.message || "تعذّر حفظ الكورس", "err");
    } finally {
      ui.setBusy(btn, false);
    }
  });

  document.addEventListener("click", async (e) => {
    const t = e.target;

    const lessonsBtn = t.closest("[data-lessons]");
    if (lessonsBtn) {
      const id = lessonsBtn.dataset.lessons;
      const course = myCourses.find((c) => c.id === id);
      lessonCourse = id;
      ui.qs("#clCourseName").textContent = course ? course.title : "";
      ui.qs("#clName").value = "";
      ui.qs("#clContent").value = "";
      ui.showError(ui.qs("#clError"), "");
      ui.qs("#clModal").hidden = false;
      await loadLessons(id);
      return;
    }

    const toggle = t.closest("[data-toggle-course]");
    if (toggle) {
      const id = toggle.dataset.toggleCourse;
      const course = myCourses.find((c) => c.id === id);
      if (!course) return;
      ui.setBusy(toggle, true, "…");
      try {
        await api.saveCourse({
          id, title: course.title, description: course.description,
          price: course.price, published: !course.isPublished
        });
        await loadCourses();
      } catch (err) {
        ui.toast(err.message || "تعذّر التحديث", "err");
        ui.setBusy(toggle, false);
      }
      return;
    }

    const cancelSub = t.closest("[data-cancel-sub]");
    if (cancelSub) {
      const isSession = cancelSub.dataset.kind === "session";
      const msg = isSession
        ? "إلغاء الحصة؟ لو لسه ما بدأتش المبلغ بيرجع للطالب رصيد، ولو بدأت مفيش رجوع."
        : "إلغاء الاشتراك؟ وصول الطالب والشات هيتقفلوا فورًا.";
      if (!confirm(msg)) return;
      const reason = prompt("سبب الإلغاء (اختياري)؟", "");
      if (reason === null) return;
      ui.setBusy(cancelSub, true, "…");
      try {
        await api.cancelSubscription(cancelSub.dataset.cancelSub, reason || null);
        await loadSubs();
        ui.toast("اتلغى الاشتراك والوصول اتقفل", "ok", 4000);
      } catch (err) {
        ui.toast(err.message || "تعذّر الإلغاء", "err");
        ui.setBusy(cancelSub, false);
      }
      return;
    }

    const del = t.closest("[data-del-course]");
    if (del) {
      if (!confirm("حذف الكورس ودروسه؟ الخطوة دي مفيش رجوع فيها.")) return;
      ui.setBusy(del, true, "…");
      try {
        await api.deleteCourse(del.dataset.delCourse);
        await loadCourses();
        ui.toast("اتحذف الكورس", "ok", 2500);
      } catch (err) {
        ui.toast(err.message || "تعذّر الحذف", "err");
        ui.setBusy(del, false);
      }
      return;
    }

    const delLesson = t.closest("[data-del-lesson]");
    if (delLesson) {
      ui.setBusy(delLesson, true, "…");
      try {
        await api.deleteCourseLesson(delLesson.dataset.delLesson);
        await loadLessons(lessonCourse);
        await loadCourses();
      } catch (err) {
        ui.toast(err.message || "تعذّر حذف الدرس", "err");
        ui.setBusy(delLesson, false);
      }
    }
  });

  async function loadLessons(courseId) {
    const box = ui.qs("#clList");
    box.innerHTML = `<div class="skeleton" style="height:60px"></div>`;
    try {
      const c = await api.courseDetails(courseId);
      const list = (c && c.lessons) || [];
      box.innerHTML = list.length ? list.map((l) => `
        <div style="border-bottom:1px solid var(--line);padding:.5rem 0">
          <div class="row row--between" style="gap:.5rem">
            <div><strong class="small">${ui.esc(l.title)}</strong>
              ${l.isPreview ? '<span class="badge badge--active" style="margin-inline-start:.4rem">معاينة</span>' : ""}
              <div class="tiny muted">${ui.esc((l.content || "").slice(0, 120))}</div></div>
            <button class="btn btn--danger btn--sm" type="button" data-del-lesson="${ui.esc(l.id)}">حذف</button>
          </div>
          ${l.videoPath ? `<video class="lesson-video" controls preload="metadata" data-video="${ui.esc(l.videoPath)}" style="width:100%;max-height:220px;border-radius:10px;margin-top:.4rem;background:#000"></video>` : ""}
        </div>`).join("") : `<p class="small muted">مفيش دروس لسه.</p>`;

      // لينكات الفيديو الموقّعة
      box.querySelectorAll("video[data-video]").forEach(async (v) => {
        try {
          const url = await api.lessonVideoUrl(v.dataset.video);
          if (url) v.src = url;
        } catch (e) { /* المعلم بس اللي بيشوفها */ }
      });
    } catch (err) {
      box.innerHTML = `<p class="small muted">${ui.esc(err.message || "تعذّر تحميل الدروس")}</p>`;
    }
  }

  document.addEventListener("submit", async (e) => {
    if (e.target.id !== "clForm") return;
    e.preventDefault();
    const btn = ui.qs("#clSubmit");
    const title = ui.qs("#clName").value.trim();
    if (!title) return ui.showError(ui.qs("#clError"), "اكتب عنوان الدرس");
    const file = ui.qs("#clVideo").files?.[0] || null;
    ui.setBusy(btn, true, file ? "بيرفع الفيديو…" : "بيتحفظ…");
    try {
      let videoPath = null;
      if (file) {
        if (file.size > 100 * 1024 * 1024) {
          ui.showError(ui.qs("#clError"), "حجم الفيديو أكبر من 100 ميجا — اضغط الفيديو الأول");
          ui.setBusy(btn, false);
          return;
        }
        videoPath = await api.uploadCourseVideo(lessonCourse, file);
      }
      await api.saveCourseLesson({
        courseId: lessonCourse, title,
        content: ui.qs("#clContent").value.trim(),
        order: Date.now() % 100000,
        videoPath,
        isPreview: ui.qs("#clPreview").checked
      });
      ui.qs("#clName").value = "";
      ui.qs("#clContent").value = "";
      ui.qs("#clVideo").value = "";
      ui.qs("#clPreview").checked = false;
      await loadLessons(lessonCourse);
      await loadCourses();
      ui.toast("اتضاف الدرس", "ok", 2500);
    } catch (err) {
      ui.showError(ui.qs("#clError"), err.message || "تعذّر إضافة الدرس");
    } finally {
      ui.setBusy(btn, false);
    }
  });

  /* ------------------------------ الاشتراكات والمدفوعات ------------------------------ */
  const kindText = (k) => (k === "session" ? "حصة" : "محتوى");

  async function loadSubs() {
    const box = ui.qs("#subsBody");
    ui.listState(box, { kind: "loading", title: "جاري تحميل الاشتراكات…", columns: 6 });
    try {
      board = await api.teacherSubscriptionBoard();
    } catch (err) {
      ui.listState(box, { kind: "error", iconName: "chart", title: "تعذّر تحميل الاشتراكات", detail: err.message || "", retry: loadSubs, columns: 6 });
      return;
    }
    ui.listReady(box);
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
              <strong class="small">${studentBtn(r.studentId, r.studentName)}</strong>
              <div class="tiny muted" dir="ltr">@${ui.esc(r.username)}</div>
              <div class="tiny muted">اشتراك ${kindText(r.kind)} · ${ui.priceLabel(r.price, r.days)} · ${ui.fmtDate(r.createdAt)}</div>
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
              <strong class="small">${studentBtn(p.studentId, p.studentName)}</strong>
              <div class="tiny muted">${Number(p.amount)} جنيه · ${kindText(p.kind)} · ${ui.fmtDateTime(p.submittedAt)}</div>
              ${p.reference ? `<div class="tiny muted" dir="ltr">من: ${ui.esc(p.reference)}</div>` : ""}
              ${p.note ? `<div class="tiny muted">«${ui.esc(p.note)}»</div>` : ""}
            </div>
            <div class="row" style="gap:.4rem;flex-wrap:wrap;justify-content:flex-end">
              ${p.proofPath ? `<button class="btn btn--ghost btn--sm" type="button" data-proof="${ui.esc(p.proofPath)}">صورة التحويل</button>` : ""}
              ${p.status === "submitted"
                ? `<span class="badge badge--pending">مستني تأكيد الإدارة</span>`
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
            <td data-label="الطالب"><strong class="small">${studentBtn(s.studentId, s.studentName)}</strong></td>
            <td data-label="النوع"><span class="small">${kindText(s.kind)}</span></td>
            <td data-label="من"><span class="small muted">${ui.fmtDate(s.startsOn)}</span></td>
            <td data-label="لحد"><span class="small muted">${s.endsOn ? ui.fmtDate(s.endsOn) : "مفتوح"}</span></td>
            <td data-label="الحالة">${s.status === "cancelled"
              ? '<span class="badge badge--rejected">ملغية</span>'
              : s.canChat ? '<span class="badge badge--active">ساري</span>'
              : '<span class="badge badge--suspended">منتهي</span>'}</td>
            <td data-label="إجراء">${s.status !== "cancelled"
              ? `<button class="btn btn--danger btn--sm" type="button" data-cancel-sub="${ui.esc(s.id)}" data-kind="${ui.esc(s.kind)}">${s.kind === "session" ? "إلغاء الحصة" : "إلغاء الاشتراك"}</button>`
              : ""}</td>
          </tr>`).join("")
        : `<tr><td colspan="6"><div class="empty">${ui.icon("users")}<strong>مفيش مشتركين</strong>لسه محدش اشترك معاك.</div></td></tr>`;
    }
  }

  /* ------------------------------ طلبات الانضمام ------------------------------ */
  async function loadJoinRequests() {
    const box = ui.qs("#joinPendingList");
    ui.listState(box, { kind: "loading", title: "جاري تحميل طلبات الانضمام…" });
    try {
      joinRequests = await api.teacherJoinRequests(null);
    } catch (err) {
      ui.listState(box, { kind: "error", iconName: "users", title: "تعذّر تحميل طلبات الانضمام", detail: err.message || "", retry: loadJoinRequests });
      return;
    }
    ui.listReady(box);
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
                <strong class="small">${studentBtn(r.studentId, r.studentName)}</strong>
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
              <div><strong class="small">${studentBtn(r.studentId, r.studentName)}</strong>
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
            <input class="input" type="file" aria-label="ملف الدرس: ${ui.esc(l.title)}" data-file-for="${l.id}" style="max-width:240px">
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

  /* ------------------------------ المعمل ------------------------------ */
  let lab = null;

  function loadLab() {
    const host = ui.qs("#labHost");
    if (!host) return;
    if (!lab) lab = mountLabs(host);
  }

  /* ------------------------------ الألعاب ------------------------------ */
  // Each class gets a separate mount point, so a late response cannot repaint a different class.
  function classMount(host, previous, mount) {
    if (previous?.id === currentId && previous.node.isConnected) return previous;
    previous?.view.destroy?.();
    const node = document.createElement("div");
    host.replaceChildren(node);
    return { id: currentId, node, view: mount(node) };
  }

  let games = null;

  async function loadGames() {
    const host = ui.qs("#gamesHost");
    if (!host) return;
    if (!currentId) { host.innerHTML = '<p class="small muted">اختار فصل الأول.</p>'; return; }
    if (games?.id === currentId && games.node.isConnected) await games.view.refresh();
    else games = classMount(host, games, (node) => mountGames(node, { api, classId: currentId, canEdit: true }));
  }

  /* ------------------------------ الاستوديو ------------------------------ */
  let studio = null;

  async function loadStudio() {
    const host = ui.qs("#studioHost");
    if (!host) return;
    if (!currentId) { host.innerHTML = '<p class="small muted">اختار فصل الأول.</p>'; return; }
    if (studio?.id === currentId && studio.node.isConnected) await studio.view.refresh();
    else studio = classMount(host, studio, (node) => mountStudio(node, { api, classId: currentId, canEdit: true }));
  }

  /* ------------------------------ السبورة ------------------------------ */
  let whiteboard = null;

  async function loadBoard() {
    const host = ui.qs("#boardHost");
    if (!host) return;
    if (!currentId) { host.innerHTML = '<p class="small muted">اختار فصل الأول.</p>'; return; }
    whiteboard = classMount(host, whiteboard, (node) => mountWhiteboard(node, { api, classId: currentId, canEdit: true, onStatus: (m) => ui.toast(m, "info", 2500) }));
    const mount = whiteboard;
    if (mount.view.isDirty()) return;
    try { await mount.view.refresh(); } catch (err) {
      if (mount.node.isConnected) ui.toast(err.message || "تعذّر تحميل السبورة", "err");
    }
  }

  /* ------------------------------ الحضور ------------------------------ */
  let attDate = new Date().toISOString().slice(0, 10);
  let attRows = [];
  let attendanceRead = 0;
  let attendanceKey = null;

  async function loadAttendance() {
    const list = ui.qs("#attendanceList");
    const rep = ui.qs("#attendanceReport");
    const classId = currentId, date = attDate;
    const read = ++attendanceRead;
    const save = ui.qs("#saveAttendance");
    const valid = () => read === attendanceRead && classId === currentId && date === attDate;
    attRows = [];
    attendanceKey = null;
    save.disabled = true;
    if (!classId) {
      ui.listState(list, { title: "اختار فصل الأول." });
      rep.replaceChildren();
      ui.listReady(rep);
      return;
    }
    ui.qs("#attendanceDate").value = date;
    ui.listState(list, { kind: "loading", title: "جاري تحميل الحضور…" });
    ui.listState(rep, { kind: "loading", title: "جاري تحميل تقرير الحضور…" });
    const [rows, reportResult] = await Promise.allSettled([api.classAttendance(classId, date), api.attendanceReport(classId)]);
    if (!valid()) return;
    if (rows.status === "fulfilled") {
      ui.listReady(list);
      attRows = (rows.value.students || []).map((r) => ({ ...r, status: r.status || "" }));
      attendanceKey = `${classId}:${date}`;
      save.disabled = save.classList.contains("is-busy") || !attRows.length;
      renderAttendance();
    } else {
      ui.listState(list, { kind: "error", title: "تعذّر تحميل الحضور", retry: loadAttendance });
    }
    if (reportResult.status === "fulfilled") {
      const report = reportResult.value;
      ui.listReady(rep);
      rep.innerHTML = report.length
        ? `<div class="table-wrap"><table class="table">
            <thead><tr><th>الطالب</th><th>حاضر</th><th>متأخر</th><th>غائب</th><th>النسبة</th></tr></thead>
            <tbody>${report.map((r) => `<tr>
              <td data-label="الطالب">${ui.esc(r.name)}</td><td data-label="حاضر">${r.present}</td><td data-label="متأخر">${r.late}</td><td data-label="غائب">${r.absent}</td>
              <td data-label="النسبة">${r.percent === null ? "—" : `${r.percent}%`}</td></tr>`).join("")}</tbody>
          </table></div>`
        : '<p class="small muted">لسه مفيش تسجيل حضور.</p>';
    } else {
      ui.listState(rep, { kind: "error", title: "تعذّر تحميل تقرير الحضور", retry: loadAttendance });
    }
  }

  function renderAttendance() {
    const list = ui.qs("#attendanceList");
    if (!attRows.length) {
      list.innerHTML = '<p class="small muted">مفيش طلاب في الفصل ده.</p>';
      return;
    }
    list.innerHTML = attRows.map((r, i) => `
      <div class="row row--between" style="gap:.5rem;padding:.55rem 0;border-bottom:1px solid var(--line);flex-wrap:wrap">
        <strong class="small">${ui.esc(r.name)}</strong>
        <div class="row" style="gap:.3rem">
          <button class="btn btn--sm ${r.status === "present" ? "btn--ok" : "btn--ghost"}" type="button" data-att="${i}" data-status="present" aria-pressed="${r.status === "present"}" aria-label="حاضر: ${ui.esc(r.name)}">حاضر</button>
          <button class="btn btn--sm ${r.status === "late" ? "btn--warn" : "btn--ghost"}" type="button" data-att="${i}" data-status="late" aria-pressed="${r.status === "late"}" aria-label="متأخر: ${ui.esc(r.name)}">متأخر</button>
          <button class="btn btn--sm ${r.status === "absent" ? "btn--danger" : "btn--ghost"}" type="button" data-att="${i}" data-status="absent" aria-pressed="${r.status === "absent"}" aria-label="غائب: ${ui.esc(r.name)}">غائب</button>
        </div>
      </div>`).join("");
  }

  /* ------------------------------ الواجبات ------------------------------ */
  let homework = [];
  let gradingAssignment = null;

  async function loadHomework() {
    const box = ui.qs("#homeworkList");
    if (!currentId) { box.innerHTML = '<p class="small muted">اختار فصل الأول.</p>'; return; }
    ui.listState(box, { kind: "loading", title: "جاري تحميل الواجبات…" });
    try {
      const classId = currentId;
      const rows = await api.classAssignments(classId);
      if (classId !== currentId) return;
      homework = rows;
    } catch (err) {
      ui.listState(box, { kind: "error", iconName: "book", title: "تعذّر تحميل الواجبات", detail: err.message || "", retry: loadHomework });
      return;
    }
    ui.listReady(box);
    box.innerHTML = homework.length
      ? homework.map((a) => `
        <div class="card" style="margin-bottom:.6rem;box-shadow:none">
          <div class="row row--between" style="gap:.5rem;flex-wrap:wrap;align-items:flex-start">
            <div>
              <strong>${ui.esc(a.title)}</strong>
              <div class="small muted">من ${a.maxScore} درجة · ${a.submitted} تسليم · ${a.graded} اتصحح${a.dueAt ? ` · آخر موعد ${ui.fmtDateTime(a.dueAt)}` : ""}</div>
            </div>
            <button class="btn btn--primary btn--sm" type="button" data-grade-open="${ui.esc(a.id)}" data-title="${ui.esc(a.title)}">تصحيح التسليمات</button>
          </div>
        </div>`).join("")
      : `<div class="empty">${ui.icon("check")}<strong>مفيش واجبات</strong>ضيف أول واجب من زرار «+ واجب».</div>`;
  }

  async function openGrading(assignmentId, title) {
    const card = ui.qs("#gradingCard");
    const box = ui.qs("#gradingList");
    card.hidden = false;
    ui.qs("#gradingTitle").textContent = `تصحيح: ${title}`;
    box.innerHTML = '<div class="skeleton" style="height:80px"></div>';
    try {
      const res = await api.assignmentSubmissions(assignmentId);
      gradingAssignment = { id: assignmentId, maxScore: res.maxScore };
      ui.qs("#gradingMeta").textContent = `الدرجة من ${res.maxScore}`;
      const subs = res.submissions || [];
      box.innerHTML = subs.length
        ? subs.map((s) => `
          <div class="card" style="margin-bottom:.6rem;box-shadow:none">
            <div class="row row--between" style="gap:.5rem;flex-wrap:wrap;align-items:flex-start">
              <div style="min-width:0">
                <strong class="small">${ui.esc(s.name)}</strong>
                ${s.hasSubmission
                  ? `<div class="small" style="margin-top:.2rem;white-space:pre-wrap">${ui.esc(s.body || "—")}</div>
                     ${s.fileName ? `<div class="tiny muted">مرفق: ${ui.esc(s.fileName)}</div>` : ""}
                     <div class="tiny muted">سلّم ${ui.fmtDateTime(s.submittedAt)}</div>`
                  : '<div class="tiny muted">لسه مسلّمش</div>'}
              </div>
              ${s.hasSubmission ? `
                <div class="row" style="gap:.35rem;align-items:flex-end;flex-wrap:wrap">
                  <div class="field" style="margin:0;width:90px"><label class="tiny">الدرجة</label>
                    <input class="input" type="number" min="0" max="${res.maxScore}" step="0.5" value="${s.score === null ? "" : s.score}" data-score="${ui.esc(s.studentId)}"></div>
                  <div class="field" style="margin:0;min-width:180px"><label class="tiny">ملاحظات</label>
                    <input class="input" value="${ui.esc(s.feedback || "")}" data-feedback="${ui.esc(s.studentId)}" placeholder="ملاحظاتك للطالب"></div>
                  <button class="btn btn--primary btn--sm" type="button" data-grade-save="${ui.esc(s.studentId)}">حفظ الدرجة</button>
                </div>` : ""}
            </div>
            ${s.gradedAt ? `<div class="tiny muted" style="margin-top:.3rem">اتصحح ${ui.fmtDateTime(s.gradedAt)}</div>` : ""}
          </div>`).join("")
        : '<p class="small muted">مفيش طلاب في الفصل.</p>';
    } catch (err) {
      box.innerHTML = `<p class="small muted">${ui.esc(err.message || "تعذّر تحميل التسليمات")}</p>`;
    }
  }

  /* --------------------------- البث المباشر --------------------------- */
  async function renderLive() {
    const box = ui.qs("#liveBody");
    const badge = ui.qs("#liveBadge");
    if (!box) return;
    if (!currentId) {
      if (badge) badge.innerHTML = "";
      box.innerHTML = '<p class="small muted" style="margin:0">اختار فصل الأول عشان تقدر تبدأ بث.</p>';
      return;
    }
    try {
      const st = await api.liveSessionStatus(currentId);
      if (!st || !st.active) {
        if (badge) badge.innerHTML = '<span class="badge">مقفول</span>';
        box.innerHTML = `
          <div class="row row--between" style="align-items:center;gap:.6rem;flex-wrap:wrap">
            <p class="small muted" style="margin:0">مفيش بث شغال في الفصل ده. لما تبدأ، الطلاب بيدخلوا بكود من 6 أرقام.</p>
            <button class="btn btn--ok btn--sm" type="button" data-live-start>ابدأ بث</button>
          </div>`;
        return;
      }
      const link = `https://meet.jit.si/${st.room}`;
      if (badge) badge.innerHTML = '<span class="badge badge--active">شغال دلوقتي</span>';
      box.innerHTML = `
        <div class="notice notice--ok small" style="margin-bottom:.6rem">
          <span data-icon="info"></span>
          <div>البث بدأ ${ui.fmtDateTime(st.startedAt)} — ادّي الطلاب الكود.</div>
        </div>
        <div class="row" style="gap:1rem;flex-wrap:wrap">
          <div style="min-width:170px">
            <div class="tiny muted">كود الدخول</div>
            <div dir="ltr" style="font-size:1.9rem;font-weight:800;letter-spacing:.4rem;line-height:1.2">${ui.esc(st.code || "")}</div>
          </div>
          <div style="flex:1;min-width:200px">
            <div class="tiny muted">لينك الغرفة</div>
            <div class="small" dir="ltr" style="word-break:break-all">${ui.esc(link)}</div>
          </div>
        </div>
        <div class="row" style="gap:.4rem;margin-top:.8rem;flex-wrap:wrap">
          <button class="btn btn--primary btn--sm" type="button" data-live-copy="${ui.esc(st.code || "")}|${ui.esc(link)}">نسخ الكود واللينك</button>
          <a class="btn btn--ghost btn--sm" href="${ui.esc(link)}" target="_blank" rel="noopener">افتح الغرفة في تاب جديد</a>
          <button class="btn btn--ghost btn--sm" type="button" data-live-attend="${ui.esc(st.sessionId)}">الحضور</button>
          <button class="btn btn--danger btn--sm" type="button" data-live-end="${ui.esc(st.sessionId)}">إنهاء البث</button>
        </div>
        <div id="liveAttend" style="margin-top:.7rem"></div>`;
    } catch (err) {
      box.innerHTML = `<p class="small muted" style="margin:0">${ui.esc(err.message || "تعذّر تحميل حالة البث")}</p>`;
    }
  }

  /* ------------------------------ الحصص ------------------------------ */
  function renderSessions() {
    renderLive();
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
      ? dmMsgs.map((m) => bubble(m, m.mine ?? m.senderId === me.meta.uid)).join("")
      : `<p class="small muted">مفيش رسائل فردية بعد.</p>`;
    box.scrollTop = box.scrollHeight;
  }

  /* ------------------------------ أحداث عامة ------------------------------ */
  ui.qsa(".tab").forEach((t) => t.addEventListener("click", () => showTab(t.dataset.tab)));

  ui.qs("#classSelect").addEventListener("change", async (e) => {
    if (whiteboard?.id === currentId && whiteboard?.view.isDirty() && !confirm("فيه تغييرات مش محفوظة في السبورة. تبدّل الفصل وتسيبها؟")) {
      e.target.value = currentId;
      return;
    }
    currentId = e.target.value;
    localStorage.setItem(CLASS_KEY, currentId);
    const openTab = ui.qs(".tab[data-tab].is-active")?.dataset.tab;
    if (["board", "games", "studio", "attendance", "homework"].includes(openTab)) showTab(openTab);
    renderClassSelect();
    await loadClassData();
    ui.toast("تم تبديل الفصل", "ok", 1500);
  });

  ui.qsa(".modal").forEach((m) => m.addEventListener("click", (e) => { if (e.target === m) m.hidden = true; }));

  ui.qsa("[data-close]").forEach((b) => b.addEventListener("click", () => { ui.qs(`#${b.dataset.close}`).hidden = true; }));

  /* ----- الفصل ----- */
  ui.qs("#newClassBtn").addEventListener("click", () => {
    ui.qs("#classForm").reset();
    ui.qs("#clsFree").checked = true;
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
      description: ui.qs("#clsDesc").value.trim(),
      isFree: !!ui.qs("#clsFree").checked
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
  ui.qs("#saveAttendance").addEventListener("click", async (e) => {
    const btn = e.currentTarget;
    if (!currentId || attendanceKey !== `${currentId}:${attDate}`) return;
    const rows = attRows.filter((r) => r.status).map((r) => ({ studentId: r.studentId, status: r.status }));
    if (!rows.length) { ui.toast("حدد حالة طالب واحد على الأقل", "err"); return; }
    ui.setBusy(btn, true, "بيتحفظ…");
    try {
      await api.markAttendance(currentId, ui.qs("#attendanceDate").value || attDate, rows);
      ui.toast("الحضور اتحفظ", "ok");
      await loadAttendance();
    } catch (err) {
      ui.toast(err.message || "تعذّر حفظ الحضور", "err");
    }
    ui.setBusy(btn, false);
    btn.disabled = attendanceKey !== `${currentId}:${attDate}` || !attRows.length;
  });

  ui.qs("#attendanceDate").addEventListener("change", (e) => {
    attDate = e.target.value || attDate;
    loadAttendance();
  });

  ui.qs("#newHomeworkBtn").addEventListener("click", () => {
    ui.qs("#homeworkForm").reset();
    ui.qs("#hwError").hidden = true;
    ui.qs("#homeworkModal").hidden = false;
  });

  ui.qs("#homeworkForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const btn = ui.qs("#hwSubmit");
    const err = ui.qs("#hwError");
    err.hidden = true;
    ui.setBusy(btn, true, "بيتحفظ…");
    try {
      const due = ui.qs("#hwDue").value;
      await api.saveAssignment({
        classId: currentId,
        title: ui.qs("#hwTitle").value.trim(),
        description: ui.qs("#hwDesc").value.trim(),
        maxScore: Number(ui.qs("#hwMax").value) || 10,
        dueAt: due ? new Date(due).toISOString() : null
      });
      ui.qs("#homeworkModal").hidden = true;
      ui.toast("الواجب اتضاف", "ok");
      await loadHomework();
    } catch (err2) {
      err.textContent = err2.message || "تعذّر حفظ الواجب";
      err.hidden = false;
    }
    ui.setBusy(btn, false);
  });

  ui.qs("#closeGrading").addEventListener("click", () => { ui.qs("#gradingCard").hidden = true; });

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

  async function loadDm(studentId) {
    const selected = () => ui.qs("#dmStudent").value === studentId;
    if (!selected()) return;
    const box = ui.qs("#dmChat");
    if (!studentId) { dmMsgs = []; renderDm(); return; }
    box.innerHTML = '<p class="small muted" role="status">جاري تحميل المحادثة…</p>';
    try {
      const thread = await api.openThread(studentId);
      const [latest, older] = await Promise.all([
        api.threadMessages(thread.threadId),
        api.listDirectMessages(studentId).catch(() => [])
      ]);
      if (!selected()) return;
      dmMsgs = [...older, ...latest.map((m) => ({ ...m, createdAt: m.at }))]
        .sort((a, b) => new Date(a.createdAt || 0) - new Date(b.createdAt || 0));
      renderDm();
    } catch (err) {
      if (selected()) box.innerHTML = `<p class="small muted" role="status">${ui.esc(err.message || "تعذّر فتح المحادثة")}</p>`;
    }
  }

  ui.qs("#dmStudent").addEventListener("change", (e) => {
    dmHint(e.target.value);
    loadDm(e.target.value);
  });

  let sendingDm = false;
  ui.qs("#dmForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const input = ui.qs("#dmInput");
    const id = ui.qs("#dmStudent").value;
    const original = input.value;
    const body = original.trim();
    if (!body || !id || sendingDm) return;
    sendingDm = true;
    const button = e.currentTarget.querySelector('[type="submit"]');
    ui.setBusy(button, true, "بيتبعت…");
    try {
      const thread = await api.openThread(id);
      await api.sendDirectMessage(thread.threadId, body);
      if (input.value === original) input.value = "";
      await loadDm(id);
    } catch (err) {
      ui.toast(err.message || "تعذّر الإرسال", "err");
    } finally {
      sendingDm = false;
      ui.setBusy(button, false);
    }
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
  document.addEventListener("click", (e) => {
    const st = e.target.closest("[data-student]");
    if (st) {
      window.open(`student-profile.html?student=${encodeURIComponent(st.dataset.student)}`, "_blank", "noopener");
    }
  });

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
      ui.qs("#clsFree").checked = c.isFree !== false;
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
      dmHint(dmBtn.dataset.dmStudent);
      await loadDm(dmBtn.dataset.dmStudent);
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
      // لو الطلب حصة: المعلم يحدد المدة ووقت البداية الأول
      let minutes = null;
      let startsAt = null;
      if (approveSub) {
        const reqRow = (board.requests || []).find((r) => r.id === id);
        if (reqRow && reqRow.kind === "session") {
          const mins = prompt("مدة الحصة بالدقايق؟", "60");
          if (mins === null) return;
          minutes = Number(mins);
          if (!(minutes > 0)) { ui.toast("مدة غير صحيحة", "err"); return; }
          const when = prompt("بداية الحصة (YYYY-MM-DD HH:MM) — سيبها فاضية لو هتبدأ دلوقتي", "");
          if (when === null) return;
          if (when.trim()) {
            const parsed = new Date(when.trim().replace(" ", "T"));
            if (isNaN(parsed.getTime())) { ui.toast("تاريخ غير صحيح", "err"); return; }
            startsAt = parsed.toISOString();
          }
        }
      }
      ui.setBusy(btn, true, "…");
      try {
        const res = await api.decideSubscriptionRequest(id, !!approveSub, "", minutes, startsAt);
        await loadSubs();
        ui.toast(res === "active" ? "الاشتراك اتفعّل والشات اتفتح" : (approveSub ? "تمت الموافقة — الطالب هيدفع" : "تم رفض الطلب"), "ok", 5000);
      } catch (err) {
        ui.toast(err.message || "تعذّر تحديث الطلب", "err");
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

    const attBtn = t.closest("[data-att]");
    if (attBtn) {
      const i = Number(attBtn.dataset.att);
      const status = attBtn.dataset.status;
      if (attRows[i]) attRows[i].status = status;
      renderAttendance();
      ui.qs(`[data-att="${i}"][data-status="${status}"]`)?.focus({ preventScroll: true });
      return;
    }

    const gradeOpen = t.closest("[data-grade-open]");
    if (gradeOpen) {
      openGrading(gradeOpen.dataset.gradeOpen, gradeOpen.dataset.title || "واجب");
      return;
    }

    const gradeSave = t.closest("[data-grade-save]");
    if (gradeSave && gradingAssignment) {
      const sid = gradeSave.dataset.gradeSave;
      const scoreEl = ui.qs(`[data-score="${sid}"]`);
      const fbEl = ui.qs(`[data-feedback="${sid}"]`);
      ui.setBusy(gradeSave, true, "…");
      try {
        await api.gradeSubmission(gradingAssignment.id, sid, scoreEl.value === "" ? null : Number(scoreEl.value), fbEl.value);
        ui.toast("الدرجة اتحفظت والطالب هيتشعر", "ok");
        await loadHomework();
      } catch (err) {
        ui.toast(err.message || "تعذّر حفظ الدرجة", "err");
      }
      ui.setBusy(gradeSave, false);
      return;
    }

    const liveStart = t.closest("[data-live-start]");
    if (liveStart) {
      ui.setBusy(liveStart, true, "بيبدأ…");
      try {
        await api.startLiveSession(currentId);
        await renderLive();
        ui.toast("البث بدأ — الكود ظاهر تحت", "ok");
      } catch (err) {
        ui.toast(err.message || "تعذّر بدء البث", "err");
        ui.setBusy(liveStart, false);
      }
      return;
    }

    const liveCopy = t.closest("[data-live-copy]");
    if (liveCopy) {
      const [code, link] = String(liveCopy.dataset.liveCopy || "").split("|");
      const text = `كود دخول الحصة: ${code}\nلينك الغرفة: ${link}`;
      try {
        await navigator.clipboard.writeText(text);
        ui.toast("اتنسخ — ابعته للطلاب", "ok");
      } catch (err) {
        ui.toast(`الكود: ${code} — اللينك: ${link}`, "info", 9000);
      }
      return;
    }

    const liveAttend = t.closest("[data-live-attend]");
    if (liveAttend) {
      const box = ui.qs("#liveAttend");
      ui.setBusy(liveAttend, true, "…");
      try {
        const rows = await api.liveSessionAttendance(liveAttend.dataset.liveAttend);
        box.innerHTML = rows.length
          ? `<div class="small muted" style="margin-bottom:.3rem">الحضور (${rows.length})</div>` +
            rows.map((r) => `<div class="row row--between small" style="border-bottom:1px solid var(--line);padding:.35rem 0">
              <span>${ui.esc(r.full_name || "طالب")}</span>
              <span class="tiny muted">${ui.fmtDateTime(r.joined_at)}</span></div>`).join("")
          : '<p class="small muted" style="margin:0">لسه محدش دخل.</p>';
      } catch (err) {
        ui.toast(err.message || "تعذّر تحميل الحضور", "err");
      }
      ui.setBusy(liveAttend, false);
      return;
    }

    const liveEnd = t.closest("[data-live-end]");
    if (liveEnd) {
      if (!confirm("إنهاء البث؟ الكود هيبطّل والطلاب هيخرجوا.")) return;
      ui.setBusy(liveEnd, true, "…");
      try {
        await api.endLiveSession(liveEnd.dataset.liveEnd);
        await renderLive();
        ui.toast("البث اتقفل", "ok");
      } catch (err) {
        ui.toast(err.message || "تعذّر إنهاء البث", "err");
        ui.setBusy(liveEnd, false);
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

  function openHashTab() {
    const name = location.hash.slice(1);
    const tab = ui.qsa(".tab[data-tab]").find((button) => button.dataset.tab === name);
    if (!tab) return false;
    tab.click();
    return true;
  }
  window.addEventListener("hashchange", openHashTab);

  /* ------------------------------ التشغيل ------------------------------ */
    try {
      await loadClasses();
      await loadClassData();
      await loadJoinRequests();
      await loadSubs();
      if (!openHashTab()) showTab("classes");
      chatTimer = setInterval(() => {
        if (!ui.qs("#tab-chat").hidden) loadChat();
      }, 15000);
    } catch (err) {
      console.error(err);
      ui.toast(err.message || "تعذّر تحميل بيانات المعلم", "err");
  }
}
