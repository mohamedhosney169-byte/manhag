/* الصفحة الرئيسية — بتختلف حسب دور المستخدم */
import { api, BACKEND_MODE } from "../backend.js";
import { ROLES } from "../config.js";
import { requireSession } from "../guard.js";
import * as ui from "../ui.js";
import { teacherCardsHTML, loadTeacherDirectory, requestJoin } from "../teachers-section.js";

ui.initTheme();
ui.applyAppName();

const session = await requireSession({ allowPending: true });
if (session) {
  const { profile } = session;
  const roleLabel = ROLES[profile.role]?.label || "بانتظار الموافقة";
  const name = profile.profile?.fullName || profile.meta?.username || "";

  ui.renderShell({ active: "home", profile, title: "الرئيسية", subtitle: roleLabel });

  const parts = [];

  /* تنبيه الوضع التجريبي */
  if (BACKEND_MODE === "demo") {
    parts.push(`
      <div class="notice notice--warn" style="margin-bottom:1rem">
        <span data-icon="info"></span>
        <div>
          <strong>وضع تجريبي:</strong> البيانات وهمية ومحفوظة في المتصفح فقط.
          كل حاجة بتشتغل زي الحقيقي، بس مفيش قاعدة بيانات مربوطة لسه.
        </div>
      </div>`);
  }

  /* حساب بانتظار الموافقة */
  if (profile.status === "pending") {
    parts.push(`
      <div class="card" style="margin-bottom:1rem;border-color:var(--accent)">
        <div class="row" style="align-items:flex-start;gap:.9rem">
          <div class="stat__icon" style="background:var(--accent-soft);color:var(--accent-600)">${ui.icon("clock")}</div>
          <div class="grow">
            <h3 style="margin-bottom:.2rem">حسابك بانتظار موافقة المدير</h3>
            <p class="muted small" style="margin:0">
              الدور اللي طلبته: ${ui.roleBadge(profile.requestedRole)} — أول ما يتم قبوله هتظهر لك كل صفحات دورك.
              في الوقت الحالي تقدر تكمّل ملفك الشخصي وإعداداتك.
            </p>
          </div>
        </div>
      </div>`);
  }

  /* حساب بانتظار الموافقة لسه بيجهز — المدير: إحصائيات */
  if (profile.role === "manager") {
    let users = [];
    let requests = [];
    try {
      [users, requests] = await Promise.all([api.listUsers(), api.listRoleRequests()]);
    } catch (e) {
      console.error(e);
    }
    const count = (role) => users.filter((u) => u.role === role).length;
    const pending = users.filter((u) => u.status === "pending").length;

    parts.push(`
      <div class="page__head">
        <h1>أهلًا، ${ui.esc(name)}</h1>
        <p class="muted">نظرة سريعة على المنصة النهاردة</p>
      </div>

      <div class="grid grid--stats" style="margin-bottom:1.2rem">
        <div class="stat">
          <div class="stat__icon">${ui.icon("users")}</div>
          <div><div class="stat__num">${users.length}</div><div class="stat__label">إجمالي المستخدمين</div></div>
        </div>
        <div class="stat">
          <div class="stat__icon" style="background:var(--accent-soft);color:var(--accent-600)">${ui.icon("clock")}</div>
          <div><div class="stat__num">${pending}</div><div class="stat__label">بانتظار الموافقة</div></div>
        </div>
        <div class="stat">
          <div class="stat__icon" style="background:var(--brand-soft);color:var(--brand-500)">${ui.icon("book")}</div>
          <div><div class="stat__num">${count("teacher")}</div><div class="stat__label">معلمين</div></div>
        </div>
        <div class="stat">
          <div class="stat__icon" style="background:var(--ok-soft);color:var(--ok)">${ui.icon("cap")}</div>
          <div><div class="stat__num">${count("student")}</div><div class="stat__label">طلاب</div></div>
        </div>
      </div>

      ${requests.length ? `
        <div class="card" style="margin-bottom:1.2rem">
          <div class="card__head">
            <div>
              <h3>${requests.length} طلب انضمام محتاج مراجعة</h3>
              <p class="muted small">وافق على الدور أو ارفض الطلب من لوحة المدير.</p>
            </div>
            <a class="btn btn--primary btn--sm" href="manager.html#requests">مراجعة الطلبات</a>
          </div>
          <div class="row">
            ${requests.slice(0, 4).map((r) => `
              <span class="badge">${ui.esc(r.fullName)} · ${ui.esc(ROLES[r.requestedRole]?.label || r.requestedRole)}</span>
            `).join("")}
          </div>
        </div>` : ""}
    `);
  } else {
    /* معلم / طالب / ولي أمر */
    const info = ROLES[profile.role];
    parts.push(`
      <div class="page__head">
        <h1>أهلًا، ${ui.esc(name)}</h1>
        <p class="muted">${ui.esc(info?.desc || "مرحبًا بك في المنصة")}</p>
      </div>

      <div class="card" style="margin-bottom:1.2rem">
        <div class="card__head">
          <div>
            <h3>دورك في المنصة</h3>
            <p class="muted small">${ui.esc(info?.desc || "")}</p>
          </div>
          ${ui.roleBadge(profile.role)}
        </div>
        <p class="small muted" style="margin:0">
          المنصة بتغطي الحسابات والأدوار، الفصول والدروس والواجبات والاختبارات،
          اشتراكات المعلمين والدفع، والإشعارات والدعم الفني.
        </p>
      </div>`);
  }

  /* حالة الاشتراكات */
  try {
    const settings = await api.getSettings();
    if (settings.freeMode) {
      parts.push(`
        <div class="notice notice--ok" style="margin-bottom:1rem">
          <span data-icon="check"></span>
          <div>
            <strong>المنصة مجانية حاليًا</strong> — كل المزايا مفتوحة للجميع.
            ${settings.freeModeNote ? `<div class="small">${ui.esc(settings.freeModeNote)}</div>` : ""}
          </div>
        </div>`);
    }
  } catch (e) { /* الإعدادات اختيارية في العرض */ }

  /* روابط سريعة */
  const links = [
    profile.role === "manager"
      ? { href: "manager.html", icon: "shield", title: "لوحة المدير", desc: "المستخدمون والطلبات والأدوار" }
      : null,
    (profile.role === "teacher" || profile.role === "manager")
      ? { href: "teacher.html", icon: "book", title: "لوحة المعلم", desc: "الفصول والطلاب والمنهج والحصص" }
      : null,
    (profile.role === "student" || profile.role === "teacher" || profile.role === "manager")
      ? { href: "student.html", icon: "cap", title: "لوحة الطالب", desc: "الدروس والواجبات والاختبارات" }
      : null,
    (profile.role === "parent" || profile.role === "manager")
      ? { href: "parent.html", icon: "users", title: "لوحة ولي الأمر", desc: "متابعة الأبناء والدرجات" }
      : null,
    { href: "profile.html", icon: "user", title: "ملفي الشخصي", desc: "بياناتك ودورك" },
    { href: "settings.html", icon: "settings", title: "الإعدادات", desc: "التنبيهات والمظهر" },
    { href: "support.html", icon: "help", title: "الدعم الفني", desc: "مشكلة؟ ابعتلنا" },
    { href: "about.html", icon: "info", title: "من نحن", desc: "المنصة وأدوارها" }
  ].filter(Boolean);

  /* قسم المعلمين والفصول (طالب / معلم / مدير) */
  if (["student", "teacher", "manager"].includes(profile.role)) {
    let teachers = [];
    try {
      teachers = await loadTeacherDirectory();
    } catch (err) {
      console.error(err);
    }
    parts.push(`
      <div class="card" style="margin-bottom:.8rem">
        <div class="card__head">
          <div>
            <h3>المعلمين والفصول</h3>
            <p class="muted small">اختار الفصل اللي عايز تنضم له وابعت طلب — الفصل بيفتح بعد موافقة المعلم.</p>
          </div>
          <a class="btn btn--ghost btn--sm" href="student.html">اشتراكاتي في لوحة الطالب</a>
        </div>
      </div>
      <div id="homeTeachers" style="margin-bottom:1.2rem">${teacherCardsHTML(teachers)}</div>`);
  }

  parts.push(`
    <div class="grid grid--links">
      ${links.map((l) => `
        <a class="linkcard" href="${l.href}">
          <div class="linkcard__icon">${ui.icon(l.icon)}</div>
          <div><strong>${ui.esc(l.title)}</strong><span>${ui.esc(l.desc)}</span></div>
        </a>`).join("")}
    </div>`);

  ui.qs("#homeContent").innerHTML = parts.join("");
  ui.hydrateIcons(ui.qs("#homeContent"));

  /* أحداث قسم المعلمين والفصول */
  const homeTeachers = ui.qs("#homeTeachers");
  if (homeTeachers) {
    document.addEventListener("click", async (e) => {
      const open = e.target.closest("[data-open-teacher]");
      if (open) {
        location.href = `teacher-profile.html?id=${encodeURIComponent(open.dataset.openTeacher)}`;
        return;
      }
      const join = e.target.closest("[data-join-class]");
      if (!join) return;
      ui.setBusy(join, true, "…");
      try {
        await requestJoin(join.dataset.joinClass);
        const list = await loadTeacherDirectory();
        homeTeachers.innerHTML = teacherCardsHTML(list);
        ui.hydrateIcons(homeTeachers);
        ui.toast("طلب الانضمام اتبعت للمعلم", "ok", 4000);
      } catch (err) {
        ui.toast(err.message || "تعذّر إرسال الطلب", "err");
        ui.setBusy(join, false);
      }
    });
  }
}
