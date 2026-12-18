/* لوحة الطالب */
import { api } from "../backend.js";
import { ROLES } from "../config.js";
import { requireSession } from "../guard.js";
import * as ui from "../ui.js";
import { teacherCardsHTML, loadTeacherDirectory, requestJoin } from "../teachers-section.js";

ui.initTheme();
ui.applyAppName();

const session = await requireSession({ roles: ["student", "teacher", "manager"], allowPending: false });

if (session) {
  const me = session.profile;
  ui.renderShell({ active: "student", profile: me, title: "لوحة الطالب", subtitle: "دروسك وواجباتك" });
  ui.hydrateIcons();

  const CLASS_KEY = "manhag_student_class";
  let classes = [];
  let currentId = localStorage.getItem(CLASS_KEY) || null;
  let lessons = [], materials = [], assignments = [], exams = [], notifications = [];
  let teachers = [], subs = [];
  let activeExam = null;

  const cur = () => classes.find((c) => c.id === currentId) || null;

  function showTab(name) {
    ui.qsa(".tab").forEach((t) => t.classList.toggle("is-active", t.dataset.tab === name));
    ["classes", "teachers", "subs", "lessons", "assignments", "exams", "notifications"].forEach((k) => {
      ui.qs(`#tab-${k}`).hidden = k !== name;
    });
    ui.qs("#classBar").hidden = !currentId || name === "classes" || name === "teachers" || name === "subs" || name === "notifications";
  }

  async function loadClasses() {
    classes = await api.studentClasses();
    if (!classes.find((c) => c.id === currentId)) currentId = classes[0]?.id || null;
    if (currentId) localStorage.setItem(CLASS_KEY, currentId);
    renderClasses();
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
    box.innerHTML = '<div class="card"><div class="empty"><strong>بيتم التحميل…</strong></div></div>';
    try {
      teachers = await loadTeacherDirectory();
    } catch (err) {
      box.innerHTML = `<div class="card"><div class="empty">${ui.icon("users")}<strong>تعذّر تحميل قايمة المعلمين</strong>${ui.esc(err.message || "")}</div></div>`;
      return;
    }
    renderTeachers();
  }

  function renderTeachers() {
    ui.qs("#teachersList").innerHTML = teacherCardsHTML(teachers);
  }

  /* ----- اشتراكاتي ----- */
  async function loadSubs() {
    const box = ui.qs("#subsList");
    box.innerHTML = '<div class="card"><div class="empty"><strong>بيتم التحميل…</strong></div></div>';
    try {
      subs = await api.mySubscriptions();
    } catch (err) {
      box.innerHTML = `<div class="card"><div class="empty">${ui.icon("chart")}<strong>تعذّر تحميل الاشتراكات</strong>${ui.esc(err.message || "")}</div></div>`;
      return;
    }
    renderSubs();
  }

  function renderSubs() {
    const box = ui.qs("#subsList");
    if (!subs.length) {
      box.innerHTML = `<div class="card"><div class="empty">${ui.icon("chart")}<strong>مفيش اشتراكات لسه</strong>افتح تبويب «المعلمين والفصول» واختار معلم وابعت طلب اشتراك.</div></div>`;
      return;
    }
    const badge = (s) => {
      if (s.canChat) return '<span class="badge badge--active">ساري</span>';
      if (s.status === "expired") return '<span class="badge badge--suspended">منتهي</span>';
      return '<span class="badge">' + ui.esc(s.status || "") + '</span>';
    };
    box.innerHTML = subs.map((s) => `
      <div class="card" style="margin-bottom:.7rem">
        <div class="row row--between" style="align-items:flex-start">
          <div>
            <strong>${ui.esc(s.teacherName)}</strong>
            <div class="small muted" style="margin-top:.2rem">
              ${s.kind === "session" ? "اشتراك حصة" : "اشتراك محتوى"} · ${ui.priceLabel(s.price)}
              ${s.endsOn ? ` · بينتهي ${ui.fmtDate(s.endsOn)}` : " · بدون تاريخ انتهاء"}
            </div>
            ${s.pendingPayments ? '<div class="tiny muted">فيه دفعة مستنية تأكيد المعلم</div>' : ""}
          </div>
          <div class="row" style="gap:.4rem;flex-wrap:wrap;justify-content:flex-end">
            ${badge(s)}
            <button class="btn btn--ghost btn--sm" type="button" data-open-teacher="${s.teacherId}">فتح صفحة المعلم</button>
          </div>
        </div>
      </div>`).join("");
  }

  async function loadNotifications() {
    notifications = await api.listNotifications(30);
    renderNotifications();
  }

  /* ----- فصولي ----- */
  function renderClasses() {
    const box = ui.qs("#classesGrid");
    if (!classes.length) {
      box.innerHTML = `<div class="card" style="grid-column:1/-1"><div class="empty">${ui.icon("book")}<strong>مشترك في فصول لسه</strong>افتح تبويب «المعلمين والفصول» وابعت طلب انضمام، أو اطلب من معلمك يضيفك بكود الفصل.</div></div>`;
      return;
    }
    box.innerHTML = classes.map((c) => `
      <div class="card">
        <div class="card__head">
          <div><h3 style="margin-bottom:.15rem">${ui.esc(c.name)}</h3>
          <p class="muted small" style="margin:0">${ui.esc(c.teacherName || "معلم")}${c.teacherSpecialization ? " · " + ui.esc(c.teacherSpecialization) : ""}</p></div>
          <span class="badge badge--student">${ui.esc(c.gradeLevel || "فصل")}</span>
        </div>
        <p class="small muted">${ui.esc(c.description || "")}</p>
        <button class="btn btn--primary btn--sm" type="button" data-open-class="${c.id}">فتح الفصل</button>
      </div>`).join("");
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
          <strong class="small">${ui.esc(n.title)} ${n.readAt ? "" : '<span class="badge badge--pending">جديد</span>'}</strong>
          <span class="tiny muted">${ui.fmtDateTime(n.createdAt)}</span>
        </div>
        ${n.body ? `<div class="small muted">${ui.esc(n.body)}</div>` : ""}
        ${n.readAt ? "" : `<button class="btn btn--ghost btn--sm" type="button" data-read="${n.id}" style="margin-top:.3rem">تعليم كمقروء</button>`}
      </div>`).join("");
  }

  /* ----- الأحداث ----- */
  ui.qsa(".tab").forEach((t) => t.addEventListener("click", () => {
    showTab(t.dataset.tab);
    if (t.dataset.tab === "exams") loadExams();
    if (t.dataset.tab === "teachers") loadTeachers();
    if (t.dataset.tab === "subs") loadSubs();
    if (t.dataset.tab === "notifications") loadNotifications();
  }));

  ui.qs("#classSelect").addEventListener("change", async (e) => {
    currentId = e.target.value;
    localStorage.setItem(CLASS_KEY, currentId);
    const c = cur();
    ui.qs("#classMeta").textContent = c ? `المعلم: ${c.teacherName || "—"}` : "";
    await loadClass();
  });

  ui.qsa("[data-close]").forEach((b) => b.addEventListener("click", () => { ui.qs(`#${b.dataset.close}`).hidden = true; }));
  ui.qsa(".modal").forEach((m) => m.addEventListener("click", (e) => { if (e.target === m) m.hidden = true; }));

  document.addEventListener("click", async (e) => {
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

  try {
    await loadClasses();
    await loadClass();
    await loadParentRequests();
    showTab("classes");
    await api.recordSession(`${navigator.platform || "جهاز"} · ${navigator.language || ""}`).catch(() => {});
  } catch (err) {
    console.error(err);
    ui.toast(err.message || "تعذّر تحميل البيانات", "err");
  }
}
