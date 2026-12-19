/* ==========================================================================
   mock-backend.js — نسخة تجريبية بالكامل داخل المتصفح
   --------------------------------------------------------------------------
   الغرض منها حاجة واحدة: تشوف المنصة وتجرّبها قبل ربط أي قاعدة بيانات.
   البيانات بتتخزن في localStorage بتاع المتصفح (على جهازك بس)، وبتتمسح لو
   مسحت بيانات المتصفح. مفيش أي حاجة هنا آمنة أو صالحة للنشر الحقيقي:
   كلمات المرور مخزّنة كنص عادي بالقصد، وده مقبول في العرض التجريبي فقط.

   ⚠️ الملف ده بيتشغّل أوتوماتيك لما تكون بيانات قاعدة البيانات في config.js
   فاضية. أول ما تربط قاعدة بيانات حقيقية، الملف ده مش بيتحمّل خالص.
   ========================================================================== */

const DB_KEY = "edu_demo_db_v1";
const SESSION_KEY = "edu_demo_session";
const DEMO_PASSWORD = "demo1234";

/* ------------------------------ التخزين ------------------------------ */
function readDB() {
  try {
    const raw = localStorage.getItem(DB_KEY);
    if (raw) return JSON.parse(raw);
  } catch (e) {
    console.warn("تعذّر قراءة البيانات التجريبية، هيعيد إنشاءها.", e);
  }
  const seeded = seed();
  writeDB(seeded);
  return seeded;
}

function writeDB(db) {
  localStorage.setItem(DB_KEY, JSON.stringify(db));
  emit();
}

function emit() {
  listeners.slice().forEach((fn) => {
    try { fn(); } catch (e) { console.error(e); }
  });
}

const listeners = [];

function uid(prefix = "u") {
  return `${prefix}-${Math.random().toString(36).slice(2, 9)}`;
}

function now() { return Date.now(); }

function lower(s) { return String(s || "").trim().toLowerCase(); }

/* ------------------------------ البيانات الافتراضية ------------------------------ */
function seed() {
  const users = {};
  const usernames = {};
  const requests = {};

  const add = ({ id, username, email, fullName, role, status = "active", requestedRole = null, phone = "", createdAt }) => {
    users[id] = {
      meta: { uid: id, username, email, createdAt: createdAt || now() - 86400000 * 12 },
      profile: { fullName, phone, bio: "", photoURL: "", updatedAt: now() - 86400000 },
      role,
      status,
      requestedRole,
      prefs: {
        notifyEmail: true,
        notifyPush: false,
        notifyAnnouncements: true,
        notifyGrades: true,
        lang: "ar",
        theme: "light"
      },
      _password: DEMO_PASSWORD
    };
    usernames[lower(username)] = { uid: id, email };
  };

  add({ id: "u-manager", username: "manager", email: "manager@demo.school", fullName: "محمد حسني", role: "manager", createdAt: now() - 86400000 * 40 });
  add({ id: "u-teacher", username: "teacher", email: "sara@demo.school", fullName: "سارة عبد الرحمن", role: "teacher", phone: "01001234567", createdAt: now() - 86400000 * 30 });
  add({ id: "u-teacher2", username: "teacher2", email: "ahmed@demo.school", fullName: "أحمد فتحي", role: "teacher", createdAt: now() - 86400000 * 26 });
  add({ id: "u-student", username: "student", email: "youssef@demo.school", fullName: "يوسف محمود", role: "student", createdAt: now() - 86400000 * 20 });
  add({ id: "u-student2", username: "student2", email: "nour@demo.school", fullName: "نور الهدى سامي", role: "student", createdAt: now() - 86400000 * 18 });
  add({ id: "u-student3", username: "student3", email: "omar@demo.school", fullName: "عمر طارق", role: "student", createdAt: now() - 86400000 * 15 });
  add({ id: "u-parent", username: "parent", email: "mona@demo.school", fullName: "منى سعيد", role: "parent", createdAt: now() - 86400000 * 10 });
  add({ id: "u-suspended", username: "amr", email: "amr@demo.school", fullName: "عمرو حسن", role: "student", status: "suspended", createdAt: now() - 86400000 * 8 });
  add({ id: "u-pending1", username: "khaled", email: "khaled@demo.school", fullName: "خالد إبراهيم", role: null, status: "pending", requestedRole: "teacher", createdAt: now() - 86400000 * 2 });
  add({ id: "u-pending2", username: "mariam", email: "mariam@demo.school", fullName: "مريم أحمد", role: null, status: "pending", requestedRole: "student", createdAt: now() - 86400000 });

  ["u-pending1", "u-pending2"].forEach((id) => {
    const u = users[id];
    requests[id] = {
      uid: id,
      username: u.meta.username,
      fullName: u.profile.fullName,
      email: u.meta.email,
      requestedRole: u.requestedRole,
      status: "pending",
      createdAt: u.meta.createdAt
    };
  });

  /* ------------------------------ الخطط والعروض والاشتراكات ------------------------------ */
  const plans = {
    "p-basic": { id: "p-basic", name: "الخطة الأساسية", description: "متابعة وواجبات أساسية", price: 150, currency: "EGP", period: "monthly", isActive: true, sortOrder: 1, createdAt: now() - 86400000 * 9 },
    "p-year": { id: "p-year", name: "الخطة السنوية", description: "كل المزايا لمدة سنة", price: 1500, currency: "EGP", period: "yearly", isActive: true, sortOrder: 2, createdAt: now() - 86400000 * 9 },
    "p-teacher": { id: "p-teacher", name: "خطة المعلم", description: "أدوات إنشاء المحتوى للمعلم", price: 250, currency: "EGP", period: "monthly", isActive: false, sortOrder: 3, createdAt: now() - 86400000 * 5 }
  };

  const offers = {
    "o-1": { id: "o-1", planId: "p-basic", title: "خصم بداية العام", discountType: "percent", discountValue: 25, startsOn: "2026-09-01", endsOn: "2026-10-15", isActive: true, createdAt: now() - 86400000 * 4 },
    "o-2": { id: "o-2", planId: "p-year", title: "خصم 200 جنيه", discountType: "amount", discountValue: 200, startsOn: "2026-12-01", endsOn: "2027-01-31", isActive: true, createdAt: now() - 86400000 * 3 }
  };

  const subscriptions = {
    "s-1": { id: "s-1", userId: "u-student", planId: "p-basic", planName: "الخطة الأساسية", period: "monthly", startsOn: "2026-12-01", endsOn: "2027-01-01", listPrice: 150, discountAmount: 0, paidAmount: 150, currency: "EGP", offerId: null, offerTitle: null, source: "manual", status: "active", note: "دفع كاش", createdAt: now() - 86400000 * 17 }
  };

  const settings = { freeMode: false, freeModeNote: "", updatedAt: now() };

  return { users, usernames, requests, tickets: {}, plans, offers, subscriptions, settings, session: null };
}

/* ------------------------------ الجلسة ------------------------------ */
function setSession(id) {
  if (id) localStorage.setItem(SESSION_KEY, id);
  else localStorage.removeItem(SESSION_KEY);
  emit();
}

function sessionUid() {
  return localStorage.getItem(SESSION_KEY);
}

function userFromSession() {
  const id = sessionUid();
  if (!id) return null;
  const db = readDB();
  const u = db.users[id];
  if (!u) return null;
  return { uid: id, email: u.meta.email, displayName: u.profile.fullName };
}

function profileOf(db, id) {
  const u = db.users[id];
  if (!u) return null;
  const { _password, ...clean } = u;
  return clean;
}

/* ------------------------------ الأخطاء ------------------------------ */
function fail(code) {
  const messages = {
    "auth/invalid-credential": "اسم المستخدم أو كلمة المرور غير صحيحة",
    "auth/user-not-found": "مفيش حساب بالبيانات دي",
    "auth/email-already-in-use": "البريد الإلكتروني مستخدم بالفعل",
    "auth/username-taken": "اسم المستخدم محجوز، جرّب اسم تاني",
    "auth/weak-password": "كلمة المرور قصيرة",
    "auth/invalid-email": "البريد الإلكتروني غير صحيح",
    "auth/suspended": "الحساب موقوف. كلّم المدير.",
    "auth/not-registered": "الحساب ده مش مسجّل في المنصة",
    "permission-denied": "مالكش صلاحية للخطوة دي",
    "not-configured": "قاعدة البيانات مش مربوطة"
  };
  const err = new Error(messages[code] || "حصل خطأ غير متوقع");
  err.code = code;
  return err;
}

/* ------------------------------ الواجهة ------------------------------ */
export function createMockBackend() {
  return {
    mode: "demo",
    demoPassword: DEMO_PASSWORD,

    ready() {
      return Promise.resolve(userFromSession());
    },

    onAuthChange(cb) {
      const run = () => cb(userFromSession());
      listeners.push(run);
      window.addEventListener("storage", (e) => { if (e.key === SESSION_KEY || e.key === DB_KEY) run(); });
      setTimeout(run, 0);
      return () => {
        const i = listeners.indexOf(run);
        if (i > -1) listeners.splice(i, 1);
      };
    },

    currentUser() { return userFromSession(); },

    async signInWithPassword(identifier, password) {
      const db = readDB();
      const key = lower(identifier);
      let id = null;
      if (key.includes("@")) {
        const found = Object.keys(db.users).find((k) => lower(db.users[k].meta.email) === key);
        id = found || null;
      } else {
        id = db.usernames[key]?.uid || null;
      }
      if (!id) throw fail("auth/user-not-found");
      const user = db.users[id];
      if (user._password !== password) throw fail("auth/invalid-credential");
      if (user.status === "suspended") throw fail("auth/suspended");
      setSession(id);
      return { uid: id, email: user.meta.email, displayName: user.profile.fullName };
    },

    async signInWithGoogle() {
      // في الوضع التجريبي بنسجّل دخول ولي الأمر الجاهز كمثال.
      const db = readDB();
      const id = "u-parent";
      setSession(id);
      return { user: { uid: id, email: db.users[id].meta.email }, needsSignup: false };
    },

    async completeGoogleSignup({ fullName, requestedRole, phone }) {
      const db = readDB();
      const id = sessionUid() || uid();
      const base = lower(fullName).replace(/\s+/g, ".").slice(0, 14) || "user";
      let username = base;
      let n = 1;
      while (db.usernames[username]) username = `${base}${++n}`;
      db.users[id] = {
        meta: { uid: id, username, email: `${username}@demo.school`, createdAt: now() },
        profile: { fullName, phone: phone || "", bio: "", photoURL: "", updatedAt: now() },
        role: null,
        status: "pending",
        requestedRole,
        prefs: { notifyEmail: true, notifyPush: false, notifyAnnouncements: true, notifyGrades: true, lang: "ar", theme: "light" },
        _password: DEMO_PASSWORD
      };
      db.usernames[username] = { uid: id, email: db.users[id].meta.email };
      db.requests[id] = { uid: id, username, fullName, email: db.users[id].meta.email, requestedRole, status: "pending", createdAt: now() };
      writeDB(db);
      return profileOf(db, id);
    },

    async register({ fullName, username, email, password, requestedRole, phone }) {
      const db = readDB();
      const uname = lower(username);
      if (db.usernames[uname]) throw fail("auth/username-taken");
      if (Object.keys(db.users).some((k) => lower(db.users[k].meta.email) === lower(email))) throw fail("auth/email-already-in-use");
      const id = uid();
      db.users[id] = {
        meta: { uid: id, username: uname, email: lower(email), createdAt: now() },
        profile: { fullName, phone: phone || "", bio: "", photoURL: "", updatedAt: now() },
        role: null,
        status: "pending",
        requestedRole,
        prefs: { notifyEmail: true, notifyPush: false, notifyAnnouncements: true, notifyGrades: true, lang: "ar", theme: "light" },
        _password: password
      };
      db.usernames[uname] = { uid: id, email: lower(email) };
      db.requests[id] = { uid: id, username: uname, fullName, email: lower(email), requestedRole, status: "pending", createdAt: now() };
      writeDB(db);
      setSession(id);
      return { uid: id, email: lower(email), displayName: fullName };
    },

    async sendPasswordReset(email) {
      const db = readDB();
      const exists = Object.keys(db.users).some((k) => lower(db.users[k].meta.email) === lower(email));
      if (!exists) throw fail("auth/user-not-found");
      return { sent: true, demo: true };
    },

    async signOut() { setSession(null); },

    async getProfile(id) {
      return profileOf(readDB(), id);
    },

    async saveProfile(id, patch) {
      const db = readDB();
      if (!db.users[id]) throw fail("auth/user-not-found");
      db.users[id].profile = { ...db.users[id].profile, ...patch, updatedAt: now() };
      writeDB(db);
      return profileOf(db, id);
    },

    async savePrefs(id, prefs) {
      const db = readDB();
      if (!db.users[id]) throw fail("auth/user-not-found");
      db.users[id].prefs = { ...db.users[id].prefs, ...prefs };
      writeDB(db);
      return profileOf(db, id);
    },

    async listUsers() {
      const db = readDB();
      return Object.keys(db.users).map((k) => profileOf(db, k));
    },

    watchUsers(cb) {
      const run = () => {
        const db = readDB();
        cb(Object.keys(db.users).map((k) => profileOf(db, k)));
      };
      listeners.push(run);
      setTimeout(run, 0);
      return () => {
        const i = listeners.indexOf(run);
        if (i > -1) listeners.splice(i, 1);
      };
    },

    async isUsernameAvailable(username) {
      const db = readDB();
      return !db.usernames[lower(username)];
    },

    async createPerson({ fullName, username, email, password, role, phone }) {
      const db = readDB();
      const uname = lower(username);
      if (db.usernames[uname]) throw fail("auth/username-taken");
      if (Object.keys(db.users).some((k) => lower(db.users[k].meta.email) === lower(email))) throw fail("auth/email-already-in-use");
      const id = uid();
      db.users[id] = {
        meta: { uid: id, username: uname, email: lower(email), createdAt: now(), createdBy: sessionUid() },
        profile: { fullName, phone: phone || "", bio: "", photoURL: "", updatedAt: now() },
        role,
        status: "active",
        requestedRole: null,
        prefs: { notifyEmail: true, notifyPush: false, notifyAnnouncements: true, notifyGrades: true, lang: "ar", theme: "light" },
        _password: password
      };
      db.usernames[uname] = { uid: id, email: lower(email) };
      writeDB(db);
      return profileOf(db, id);
    },

    async setRole(id, role) {
      const db = readDB();
      if (!db.users[id]) throw fail("auth/user-not-found");
      db.users[id].role = role;
      if (db.users[id].status === "pending") db.users[id].status = "active";
      writeDB(db);
      return profileOf(db, id);
    },

    async setStatus(id, status) {
      const db = readDB();
      if (!db.users[id]) throw fail("auth/user-not-found");
      db.users[id].status = status;
      writeDB(db);
      return profileOf(db, id);
    },

    async listRoleRequests() {
      const db = readDB();
      return Object.values(db.requests || {}).filter((r) => r.status === "pending");
    },

    watchRoleRequests(cb) {
      const run = () => {
        const db = readDB();
        cb(Object.values(db.requests || {}).filter((r) => r.status === "pending"));
      };
      listeners.push(run);
      setTimeout(run, 0);
      return () => {
        const i = listeners.indexOf(run);
        if (i > -1) listeners.splice(i, 1);
      };
    },

    async decideRoleRequest(id, { approve, role }) {
      const db = readDB();
      const req = db.requests?.[id];
      if (!req) throw fail("auth/user-not-found");
      if (approve) {
        db.users[id].role = role || req.requestedRole;
        db.users[id].status = "active";
        db.requests[id].status = "approved";
      } else {
        db.users[id].status = "rejected";
        db.requests[id].status = "rejected";
      }
      writeDB(db);
      return profileOf(db, id);
    },

    async createTicket({ subject, category, message }) {
      const db = readDB();
      const id = uid("t");
      db.tickets = db.tickets || {};
      db.tickets[id] = { id, uid: sessionUid(), subject, category, message, status: "open", createdAt: now() };
      writeDB(db);
      return { id };
    },

    /* ------------------------------ الخطط والعروض ------------------------------ */
    async getSettings() {
      const db = readDB();
      return { ...(db.settings || { freeMode: false, freeModeNote: "", updatedAt: now() }) };
    },

    async saveSettings(patch) {
      const db = readDB();
      db.settings = { ...(db.settings || {}), ...patch, updatedAt: now() };
      writeDB(db);
      return db.settings;
    },

    async listPlans() {
      const db = readDB();
      return Object.values(db.plans || {}).sort((a, b) => (a.sortOrder || 0) - (b.sortOrder || 0));
    },

    async savePlan(plan) {
      const db = readDB();
      db.plans = db.plans || {};
      const id = plan.id || uid("p");
      db.plans[id] = {
        ...db.plans[id],
        ...plan,
        id,
        price: Number(plan.price || 0),
        sortOrder: Number(plan.sortOrder || 0),
        createdAt: db.plans[id]?.createdAt || now()
      };
      writeDB(db);
      return db.plans[id];
    },

    async setPlanActive(id, isActive) {
      const db = readDB();
      if (!db.plans?.[id]) throw fail("auth/user-not-found");
      db.plans[id].isActive = !!isActive;
      writeDB(db);
      return db.plans[id];
    },

    async listOffers() {
      const db = readDB();
      return Object.values(db.offers || {}).sort((a, b) => String(b.startsOn).localeCompare(String(a.startsOn)));
    },

    async saveOffer(offer) {
      const db = readDB();
      db.offers = db.offers || {};
      const id = offer.id || uid("o");
      db.offers[id] = {
        ...db.offers[id],
        ...offer,
        id,
        discountValue: Number(offer.discountValue || 0),
        createdAt: db.offers[id]?.createdAt || now()
      };
      writeDB(db);
      return db.offers[id];
    },

    async setOfferActive(id, isActive) {
      const db = readDB();
      if (!db.offers?.[id]) throw fail("auth/user-not-found");
      db.offers[id].isActive = !!isActive;
      writeDB(db);
      return db.offers[id];
    },

    /* ------------------------------ الاشتراكات ------------------------------ */
    async listSubscriptions() {
      const db = readDB();
      return Object.values(db.subscriptions || {}).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
    },

    async activateSubscription(payload) {
      const db = readDB();
      if (!db.users[payload.userId]) throw fail("auth/user-not-found");
      const plan = db.plans?.[payload.planId];
      const id = uid("s");
      db.subscriptions = db.subscriptions || {};
      db.subscriptions[id] = {
        id,
        userId: payload.userId,
        planId: payload.planId || null,
        planName: plan?.name || payload.planName || "اشتراك",
        period: plan?.period || payload.period || "monthly",
        startsOn: payload.startsOn,
        endsOn: payload.endsOn,
        listPrice: Number(payload.listPrice || 0),
        discountAmount: Number(payload.discountAmount || 0),
        paidAmount: Number(payload.paidAmount || 0),
        currency: plan?.currency || "EGP",
        offerId: payload.offerId || null,
        offerTitle: payload.offerTitle || null,
        source: "manual",
        status: "active",
        note: payload.note || "",
        createdBy: sessionUid(),
        createdAt: now()
      };
      writeDB(db);
      return db.subscriptions[id];
    },

    async cancelPlatformSubscription(id) {
      const db = readDB();
      if (!db.subscriptions?.[id]) throw fail("auth/user-not-found");
      db.subscriptions[id].status = "cancelled";
      writeDB(db);
      return db.subscriptions[id];
    },


    /* ------------------------------ المرحلة 2 (محتاجة قاعدة بيانات حقيقية) ------------------------------ */
    async listClasses() { return []; },
    async classStudents() { return []; },
    async listUnits() { return []; },
    async listLessons() { return []; },
    async listMaterials() { return []; },
    async listExams() { return []; },
    async listClassSessions() { return []; },
    async listNotifications() { return []; },
    async listStudentNotifications() { return []; },
    async listClassMessages() { return []; },
    async listDirectMessages() { return []; },
    async findUserForClass() { return null; },
    async createClass() { throw fail("not-configured"); },
    async updateClass() { throw fail("not-configured"); },
    async deleteClass() { throw fail("not-configured"); },
    async addStudentToClass() { throw fail("not-configured"); },
    async removeStudentFromClass() { throw fail("not-configured"); },
    async createUnit() { throw fail("not-configured"); },
    async deleteUnit() { throw fail("not-configured"); },
    async saveLesson() { throw fail("not-configured"); },
    async deleteLesson() { throw fail("not-configured"); },
    async uploadMaterial() { throw fail("not-configured"); },
    async materialUrl() { throw fail("not-configured"); },
    async deleteMaterial() { throw fail("not-configured"); },
    async createExam() { throw fail("not-configured"); },
    async publishExam() { throw fail("not-configured"); },
    async deleteExam() { throw fail("not-configured"); },
    async createSession() { throw fail("not-configured"); },
    async setSessionStatus() { throw fail("not-configured"); },
    async deleteSession() { throw fail("not-configured"); },
    async createNotification() { throw fail("not-configured"); },
    async sendClassMessage() { throw fail("not-configured"); },


    /* ------------------------------ المرحلة 3 ------------------------------ */
    async studentClasses() { return []; },
    async listAssignments() { return []; },
    async listMyExams() { return []; },
    async myChildren() { return []; },
    async listSessions(classId) {
      return classId ? this.listClassSessions(classId) : this.listLoginSessions();
    },

    async listLoginSessions() { return []; },
    async childProgress() { return { exams: [], assignments: [] }; },
    async submitAssignment() { throw fail("not-configured"); },
    async submitExam() { throw fail("not-configured"); },
    async requestParentLink() { throw fail("not-configured"); },
    async pendingParentRequests() { return []; },
    async approveParentLink() { throw fail("not-configured"); },
    async teacherEarnings() { return { studentsCount: 0, payingStudents: 0, totalPaid: 0, teacherShare: 0, platformShare: 0, commissionMode: "none", teacherPct: 0 }; },
    async recordSession() { return null; },
    async revokeSession() { throw fail("not-configured"); },
    async clearOldSessions() { return { deleted: 0 }; },

    /* ------------------------------ طلبات الانضمام ------------------------------ */
    async listTeachersForStudent() { return []; },
    async requestClassJoin() { throw fail("not-configured"); },
    async cancelJoinRequest() { throw fail("not-configured"); },
    async teacherJoinRequests() { return []; },
    async decideJoinRequest() { throw fail("not-configured"); },

    /* ------------------------------ المرحلة 4 ------------------------------ */
    async teacherProfile() { return null; },
    async saveTeacherProfile() { throw fail("not-configured"); },
    async teacherDirectory() { return []; },
    async requestSubscription() { throw fail("not-configured"); },
    async decideSubscriptionRequest() { throw fail("not-configured"); },
    async submitPayment() { throw fail("not-configured"); },
    async confirmPayment() { throw fail("not-configured"); },
    async mySubscriptions() { return []; },
    async teacherSubscriptionBoard() { return { requests: [], payments: [], subscribers: [], revenue: {} }; },
    async allPayments() { return []; },
    async paymentProofUrl() { throw fail("not-configured"); },
    async chatThread() { return []; },
    async sendChatMessage() { throw fail("not-configured"); },
    async setLessonPreview() { throw fail("not-configured"); },
    async setMaterialPreview() { throw fail("not-configured"); },

    /* ------------------------------ المرحلة 5 ------------------------------ */
    async managerCommissionBoard() { return { pct: 20, wallet: "", totals: {}, teachers: [], pending: [], payouts: [] }; },
    async setPlatformCommissionPct() { throw fail("not-configured"); },
    async recordTeacherPayout() { throw fail("not-configured"); },
    async teacherCommissionSummary() { return { total: 0, share: 0, platform: 0, paidOut: 0, due: 0, payments: [], payouts: [] }; },
    async walletSummary() { return { role: "other" }; },
    async studentProfile() { return null; },
    async cancelSession() { throw fail("not-configured"); },
    async cancelSubscription() { throw fail("not-configured"); },
    async myCredits() { return { balance: 0, entries: [] }; },
    async teacherWithdrawals() { return { available: 0, requests: [] }; },
    async requestWithdrawal() { throw fail("not-configured"); },
    async managerWithdrawalsBoard() { return { pending: [], history: [] }; },
    async decideWithdrawal() { throw fail("not-configured"); },
    async teacherCourses() { return []; },
    async saveCourse() { throw fail("not-configured"); },
    async deleteCourse() { throw fail("not-configured"); },
    async saveCourseLesson() { throw fail("not-configured"); },
    async deleteCourseLesson() { throw fail("not-configured"); },
    async uploadCourseVideo() { throw fail("not-configured"); },
    async lessonVideoUrl() { return null; },
    async classGames() { return { isTeacher: false, games: [] }; },
    async saveGame() { throw fail("not-configured"); },
    async deleteGame() { throw fail("not-configured"); },
    async submitGameAnswers() { throw fail("not-configured"); },
    async gameResults() { return { plays: 0, students: 0, average: null, rows: [] }; },
    async classDecks() { return { isTeacher: false, decks: [] }; },
    async saveSlideDeck() { throw fail("not-configured"); },
    async deleteSlideDeck() { throw fail("not-configured"); },
    async markAttendance() { throw fail("not-configured"); },
    async classAttendance() { return { students: [] }; },
    async attendanceReport() { return []; },
    async studentAttendance() { return { summary: null, recent: [] }; },
    async classAssignments() { return []; },
    async saveAssignment() { throw fail("not-configured"); },
    async assignmentSubmissions() { return { submissions: [], maxScore: 10 }; },
    async gradeSubmission() { throw fail("not-configured"); },
    async myFriends() { return { friends: [], incoming: [], outgoing: [] }; },
    async addFriend() { throw fail("not-configured"); },
    async decideFriendRequest() { throw fail("not-configured"); },
    async openThread() { throw fail("not-configured"); },
    async myThreads() { return []; },
    async threadMessages() { return []; },
    async sendDirectMessage() { throw fail("not-configured"); },
    async setTyping() { return null; },
    async threadTyping() { return []; },
    async inboxCounts() { return { notifications: 0, messages: 0 }; },
    async notificationsFeed() { return []; },
    async markNotificationRead() { return true; },
    async markAllNotificationsRead() { return { updated: 0 }; },
    subscribeInbox() { return () => {}; },
    async myClassMemberships() { return { member: [], requests: [] }; },
    async whiteboardPages() { return { isTeacher: false, pages: [] }; },
    async saveWhiteboardPage() { throw fail("not-configured"); },
    async deleteWhiteboardPage() { throw fail("not-configured"); },
    async uploadWhiteboardImage() { throw fail("not-configured"); },
    async whiteboardImageUrl() { return null; },
    async startLiveSession() { throw fail("not-configured"); },
    async endLiveSession() { throw fail("not-configured"); },
    async liveSessionStatus() { return { active: false, isTeacher: false, canJoinNow: false }; },
    async joinLiveSession() { throw fail("not-configured"); },
    async liveSessionAttendance() { return []; },
    async markLessonProgress() { return { done: 0, total: 0 }; },
    async storeCourses() { return []; },
    async courseDetails() { return null; },
    async buyCourse() { throw fail("not-configured"); },
    async managerCoursesBoard() { return { courses: [], pending: [] }; },
    async walletLedger() { return []; },

    async resetDemoData() {
      localStorage.removeItem(DB_KEY);
      localStorage.removeItem(SESSION_KEY);
      emit();
    }
  };
}
