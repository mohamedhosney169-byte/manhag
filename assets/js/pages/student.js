/* لوحة الطالب */
import { api } from "../backend.js?v=20261219-1055";
import { ROLES } from "../config.js?v=20261219-1055";
import { requireSession } from "../guard.js?v=20261219-1055";
import * as ui from "../ui.js?v=20261219-1055";
import { mountBottomNav } from "../bottomnav.js?v=20261219-1055";
import { teacherCardsHTML, loadTeacherDirectory, requestJoin } from "../teachers-section.js?v=20261219-1055";
import { mountWhiteboard } from "../whiteboard.js?v=20261219-1055";
import { mountStudio } from "../slides.js?v=20261219-1055";
import { mountGames } from "../games.js?v=20261219-1055";
import { mountLabs } from "../labs.js?v=20261219-1055";

ui.initTheme();
ui.applyAppName();

const session = await requireSession({ roles: ["student", "teacher", "manager"], allowPending: false });

if (session) {
  const me = session.profile;
  const PAGE_TITLE = { student: "لوحة الطالب", teacher: "لوحة المعلم", manager: "لوحة الإدارة" }[me.role] || "لوحة الطالب";
  const PAGE_SUB = { student: "دروسك وواجباتك", teacher: "فصولك ومحتواها", manager: "متابعة الفصول" }[me.role] || "";
  ui.renderShell({ active: "student", profile: me, title: PAGE_TITLE, subtitle: PAGE_SUB });
  const head = ui.qs(".page__head h1");
  if (head) head.textContent = PAGE_TITLE;
  const headSub = ui.qs(".page__head .muted");
  if (headSub && me.role !== "student") headSub.textContent = "فصولك اللي بتدرّسها ومحتواها";
  ui.hydrateIcons();
  if (me.role === "student") mountBottomNav("student");
  if (me.role !== "student") {
    // المعلم مش بيشترك: مفيش تبويب اشتراكات ولا محتواه
    const subsTab = ui.qs('.tab[data-tab="subs"]');
    if (subsTab) subsTab.remove();
    const subsSection = ui.qs("#tab-subs");
    if (subsSection) subsSection.hidden = true;
  }

  const CLASS_KEY = "manhag_student_class";
  const isStudent = me.role === "student";
  let classes = [];
  let directory = [];
  let currentId = localStorage.getItem(CLASS_KEY) || null;
  let lessons = [], materials = [], assignments = [], exams = [], notifications = [];
  let teachers = [], subs = [];
  let activeExam = null;

  const cur = () => classes.find((c) => c.id === currentId) || null;

  let lab = null;

  function loadLab() {
    const host = ui.qs("#labHost");
    if (!host) return;
    if (!lab) lab = mountLabs(host);
  }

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
    else games = classMount(host, games, (node) => mountGames(node, { api, classId: currentId, canEdit: false }));
  }

  let decks = null;

  async function loadDecks() {
    const host = ui.qs("#decksHost");
    if (!host) return;
    if (!currentId) { host.innerHTML = '<p class="small muted">اختار فصل الأول.</p>'; return; }
    if (decks?.id === currentId && decks.node.isConnected) await decks.view.refresh();
    else decks = classMount(host, decks, (node) => mountStudio(node, { api, classId: currentId, canEdit: false }));
  }

  let whiteboard = null;

  async function loadBoard() {
    const host = ui.qs("#boardHost");
    if (!host) return;
    if (!currentId) { host.innerHTML = '<p class="small muted">اختار فصل الأول.</p>'; return; }
    whiteboard = classMount(host, whiteboard, (node) => mountWhiteboard(node, { api, classId: currentId, canEdit: false, onStatus: () => {} }));
    const mount = whiteboard;
    if (mount.view.isDirty()) return;
    try { await mount.view.refresh(); } catch (err) {
      if (mount.node.isConnected) ui.toast(err.message || "تعذّر تحميل السبورة", "err");
    }
  }

  function showTab(name) {
    ui.qsa(".tab[data-tab]").forEach((t) => t.classList.toggle("is-active", t.dataset.tab === name));
    ["classes", "teachers", "subs", "lessons", "assignments", "exams", "board", "decks", "games", "lab", "notifications"].forEach((k) => {
      const sec = ui.qs(`#tab-${k}`);
      if (sec) sec.hidden = k !== name;
    });
    const bar = ui.qs("#classBar");
    if (bar) bar.hidden = !currentId || name === "classes" || name === "teachers" || name === "subs" || name === "notifications";
    if (name === "board") loadBoard();
    if (name === "decks") loadDecks();
    if (name === "games") loadGames();
    if (name === "lab") loadLab();
    else lab?.pause?.();
  }

  async function loadClasses() {
    // المعلم/المدير: فصولهم بس — مفيش دليل اشتراك ولا رموز
    const [mine, dir] = await Promise.all([
      api.studentClasses(),
      isStudent && api.classDirectory ? api.classDirectory().catch(() => []) : Promise.resolve([])
    ]);
    classes = mine;
    directory = dir;
    if (!classes.find((c) => c.id === currentId)) currentId = classes[0]?.id || null;
    if (currentId) localStorage.setItem(CLASS_KEY, currentId);
    renderClasses();
    loadMyAttendance();
    const sel = ui.qs("#classSelect");
    sel.innerHTML = classes.map((c) => `<option value="${c.id}">${ui.esc(c.name)}</option>`).join("");
    if (currentId) sel.value = currentId;
    const c = cur();
    ui.qs("#classMeta").textContent = c ? `المعلم: ${c.teacherName || "—"}` : "";
  }

  async function loadClass() {
    if (!currentId) { lessons = []; materials = []; assignments = []; renderLessons(); renderAssignments(); return; }
    [lessons, materials, assignments] = await Promise.all([
      api.listLessons(currentId),
      api.listMaterials(currentId),
      api.listAssignments(currentId)
    ]);
    renderLessons();
    renderAssignments();
    renderLivePanel();
  }

  async function loadExams() {
    exams = await api.listMyExams();
    renderExams();
  }

  async function loadParentRequests() {
    try {
      const list = await api.pendingParentRequests();
      const card = ui.qs("#parentReqCard");
      if (!card) return;
      card.hidden = !list.length;
      ui.qs("#parentReqList").innerHTML = list.map((r) => `
        <div class="row row--between" style="border-bottom:1px solid var(--line);padding:.5rem 0">
          <span class="small">طلب ربط من ولي أمر${r.requestedAt ? ` · ${ui.fmtDate(r.requestedAt)}` : ""}</span>
          <div class="row" style="gap:.4rem">
            <button class="btn btn--ok btn--sm" type="button" data-approve-parent="${r.parentId}">موافقة</button>
            <button class="btn btn--danger btn--sm" type="button" data-reject-parent="${r.parentId}">رفض</button>
          </div>
        </div>`).join("");
    } catch (err) { console.warn(err); }
  }

  /* ----- المعلمين وطلبات الانضمام ----- */
  async function loadTeachers() {
    const box = ui.qs("#teachersList");
    ui.listState(box, { kind: "loading", title: "جاري تحميل قائمة المعلمين…" });
    try {
      teachers = await loadTeacherDirectory();
    } catch (err) {
      ui.listState(box, { kind: "error", iconName: "users", title: "تعذّر تحميل قائمة المعلمين", detail: err.message || "", retry: loadTeachers });
      return;
    }
    ui.listReady(box);
    renderTeachers();
  }

  function renderTeachers() {
    ui.qs("#teachersList").innerHTML = teacherCardsHTML(teachers);
  }

  /* ----- حضوري ----- */
  async function loadMyAttendance() {
    const box = ui.qs("#myAttendance");
    if (!box) return;
    let data = null;
    try { data = await api.studentAttendance(); } catch (e) { data = null; }
    const s = data && data.summary;
    if (!s || !s.total) {
      box.innerHTML = "";
      return;
    }
    const pct = s.percent === null ? "—" : `${s.percent}%`;
    const recent = (data.recent || []).slice(0, 5);
    box.innerHTML = `
      <div class="card">
        <div class="card__head">
          <div><h3>حضوري</h3><p class="muted small">حاضر ${s.present} · متأخر ${s.late} · غائب ${s.absent}</p></div>
          <span class="badge ${Number(s.percent) >= 75 ? "badge--active" : "badge--pending"}">نسبة الحضور ${pct}</span>
        </div>
        <div style="padding:0 1rem 1rem">
          ${recent.map((r) => `<div class="row row--between" style="border-bottom:1px solid var(--line);padding:.35rem 0">
            <span class="small">${ui.esc(r.className || "")} · ${ui.fmtDate(r.at)}</span>
            <span class="badge ${r.status === "present" ? "badge--active" : r.status === "late" ? "badge--pending" : "badge--suspended"}">
              ${r.status === "present" ? "حاضر" : r.status === "late" ? "متأخر" : "غائب"}</span>
          </div>`).join("")}
        </div>
      </div>`;
  }

  /* ----- اشتراكاتي ----- */
  let subTab = "content";
  let memberships = { member: [], requests: [] };

  async function loadSubs() {
    const box = ui.qs("#subsList");
    ui.listState(box, { kind: "loading", title: "جاري تحميل الاشتراكات…" });
    try {
      const [mySubs, mem] = await Promise.all([
        api.mySubscriptions(),
        api.myClassMemberships ? api.myClassMemberships() : Promise.resolve({ member: [], requests: [] })
      ]);
      subs = mySubs || [];
      memberships = mem || { member: [], requests: [] };
    } catch (err) {
      ui.listState(box, { kind: "error", iconName: "chart", title: "تعذّر تحميل الاشتراكات", detail: err.message || "", retry: loadSubs });
      return;
    }
    ui.listReady(box);
    renderSubs();
  }

  function subStatus(s) {
    if (s.canChat) return { key: "active", label: "ساري" };
    if (s.status === "expired") return { key: "suspended", label: "منتهي" };
    if (s.status === "cancelled") return { key: "suspended", label: "ملغي" };
    if (s.status === "active") return { key: "suspended", label: "انتهى" };
    return { key: "pending", label: s.status === "pending" ? "معلّق" : "غير معروف" };
  }

  function subType(s) {
    return s.kind === "session" ? "حصة" : "اشتراك محتوى";
  }

  function subCard(s) {
    const st = subStatus(s);
    const from = s.startsOn ? ui.fmtDate(s.startsOn) : "—";
    const to = s.endsOn ? ui.fmtDate(s.endsOn) : "بدون تاريخ انتهاء";
    return `
      <div class="card" style="margin-bottom:.7rem">
        <div class="row row--between" style="align-items:flex-start;gap:.6rem;flex-wrap:wrap">
          <div style="min-width:0">
            <strong>${ui.esc(s.teacherName || "معلم")}</strong>
            <span class="badge badge--${st.key}">${st.label}</span>
            <div class="small muted" style="margin-top:.25rem">
              ${subType(s)} · ${ui.priceLabel(s.price)} · من ${from} إلى ${to}
            </div>
            ${s.pendingPayments ? '<div class="tiny muted">فيه دفعة مستنية تأكيد المعلم</div>' : ""}
          </div>
          <div class="row" style="gap:.4rem;flex-wrap:wrap;justify-content:flex-end">
            <button class="btn btn--ghost btn--sm" type="button" data-open-teacher="${ui.esc(s.teacherId)}">شوف ملف المعلم</button>
          </div>
        </div>
      </div>`;
  }

  function classCard(c, isRequest) {
    const st = isRequest
      ? (c.status === "rejected" ? { key: "suspended", label: "الطلب اترفض" } : { key: "pending", label: "الطلب بانتظار الموافقة" })
      : { key: "active", label: "عضو في الفصل" };
    const when = isRequest
      ? `الطلب اتبعت ${ui.fmtDateTime(c.requestedAt)}`
      : `انضميت ${ui.fmtDateTime(c.joinedAt)}`;
    return `
      <div class="card" style="margin-bottom:.7rem">
        <div class="row row--between" style="align-items:flex-start;gap:.6rem;flex-wrap:wrap">
          <div style="min-width:0">
            <strong>${ui.esc(c.className)}</strong>
            <span class="badge badge--${st.key}">${st.label}</span>
            <div class="small muted" style="margin-top:.25rem">
              المعلم: ${ui.esc(c.teacherName || "—")}${c.gradeLevel ? ` · ${ui.esc(c.gradeLevel)}` : ""}
            </div>
            <div class="tiny muted">${when}</div>
          </div>
          <div class="row" style="gap:.4rem;flex-wrap:wrap;justify-content:flex-end">
            <button class="btn btn--ghost btn--sm" type="button" data-open-teacher="${ui.esc(c.teacherId)}">شوف ملف المعلم</button>
          </div>
        </div>
      </div>`;
  }

  function emptyCard(text) {
    return `<div class="card"><div class="empty">${ui.icon("chart")}<strong>${text}</strong>لما يبقى فيه حاجة هنا هتلاقيها.</div></div>`;
  }

  function renderSubs() {
    const box = ui.qs("#subsList");
    if (!box) return;
    const content = subs.filter((s) => s.kind !== "session");
    const sessions = subs.filter((s) => s.kind === "session");
    const active = subs.filter((s) => s.canChat);
    const ended = subs.filter((s) => !s.canChat);
    const members = memberships.member || [];
    const requests = memberships.requests || [];

    const setCnt = (id, n) => { const el = ui.qs(`#${id}`); if (el) el.textContent = n; };
    setCnt("cntContent", content.length);
    setCnt("cntClasses", members.length + requests.length);
    setCnt("cntSessions", sessions.length);
    setCnt("cntActive", active.length);
    setCnt("cntEnded", ended.length);
    ui.qsa("[data-subtab]").forEach((b) => b.classList.toggle("is-active", b.dataset.subtab === subTab));

    if (subTab === "content") {
      box.innerHTML = content.length
        ? content.map(subCard).join("")
        : `<div class="card"><div class="empty">${ui.icon("chart")}<strong>مفيش اشتراك محتوى</strong>افتح «المعلمين والفصول»، شوف ملف المعلم وأسعاره، وابعت طلب اشتراك.</div></div>`;
      return;
    }
    if (subTab === "classes") {
      const all = [...members.map((c) => classCard(c, false)), ...requests.map((c) => classCard(c, true))];
      box.innerHTML = all.length
        ? all.join("")
        : `<div class="card"><div class="empty">${ui.icon("users")}<strong>مش في أي فصل</strong>افتح «المعلمين والفصول» وابعت طلب انضمام لفصل.</div></div>`;
      return;
    }
    if (subTab === "sessions") {
      box.innerHTML = sessions.length
        ? sessions.map(subCard).join("")
        : `<div class="card"><div class="empty">${ui.icon("clock")}<strong>مفيش حصص</strong>اطلب حصة من ملف المعلم.</div></div>`;
      return;
    }
    if (subTab === "active") {
      box.innerHTML = active.length
        ? active.map(subCard).join("")
        : emptyCard("مفيش اشتراك ساري دلوقتي");
      return;
    }
    box.innerHTML = ended.length
      ? ended.map(subCard).join("")
      : emptyCard("مفيش اشتراكات منتهية أو ملغية");
  }

  async function loadNotifications() {
    const box = ui.qs("#notificationsList");
    ui.listState(box, { kind: "loading", title: "جاري تحميل الإشعارات…" });
    try { notifications = await api.listStudentNotifications(30); }
    catch (err) {
      ui.listState(box, { kind: "error", iconName: "bell", title: "تعذّر تحميل الإشعارات", detail: err.message || "", retry: loadNotifications });
      return;
    }
    ui.listReady(box);
    renderNotifications();
  }

  /* ----- فصولي + فصول متاحة للاشتراك ----- */
  const CODE_KEY = (id) => `manhag_class_code_${id}`;

  function classBox(c, extra) {
    const d = extra && extra.dir;
    const closed = c.isActive === false || (d && d.isActive === false);
    const count = d && d.membersCount;
    return `<div class="card">
      <div class="card__head">
        <div><h3 style="margin-bottom:.15rem">${ui.esc(c.name)}</h3>
        <p class="muted small" style="margin:0">${ui.esc(c.teacherName || "معلم")}${c.teacherSpecialization ? " · " + ui.esc(c.teacherSpecialization) : ""}</p></div>
        <span class="badge ${closed ? "badge--suspended" : "badge--active"}">${closed ? "مغلق" : "مفتوح"}</span>
      </div>
      <p class="small muted">${ui.esc(c.description || "")}</p>
      ${count == null && !isStudent ? "" : `<p class="small muted">عدد الطلاب: ${count == null ? "—" : Number(count).toLocaleString("en-US")}${isStudent ? ` · ${c.isFree === false ? "مدفوع" : "مجاني"}` : ""}</p>`}
      ${(extra && extra.html) || ""}
    </div>`;
  }

  function renderClasses() {
    const box = ui.qs("#classesGrid");
    if (!box) return;
    const byId = new Map(directory.map((d) => [d.id, d]));
    const mine = classes.map((c) => {
      const d = byId.get(c.id);
      const closed = c.isActive === false || (d && d.isActive === false);
      const access = d ? d.hasAccess !== false : c.isFree !== false;
      const note = closed ? "الفصل مغلق الآن" : (!isStudent ? "" : (!access ? "محتاج تشترك الأول" : ""));
      const html = `
        ${note ? `<p class="small" data-class-note>${note}</p>` : ""}
        <div class="row" style="gap:.4rem;flex-wrap:wrap">
          <button class="btn btn--primary btn--sm" type="button" data-open-class="${c.id}" ${closed ? "disabled" : ""}>فتح الفصل</button>
          ${isStudent && !access && !closed ? '<a class="btn btn--ghost btn--sm" href="student.html#subs">الاشتراك</a>' : ""}
        </div>`;
      return classBox(c, { dir: d, html });
    }).join("");

    const available = directory.filter((d) => !d.joined).map((d) => {
      const saved = localStorage.getItem(CODE_KEY(d.id)) || "";
      const html = `
        <div class="row" style="gap:.4rem;flex-wrap:wrap;align-items:flex-end">
          <label class="field" style="margin:0;flex:1 1 160px">
            <span class="small muted">رمز الفصل</span>
            <input type="text" inputmode="text" autocomplete="off" data-code-input="${d.id}" value="${ui.esc(saved)}" aria-label="رمز فصل ${ui.esc(d.name)}">
          </label>
          <button class="btn btn--primary btn--sm" type="button" data-join="${d.id}">دخول بالرمز</button>
        </div>
        <p class="small" data-join-msg="${d.id}" hidden role="status"></p>`;
      return classBox({
        id: d.id, name: d.name, teacherName: d.teacherName, description: "",
        isFree: d.isFree, isActive: d.isActive
      }, { dir: d, html });
    }).join("");

    box.innerHTML = `
      <div class="grid" style="grid-column:1/-1;gap:1rem">
        <section>
          <h2 class="h3" style="margin:.2rem 0 .6rem">فصولي</h2>
          ${classes.length ? `<div class="grid grid--2">${mine}</div>`
            : '<div class="card"><div class="empty">' + ui.icon("book") + '<strong>مشترك في فصول لسه</strong>ابعت طلب انضمام من «المعلمين والفصول»، أو ادخل برمز الفصل من تحت.</div></div>'}
        </section>
        ${isStudent ? `<section>
          <h2 class="h3" style="margin:1.2rem 0 .6rem">فصول متاحة للاشتراك</h2>
          ${directory.some((d) => !d.joined) ? `<div class="grid grid--2">${available}</div>`
            : '<div class="card"><div class="empty">مفيش فصول متاحة دلوقتي.</div></div>'}
        </section>` : ""}
      </div>`;
  }

  /* ----- الدروس ----- */
  /* --------------------------- البث المباشر --------------------------- */
  let jitsiApi = null;
  let liveRoom = null;

  function loadJitsi() {
    if (window.JitsiMeetExternalAPI) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const sc = document.createElement("script");
      sc.src = "https://meet.jit.si/external_api.js";
      sc.onload = () => resolve();
      sc.onerror = () => reject(new Error("تعذّر تحميل مشغل البث — راجع النت وجرب تاني"));
      document.head.appendChild(sc);
    });
  }

  function closeRoom() {
    if (jitsiApi) { try { jitsiApi.dispose(); } catch (e) {} jitsiApi = null; }
    liveRoom = null;
    const stage = ui.qs("#liveStage");
    if (stage) { stage.innerHTML = ""; stage.style.display = "none"; }
    renderLivePanel();
  }

  async function openRoom(room, audioOnly) {
    const stage = ui.qs("#liveStage");
    await loadJitsi();
    stage.style.display = "block";
    stage.innerHTML = `
      <div class="card card--flush" style="overflow:hidden">
        <div class="row row--between" style="padding:.7rem .9rem;align-items:center;gap:.5rem;flex-wrap:wrap">
          <div><strong>بث الحصة</strong> <span class="badge badge--active">مباشر</span></div>
          <div class="row" style="gap:.4rem">
            <button class="btn btn--ghost btn--sm" type="button" id="liveAudioOnly">صوت بس</button>
            <button class="btn btn--danger btn--sm" type="button" id="liveLeave">خروج من البث</button>
          </div>
        </div>
        <div id="jitsiBox" style="min-height:480px"></div>
      </div>`;
    jitsiApi = new window.JitsiMeetExternalAPI("meet.jit.si", {
      roomName: room,
      parentNode: ui.qs("#jitsiBox"),
      width: "100%",
      height: 480,
      configOverwrite: {
        startAudioOnly: !!audioOnly,
        startWithAudioMuted: !!audioOnly,
        startWithVideoMuted: !!audioOnly,
        prejoinPageEnabled: false,
        disableDeepLinking: true,
        enableWelcomePage: false
      },
      interfaceConfigOverwrite: {
        SHOW_JITSI_WATERMARK: false,
        DEFAULT_BACKGROUND: "#0b1220",
        TOOLBAR_BUTTONS: ["microphone", "camera", "desktop", "chat", "raisehand", "tileview", "fullscreen", "settings", "hangup"]
      },
      userInfo: { displayName: (me && (me.fullName || me.username)) || "طالب" }
    });
    jitsiApi.addEventListener("readyToClose", () => closeRoom());
    jitsiApi.addEventListener("videoConferenceLeft", () => closeRoom());
    liveRoom = room;
    ui.qs("#liveLeave").addEventListener("click", () => closeRoom());
    ui.qs("#liveAudioOnly").addEventListener("click", () => {
      if (jitsiApi) jitsiApi.executeCommand("toggleVideo");
      ui.toast("اتبدّل وضع الكاميرا (صوت بس / فيديو)", "info");
    });
  }

  async function renderLivePanel() {
    const box = ui.qs("#livePanel");
    if (!box) return;
    if (!currentId) { box.innerHTML = ""; return; }
    if (liveRoom) { box.innerHTML = ""; return; }
    let st = null;
    try { st = await api.liveSessionStatus(currentId); } catch (e) { st = null; }
    if (!st || !st.active) { box.innerHTML = ""; return; }
    box.innerHTML = `
      <div class="card" style="margin-bottom:1rem;border-color:var(--ok)">
        <div class="card__head">
          <div><h3>فيه بث مباشر دلوقتي</h3><p class="muted small">اكتب كود الدخول اللي المعلم باعته (6 أرقام)</p></div>
          <span class="badge badge--active">شغال</span>
        </div>
        <div class="row" style="gap:.5rem;align-items:flex-end;flex-wrap:wrap;padding:0 1rem ${st.hasSubscription ? "1rem" : ".5rem"}">
          <div class="field" style="margin:0;min-width:170px">
            <label for="liveCodeInput">كود الدخول</label>
            <input class="input" id="liveCodeInput" inputmode="numeric" maxlength="6" dir="ltr" placeholder="000000" style="letter-spacing:.3rem;font-size:1.2rem">
          </div>
          <button class="btn btn--primary" type="button" id="liveJoinBtn">ادخل البث</button>
        </div>
        ${st.hasSubscription ? "" : '<div class="notice notice--warn small" style="margin:0 1rem 1rem"><span data-icon="info"></span><div>اشتراكك مع المعلم مش ساري — جدّده عشان تدخل البث.</div></div>'}
      </div>`;
    const btn = ui.qs("#liveJoinBtn");
    const input = ui.qs("#liveCodeInput");
    const go = async () => {
      const code = (input.value || "").trim();
      if (!/^[0-9]{6}$/.test(code)) { ui.toast("الكود 6 أرقام", "err"); return; }
      ui.setBusy(btn, true, "بيدخل…");
      try {
        const res = await api.joinLiveSession(currentId, code);
        await openRoom(res.room, false);
      } catch (err) {
        ui.toast(err.message || "تعذّر الدخول للبث", "err");
        ui.setBusy(btn, false);
      }
    };
    btn.addEventListener("click", go);
    input.addEventListener("keydown", (e) => { if (e.key === "Enter") go(); });
  }

  function renderLessons() {
    const box = ui.qs("#lessonsList");
    if (!lessons.length) {
      box.innerHTML = `<div class="card"><div class="empty">${ui.icon("book")}<strong>مفيش دروس منشورة</strong>لسه المعلم مضافش دروس للفصل ده.</div></div>`;
      return;
    }
    box.innerHTML = lessons.map((l) => {
      const files = materials.filter((m) => m.lessonId === l.id);
      return `
        <div class="card" style="margin-bottom:.7rem">
          <div class="row row--between"><strong>${ui.esc(l.title)}</strong>
            <span class="tiny muted">${ui.fmtDate(l.createdAt || null)}</span></div>
          ${l.content ? `<p class="small" style="margin:.5rem 0 0;white-space:pre-wrap">${ui.esc(l.content)}</p>` : ""}
          ${files.length ? `<div class="row" style="gap:.4rem;margin-top:.6rem">
            ${files.map((m) => `<button class="btn btn--ghost btn--sm" type="button" data-download="${m.id}">${ui.icon("book")} ${ui.esc(m.title)}</button>`).join("")}
          </div>` : ""}
        </div>`;
    }).join("");
  }

  /* ----- الواجبات ----- */
  function renderAssignments() {
    const box = ui.qs("#assignmentsList");
    if (!assignments.length) {
      box.innerHTML = `<div class="card"><div class="empty">${ui.icon("check")}<strong>مفيش واجبات</strong>لسه مفيش واجب في الفصل ده.</div></div>`;
      return;
    }
    box.innerHTML = assignments.map((a) => {
      const sub = a.mySubmission;
      return `
        <div class="card" style="margin-bottom:.7rem">
          <div class="row row--between" style="align-items:flex-start">
            <div>
              <strong>${ui.esc(a.title)}</strong>
              <div class="small muted" style="margin-top:.2rem">
                ${a.dueAt ? `آخر موعد ${ui.fmtDateTime(a.dueAt)}` : "بدون موعد"} · من ${a.maxScore} درجة
              </div>
            </div>
            ${sub
              ? (sub.score === null || sub.score === undefined
                  ? '<span class="badge badge--pending">تم التسليم — بانتظار التصحيح</span>'
                  : `<span class="badge badge--active">الدرجة ${sub.score} / ${a.maxScore}</span>`)
              : '<span class="badge">لم يُسلَّم</span>'}
          </div>
          ${a.description ? `<p class="small muted" style="margin:.5rem 0 0">${ui.esc(a.description)}</p>` : ""}
          ${sub?.feedback ? `<div class="notice notice--info small" style="margin-top:.6rem"><span data-icon="info"></span><div>${ui.esc(sub.feedback)}</div></div>` : ""}
          <div class="row" style="gap:.5rem;margin-top:.7rem;align-items:flex-start">
            <textarea class="textarea" data-answer-for="${a.id}" style="min-height:70px" placeholder="اكتب إجابتك هنا…">${sub ? ui.esc(sub.body || "") : ""}</textarea>
            <div style="min-width:190px">
              <input class="input" type="file" data-file-for="${a.id}">
              <button class="btn btn--primary btn--sm btn--block" type="button" data-submit-assignment="${a.id}" style="margin-top:.4rem">
                ${sub ? "تحديث التسليم" : "تسليم"}
              </button>
            </div>
          </div>
        </div>`;
    }).join("");
  }

  /* ----- الاختبارات ----- */
  function examState(e) {
    if (e.attempt) return { key: "active", label: "تم التسليم" };
    const now = Date.now();
    if (e.opensAt && new Date(e.opensAt).getTime() > now) return { key: "pending", label: "لم يفتح بعد" };
    if (e.closesAt && new Date(e.closesAt).getTime() < now) return { key: "rejected", label: "انتهى" };
    return { key: "teacher", label: "متاح الآن" };
  }

  function renderExams() {
    const box = ui.qs("#examsList");
    if (!exams.length) {
      box.innerHTML = `<div class="card"><div class="empty">${ui.icon("check")}<strong>مفيش اختبارات</strong>مفيش اختبار منشور لك دلوقتي.</div></div>`;
      return;
    }
    box.innerHTML = exams.map((e) => {
      const st = examState(e);
      return `
        <div class="card" style="margin-bottom:.7rem">
          <div class="row row--between" style="align-items:flex-start">
            <div>
              <strong>${ui.esc(e.title)}</strong>
              <div class="small muted" style="margin-top:.2rem">
                ${e.questions.length} سؤال · ${e.totalPoints} درجة
                ${e.opensAt ? ` · يفتح ${ui.fmtDateTime(e.opensAt)}` : ""}
                ${e.closesAt ? ` · يقفل ${ui.fmtDateTime(e.closesAt)}` : ""}
              </div>
            </div>
            <span class="badge badge--${st.key}">${st.label}</span>
          </div>
          ${e.attempt
            ? `<div class="notice notice--ok small" style="margin-top:.6rem"><span data-icon="check"></span>
                 <div>درجتك: <strong>${e.attempt.score}</strong> من ${e.attempt.totalPoints} — سلّمت ${ui.fmtDateTime(e.attempt.submittedAt)}</div></div>`
            : (st.key === "teacher"
                ? `<button class="btn btn--primary btn--sm" type="button" data-start-exam="${e.id}" style="margin-top:.6rem">ابدأ الاختبار</button>`
                : "")}
        </div>`;
    }).join("");
  }

  /* ----- الإشعارات ----- */
  function renderNotifications() {
    const box = ui.qs("#notificationsList");
    if (!notifications.length) {
      box.innerHTML = `<div class="empty">${ui.icon("bell")}<strong>مفيش إشعارات</strong>أي تنبيه من معلمك هيظهر هنا.</div>`;
      return;
    }
    box.innerHTML = notifications.map((n) => `
      <div style="border-bottom:1px solid var(--line);padding:.6rem 0">
        <div class="row row--between">
          <strong class="small">${ui.esc(n.title)} ${n.readAt || !n.markable ? "" : '<span class="badge badge--pending">جديد</span>'}</strong>
          <span class="tiny muted">${ui.fmtDateTime(n.createdAt)}</span>
        </div>
        ${n.body ? `<div class="small muted">${ui.esc(n.body)}</div>` : ""}
        ${n.readAt || !n.markable ? "" : `<button class="btn btn--ghost btn--sm" type="button" data-read="${n.id}" style="margin-top:.3rem">تعليم كمقروء</button>`}
      </div>`).join("");
  }

  /* ----- الأحداث ----- */
  ui.qsa(".tab[data-tab]").forEach((t) => t.addEventListener("click", () => {
    showTab(t.dataset.tab);
    if (t.dataset.tab === "exams") loadExams();
    if (t.dataset.tab === "teachers") loadTeachers();
    if (t.dataset.tab === "subs") loadSubs();
    if (t.dataset.tab === "notifications") loadNotifications();
  }));

  ui.qsa("[data-subtab]").forEach((b) => b.addEventListener("click", () => {
    subTab = b.dataset.subtab;
    renderSubs();
  }));

  ui.qs("#classSelect").addEventListener("change", async (e) => {
    currentId = e.target.value;
    localStorage.setItem(CLASS_KEY, currentId);
    const openTab = ui.qs(".tab[data-tab].is-active")?.dataset.tab;
    if (["board", "games", "decks"].includes(openTab)) showTab(openTab);
    const c = cur();
    ui.qs("#classMeta").textContent = c ? `المعلم: ${c.teacherName || "—"}` : "";
    await loadClass();
  });

  ui.qsa("[data-close]").forEach((b) => b.addEventListener("click", () => { ui.qs(`#${b.dataset.close}`).hidden = true; }));
  ui.qsa(".modal").forEach((m) => m.addEventListener("click", (e) => { if (e.target === m) m.hidden = true; }));

  document.addEventListener("click", async (e) => {
    const joinBtn = e.target.closest("[data-join]");
    if (joinBtn) {
      const id = joinBtn.dataset.join;
      const input = ui.qs(`[data-code-input="${id}"]`);
      const msg = ui.qs(`[data-join-msg="${id}"]`);
      const code = (input && input.value || "").trim();
      if (msg) { msg.hidden = true; msg.textContent = ""; }
      joinBtn.disabled = true;
      try {
        const res = await api.joinClassByCode(code);
        if (res && res.ok) {
          localStorage.setItem(CODE_KEY(id), code);
          await loadClasses();
          if (!res.needs_subscription) {
            currentId = id;
            localStorage.setItem(CLASS_KEY, id);
            location.hash = "lessons";
          }
          ui.toast("تم الانضمام للفصل");
        } else {
          if (msg) { msg.hidden = false; msg.textContent = (res && res.message) || "الرمز غلط"; }
          if (res && res.message === "الرمز غلط") { if (input) input.focus(); }
          if (res && res.needs_subscription) ui.toast("محتاج تشترك الأول");
        }
      } catch (err) {
        if (msg) { msg.hidden = false; msg.textContent = (err && err.message) || "مش عارفين ننضم دلوقتي"; }
      } finally { joinBtn.disabled = false; }
      return;
    }

    const open = e.target.closest("[data-open-class]");
    if (open) {
      currentId = open.dataset.openClass;
      localStorage.setItem(CLASS_KEY, currentId);
      ui.qs("#classSelect").value = currentId;
      const c = cur();
      ui.qs("#classMeta").textContent = c ? `المعلم: ${c.teacherName || "—"}` : "";
      await loadClass();
      showTab("lessons");
      return;
    }

    const openTeacher = e.target.closest("[data-open-teacher]");
    if (openTeacher) {
      location.href = `teacher-profile.html?id=${encodeURIComponent(openTeacher.dataset.openTeacher)}`;
      return;
    }

    const join = e.target.closest("[data-join-class]");
    if (join) {
      ui.setBusy(join, true, "بيتبعت…");
      try {
        await requestJoin(join.dataset.joinClass);
        await loadTeachers();
        await loadClasses();
        ui.toast("الطلب اتبعت — استنى موافقة المعلم", "ok", 5000);
      } catch (err) {
        ui.toast(err.message || "تعذّر إرسال الطلب", "err");
        ui.setBusy(join, false);
      }
      return;
    }

    const dl = e.target.closest("[data-download]");
    if (dl) {
      const m = materials.find((x) => x.id === dl.dataset.download);
      if (!m) return;
      try { window.open(await api.materialUrl(m.filePath), "_blank", "noopener"); }
      catch (err) { ui.toast(err.message || "تعذّر فتح الملف", "err"); }
      return;
    }

    const subBtn = e.target.closest("[data-submit-assignment]");
    if (subBtn) {
      const id = subBtn.dataset.submitAssignment;
      const body = ui.qs(`[data-answer-for="${id}"]`)?.value.trim() || "";
      const file = ui.qs(`[data-file-for="${id}"]`)?.files?.[0] || null;
      if (!body && !file) return ui.toast("اكتب إجابة أو اختار ملف", "err");
      ui.setBusy(subBtn, true, "بيتم التسليم…");
      try {
        await api.submitAssignment({ assignmentId: id, classId: currentId, body, file });
        await loadClass();
        ui.toast("تم التسليم", "ok");
      } catch (err) {
        ui.toast(err.message || "تعذّر التسليم", "err");
        ui.setBusy(subBtn, false);
      }
      return;
    }

    const startExam = e.target.closest("[data-start-exam]");
    if (startExam) {
      const exam = exams.find((x) => x.id === startExam.dataset.startExam);
      if (!exam) return;
      activeExam = exam;
      ui.qs("#examTitle").textContent = exam.title;
      ui.qs("#examMeta").textContent = `${exam.questions.length} سؤال · ${exam.totalPoints} درجة${exam.durationMinutes ? ` · ${exam.durationMinutes} دقيقة` : ""}`;
      ui.qs("#examQuestions").innerHTML = exam.questions.map((q, i) => `
        <div class="card" style="box-shadow:none" data-question="${q.id}">
          <strong class="small">${i + 1}. ${ui.esc(q.question)}</strong> <span class="tiny muted">(${q.points} درجة)</span>
          <div class="stack" style="margin-top:.4rem">
            ${q.options.map((opt, oi) => `
              <label class="check"><input type="radio" name="q_${q.id}" value="${oi}"> <span>${ui.esc(opt)}</span></label>`).join("")}
          </div>
        </div>`).join("");
      ui.showError(ui.qs("#examError"), "");
      ui.qs("#examModal").hidden = false;
      return;
    }

    const read = e.target.closest("[data-read]");
    if (read) {
      try {
        await api.markNotificationRead(read.dataset.read);
        await loadNotifications();
        ui.toast("تم تعليمه كمقروء", "ok", 1500);
      } catch (err) { ui.toast(err.message || "تعذّر التحديث", "err"); }
    }
  });

  ui.qs("#examSubmit").addEventListener("click", async () => {
    if (!activeExam) return;
    const answers = {};
    ui.qsa("[data-question]", ui.qs("#examQuestions")).forEach((block) => {
      const qid = block.dataset.question;
      const chosen = block.querySelector("input[type=radio]:checked");
      if (chosen) answers[qid] = Number(chosen.value);
    });
    if (!Object.keys(answers).length) return ui.showError(ui.qs("#examError"), "جاوب على سؤال واحد على الأقل");
    const btn = ui.qs("#examSubmit");
    ui.setBusy(btn, true, "بيتم التصحيح…");
    try {
      const res = await api.submitExam(activeExam.id, answers);
      ui.qs("#examModal").hidden = true;
      await loadExams();
      ui.toast(`درجتك ${res.score} من ${activeExam.totalPoints}`, "ok", 6000);
    } catch (err) {
      const msg = String(err.message || "");
      ui.showError(ui.qs("#examError"), msg.includes("already") ? "سلّمت الاختبار ده قبل كده" : (msg || "تعذّر التسليم"));
    } finally { ui.setBusy(btn, false); }
  });

  document.addEventListener("click", async (e) => {
    const ap = e.target.closest("[data-approve-parent]");
    const rj = e.target.closest("[data-reject-parent]");
    if (!ap && !rj) return;
    const id = (ap || rj).dataset[ap ? "approveParent" : "rejectParent"];
    try {
      await api.approveParentLink(id, !!ap);
      await loadParentRequests();
      ui.toast(ap ? "تمت الموافقة على الربط" : "تم رفض الطلب", "ok");
    } catch (err) { ui.toast(err.message || "تعذّر التحديث", "err"); }
  });

  function openHashTab() {
    const name = location.hash.slice(1);
    const tab = ui.qsa(".tab[data-tab]").find((button) => button.dataset.tab === name);
    if (!tab) return false;
    tab.click();
    return true;
  }
  window.addEventListener("hashchange", openHashTab);

  try {
    await loadClasses();
    await loadClass();
    await loadParentRequests();
    if (!openHashTab()) showTab("classes");
    await api.recordSession(`${navigator.platform || "جهاز"} · ${navigator.language || ""}`).catch(() => {});
  } catch (err) {
    console.error(err);
    ui.toast(err.message || "تعذّر تحميل البيانات", "err");
  }
}
