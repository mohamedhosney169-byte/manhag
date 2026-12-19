/* ==========================================================================
   supabase-backend.js — المحوّل الحقيقي لقاعدة بيانات Supabase
   --------------------------------------------------------------------------
   الملف ده بينفّذ نفس قائمة الدوال اللي في backend.js، وبس هو اللي بيعرف
   حاجة عن Supabase. لو حبيت تغيّر قاعدة البيانات بعدين، ده الملف الوحيد
   اللي بتستبدله.

   مكتبة Supabase بتتحمّل من CDN مباشرة — مفيش npm ولا build step.
   ========================================================================== */

import { createClient } from "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.120.1/+esm";

const REMEMBER_KEY = "manhag_remember";

/* --------------------------------------------------------------------------
   تخزين الجلسة: لو المستخدم شال علامة "تفضلني داخل؟" بنخزّن الجلسة في
   sessionStorage (بتتمسح بقفل التاب) بدل localStorage.
   -------------------------------------------------------------------------- */
const flexibleStorage = {
  getItem(key) {
    return localStorage.getItem(key) ?? sessionStorage.getItem(key);
  },
  setItem(key, value) {
    const remember = localStorage.getItem(REMEMBER_KEY) !== "0";
    (remember ? localStorage : sessionStorage).setItem(key, value);
  },
  removeItem(key) {
    localStorage.removeItem(key);
    sessionStorage.removeItem(key);
  }
};

/* ------------------------------ ترجمة الأخطاء ------------------------------ */
function mapError(error) {
  const msg = String(error?.message || "");
  const code = String(error?.code || "");
  const map = [
    [/Invalid login credentials/i, "اسم المستخدم أو كلمة المرور غير صحيحة"],
    [/Email not confirmed/i, "لازم تأكّد بريدك الإلكتروني الأول. شوف الإيميل واضغط على لينك التأكيد."],
    [/User already registered|already been registered/i, "البريد الإلكتروني مستخدم بالفعل"],
    [/profiles_username_key|username_taken/i, "اسم المستخدم محجوز، جرّب اسم تاني"],
    [/Password should be at least/i, "كلمة المرور قصيرة (6 حروف على الأقل)"],
    [/Unable to validate email|invalid format/i, "البريد الإلكتروني غير صحيح"],
    [/row-level security/i, "مالكش صلاحية للخطوة دي"],
    [/already_member/i, "انت مشترك في الفصل ده بالفعل"],
    [/class_not_found/i, "الفصل مش موجود أو مقفول"],
    [/not_a_student/i, "الطلب ده للطلاب بس"],
    [/not_your_class/i, "الطلب ده مش لفصلك"],
    [/request_not_found/i, "الطلب مش موجود"],
    [/manager_only/i, "الخطوة دي للإدارة بس"],
    [/invalid_pct/i, "النسبة لازم تكون من 0 لـ 100"],
    [/nothing_due/i, "مفيش مستحقات للمعلم ده"],
    [/invalid_filter/i, "فلتر غير معروف"],
    [/not_allowed/i, "مالكش صلاحية تشوف ملف الطالب ده"],
    [/student_not_found/i, "الطالب مش موجود"],
    [/amount_exceeds_due/i, "المبلغ أكبر من المتاح عندك"],
    [/invalid_amount/i, "المبلغ غير صحيح"],
    [/wallet_required/i, "اكتب رقم المحفظة اللي عايز تستلم عليها"],
    [/not_a_teacher/i, "الخطوة دي للمعلمين بس"],
    [/withdrawal_not_found/i, "طلب السحب مش موجود"],
    [/already_decided/i, "الطلب ده اتقرر خلاص"],
    [/course_not_found/i, "الكورس مش موجود"],
    [/title_required/i, "اكتب العنوان"],
    [/proof_required/i, "ارفع صورة التحويل"],
    [/already_enrolled/i, "انت مشترك في الكورس ده بالفعل"],
    [/lesson_not_found/i, "الدرس مش موجود"],
    [/subscription_not_found/i, "الاشتراك مش موجود"],
    [/not_a_session/i, "ده مش اشتراك حصة"],
    [/not_your_session/i, "الحصة دي مش بتاعتك"],
    [/not_your_subscription/i, "الاشتراك ده مش تبعك"],
    [/not_enrolled/i, "لازم تشتري الكورس الأول"],
    [/not_teacher/i, "الخطوة دي لمعلم الفصل بس"],
    [/no_active_stream/i, "مفيش بث شغال دلوقتي في الفصل ده"],
    [/bad_code/i, "كود الدخول غلط، راجع الكود مع المعلم"],
    [/no_subscription/i, "اشتراكك مش ساري، جدّد الاشتراك عشان تدخل البث"],
    [/session_not_found/i, "البث مش موجود"],
    [/not_member/i, "انت مش عضو في الفصل ده"],
    [/already_cancelled/i, "الحصة ملغية بالفعل"],
    [/not_authenticated/i, "لازم تسجّل دخول الأول"],
    [/JWT expired|invalid claim/i, "الجلسة انتهت، سجّل دخول تاني"],
    [/Failed to fetch|NetworkError/i, "مفيش اتصال بالإنترنت أو رابط قاعدة البيانات غلط"]
  ];
  for (const [re, ar] of map) {
    if (re.test(msg)) return new Error(ar);
  }
  const err = new Error(msg || "حصل خطأ غير متوقع");
  if (code) err.code = code;
  return err;
}

function fail(message) {
  return new Error(message);
}

/* ------------------------------ تحويل الصفوف ------------------------------ */
function toUser(user) {
  if (!user) return null;
  return {
    uid: user.id,
    email: user.email,
    displayName: user.user_metadata?.full_name || ""
  };
}

export function toProfile(row) {
  if (!row) return null;
  return {
    meta: {
      uid: row.id,
      username: row.username,
      email: row.email,
      createdAt: row.created_at ? new Date(row.created_at).getTime() : null
    },
    profile: {
      fullName: row.full_name || "",
      phone: row.phone || "",
      bio: row.bio || "",
      specialization: row.specialization || "",
      photoURL: row.photo_url || "",
      updatedAt: row.updated_at ? new Date(row.updated_at).getTime() : null
    },
    role: row.role || null,
    status: row.status || "pending",
    requestedRole: row.requested_role || null,
    prefs: row.prefs || {}
  };
}

const DEFAULT_PREFS = {
  notifyEmail: true,
  notifyPush: false,
  notifyAnnouncements: true,
  notifyGrades: true,
  lang: "ar",
  theme: "light"
};

/* ========================================================================== */

export function createSupabaseBackend(config) {
  const url = String(config.url || "").trim().replace(/\/+$/, "");
  const anonKey = String(config.anonKey || "").trim();

  const client = createClient(url, anonKey, {
    auth: {
      storage: flexibleStorage,
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: true,
      flowType: "pkce"
    }
  });

  const basePath = location.pathname.replace(/[^/]*$/, ""); // مجلد الموقع الحالي
  const loginUrl = `${location.origin}${basePath}index.html`;

  /* ------------------------------ قراءة الملف ------------------------------ */
  async function fetchProfile(id) {
    const { data, error } = await client
      .from("profiles")
      .select("*")
      .eq("id", id)
      .maybeSingle();
    if (error) throw mapError(error);
    return toProfile(data);
  }

  async function fetchUsers() {
    const { data, error } = await client
      .from("profiles")
      .select("*")
      .order("full_name", { ascending: true });
    if (error) throw mapError(error);
    return (data || []).map(toProfile);
  }

  async function fetchRequests() {
    const { data, error } = await client
      .from("role_requests")
      .select("*")
      .eq("status", "pending")
      .order("created_at", { ascending: true });
    if (error) throw mapError(error);
    return (data || []).map((r) => ({
      uid: r.user_id,
      username: r.username,
      fullName: r.full_name,
      email: r.email,
      requestedRole: r.requested_role,
      status: r.status,
      createdAt: r.created_at ? new Date(r.created_at).getTime() : null
    }));
  }

  async function usernameAvailable(username) {
    const { data, error } = await client.rpc("username_available", { p_username: String(username || "").toLowerCase() });
    if (error) throw mapError(error);
    return data === true;
  }

  /* ------------------------------ الواجهة ------------------------------ */
  return {
    mode: "live",

    async ready() {
      const { data } = await client.auth.getSession();
      return toUser(data?.session?.user || null);
    },

    onAuthChange(cb) {
      const { data } = client.auth.onAuthStateChange((_event, session) => {
        cb(toUser(session?.user || null));
      });
      return () => data?.subscription?.unsubscribe?.();
    },

    currentUser() {
      // متزامن للقراءة السريعة فقط؛ المصدر الحقيقي هو ready()
      return null;
    },

    /* ------------------------------ الدخول ------------------------------ */
    async signInWithPassword(identifier, password, remember = true) {
      localStorage.setItem(REMEMBER_KEY, remember ? "1" : "0");

      let email = String(identifier || "").trim();
      if (!email.includes("@")) {
        const { data, error } = await client.rpc("email_for_username", {
          p_username: email.toLowerCase()
        });
        if (error) throw mapError(error);
        if (!data) throw fail("مفيش حساب باسم المستخدم ده");
        email = data;
      }

      const { data, error } = await client.auth.signInWithPassword({ email, password });
      if (error) throw mapError(error);

      // الحساب الموقوف ماينفعش يكمّل
      const profile = await fetchProfile(data.user.id);
      if (profile && profile.status === "suspended") {
        await client.auth.signOut();
        throw fail("الحساب موقوف. كلّم مدير المنصة.");
      }
      return toUser(data.user);
    },

    async signInWithGoogle() {
      const { error } = await client.auth.signInWithOAuth({
        provider: "google",
        options: { redirectTo: loginUrl }
      });
      if (error) throw mapError(error);
      return { redirected: true };
    },

    async completeGoogleSignup({ fullName, requestedRole, phone }) {
      const { data } = await client.auth.getSession();
      const user = data?.session?.user;
      if (!user) throw fail("الجلسة انتهت، جرّب تدخل بجوجل تاني");

      const base = String(user.email || "user")
        .split("@")[0].toLowerCase().replace(/[^a-z0-9._]/g, "").slice(0, 14) || "user";
      let username = base;
      let n = 1;
      while (!(await usernameAvailable(username))) {
        username = `${base}${++n}`;
        if (n > 60) throw fail("مش قادرين نولّد اسم مستخدم، جرّب طريقة تانية");
      }

      const { error } = await client.from("profiles").insert({
        id: user.id,
        username,
        email: user.email,
        full_name: fullName,
        phone: phone || null,
        role: null,
        status: "pending",
        requested_role: requestedRole,
        prefs: DEFAULT_PREFS
      });
      if (error) throw mapError(error);

      const { error: reqError } = await client.from("role_requests").insert({
        user_id: user.id,
        username,
        full_name: fullName,
        email: user.email,
        requested_role: requestedRole
      });
      if (reqError) console.warn("role_requests:", reqError.message);

      return fetchProfile(user.id);
    },

    /* ------------------------------ التسجيل ------------------------------ */
    async register({ fullName, username, email, password, requestedRole, phone }) {
      const uname = String(username || "").trim().toLowerCase();
      if (!(await usernameAvailable(uname))) throw fail("اسم المستخدم محجوز، جرّب اسم تاني");

      const { data, error } = await client.auth.signUp({
        email: String(email).trim().toLowerCase(),
        password,
        options: {
          data: {
            username: uname,
            full_name: fullName,
            phone: phone || "",
            requested_role: requestedRole
          },
          emailRedirectTo: loginUrl
        }
      });
      if (error) throw mapError(error);

      // لو تأكيد البريد مفعّل، مفيش جلسة لحد ما يضغط على اللينك
      if (!data.session) return { needsConfirmation: true };
      return toUser(data.user);
    },

    async sendPasswordReset(email) {
      const { error } = await client.auth.resetPasswordForEmail(String(email).trim().toLowerCase(), {
        redirectTo: loginUrl
      });
      if (error) throw mapError(error);
      return { sent: true };
    },

    async signOut() {
      await client.auth.signOut();
      localStorage.removeItem(REMEMBER_KEY);
    },

    /* ------------------------------ الملف والإعدادات ------------------------------ */
    async getProfile(id) {
      return fetchProfile(id);
    },

    async saveProfile(id, patch) {
      const { error } = await client
        .from("profiles")
        .update({
          full_name: patch.fullName,
          phone: patch.phone ?? null,
          bio: patch.bio ?? null,
          specialization: patch.specialization ?? null,
          photo_url: patch.photoURL ?? null
        })
        .eq("id", id);
      if (error) throw mapError(error);
      return fetchProfile(id);
    },

    async savePrefs(id, prefs) {
      const current = await fetchProfile(id);
      const merged = { ...DEFAULT_PREFS, ...(current?.prefs || {}), ...prefs };
      const { error } = await client.from("profiles").update({ prefs: merged }).eq("id", id);
      if (error) throw mapError(error);
      return fetchProfile(id);
    },

    /* ------------------------------ إدارة المستخدمين ------------------------------ */
    listUsers: fetchUsers,

    watchUsers(cb, onError = console.error) {
      fetchUsers().then(cb).catch(onError);
      const channel = client
        .channel("profiles-manager")
        .on("postgres_changes", { event: "*", schema: "public", table: "profiles" }, () => {
          fetchUsers().then(cb).catch(onError);
        })
        .subscribe();
      return () => { client.removeChannel(channel); };
    },

    isUsernameAvailable: usernameAvailable,

    /**
     * إنشاء حساب كامل بمعرّف المدير: بنستخدم عميل مؤقت (من غير حفظ جلسة)
     * عشان إنشاء الحساب مايغيّرش جلسة المدير نفسه.
     */
    async createPerson({ fullName, username, email, password, role, phone }) {
      const uname = String(username || "").trim().toLowerCase();
      if (!(await usernameAvailable(uname))) throw fail("اسم المستخدم محجوز، جرّب اسم تاني");

      const temp = createClient(url, anonKey, {
        auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false }
      });

      const { data, error } = await temp.auth.signUp({
        email: String(email).trim().toLowerCase(),
        password,
        options: {
          data: {
            username: uname,
            full_name: fullName,
            phone: phone || "",
            requested_role: role
          }
        }
      });
      if (error) throw mapError(error);
      try { await temp.auth.signOut(); } catch (e) { /* تجاهل */ }

      const newId = data?.user?.id;
      if (!newId) throw fail("الحساب اتعمل، بس محتاج تأكيد بريد. اقفل تأكيد البريد من إعدادات سوبابيز.");

      const { error: upError } = await client
        .from("profiles")
        .update({ role, status: "active", requested_role: null })
        .eq("id", newId);
      if (upError) throw mapError(upError);

      await client.from("role_requests").delete().eq("user_id", newId);

      return fetchProfile(newId);
    },

    async setRole(id, role) {
      const { data: current } = await client.from("profiles").select("status").eq("id", id).maybeSingle();
      const patch = { role, requested_role: null };
      if (!current || current.status === "pending") patch.status = "active";
      const { error } = await client.from("profiles").update(patch).eq("id", id);
      if (error) throw mapError(error);
      await client.from("role_requests").update({ status: "approved" }).eq("user_id", id);
      return fetchProfile(id);
    },

    async setStatus(id, status) {
      const { error } = await client.from("profiles").update({ status }).eq("id", id);
      if (error) throw mapError(error);
      return fetchProfile(id);
    },

    /* ------------------------------ طلبات الانضمام ------------------------------ */
    listRoleRequests: fetchRequests,

    watchRoleRequests(cb, onError = console.error) {
      fetchRequests().then(cb).catch(onError);
      const channel = client
        .channel("requests-manager")
        .on("postgres_changes", { event: "*", schema: "public", table: "role_requests" }, () => {
          fetchRequests().then(cb).catch(onError);
        })
        .subscribe();
      return () => { client.removeChannel(channel); };
    },

    async decideRoleRequest(id, { approve, role }) {
      if (approve) return this.setRole(id, role);
      const { error } = await client.from("profiles").update({ status: "rejected" }).eq("id", id);
      if (error) throw mapError(error);
      await client.from("role_requests").update({ status: "rejected" }).eq("user_id", id);
      return fetchProfile(id);
    },

    /* ------------------------------ الخطط والعروض ------------------------------ */
    async getSettings() {
      const { data, error } = await client.from("platform_settings").select("*").eq("id", true).maybeSingle();
      if (error) throw mapError(error);
      return {
        freeMode: data?.free_mode ?? false,
        freeModeNote: data?.free_mode_note || "",
        updatedAt: data?.updated_at ? new Date(data.updated_at).getTime() : null
      };
    },

    async saveSettings(patch) {
      const { data: session } = await client.auth.getSession();
      // الصف الوحيد (id = true) بيتعمل تلقائي من schema.sql، فالتحديث هنا update
      // مش upsert: الجدول مفيهوش INSERT policy للمستخدم العادي.
      const { error } = await client
        .from("platform_settings")
        .update({
          free_mode: !!patch.freeMode,
          free_mode_note: patch.freeModeNote ?? null,
          updated_at: new Date().toISOString(),
          updated_by: session?.session?.user?.id || null
        })
        .eq("id", true);
      if (error) throw mapError(error);
      return this.getSettings();
    },

    async listPlans() {
      const { data, error } = await client.from("plans").select("*").order("sort_order", { ascending: true });
      if (error) throw mapError(error);
      return (data || []).map((p) => ({
        id: p.id, name: p.name, description: p.description || "", price: Number(p.price),
        currency: p.currency, period: p.period, isActive: p.is_active,
        sortOrder: p.sort_order, createdAt: p.created_at ? new Date(p.created_at).getTime() : null
      }));
    },

    async savePlan(plan) {
      const row = {
        name: plan.name,
        description: plan.description || null,
        price: Number(plan.price || 0),
        currency: plan.currency || "EGP",
        period: plan.period || "monthly",
        is_active: plan.isActive !== false,
        sort_order: Number(plan.sortOrder || 0)
      };
      if (plan.id) {
        const { error } = await client.from("plans").update(row).eq("id", plan.id);
        if (error) throw mapError(error);
        return plan.id;
      }
      const { data, error } = await client.from("plans").insert(row).select("id").single();
      if (error) throw mapError(error);
      return data.id;
    },

    async setPlanActive(id, isActive) {
      const { error } = await client.from("plans").update({ is_active: !!isActive }).eq("id", id);
      if (error) throw mapError(error);
      return { id, isActive: !!isActive };
    },

    async listOffers() {
      const { data, error } = await client.from("offers").select("*").order("starts_on", { ascending: false });
      if (error) throw mapError(error);
      return (data || []).map((o) => ({
        id: o.id, planId: o.plan_id, title: o.title, discountType: o.discount_type,
        discountValue: Number(o.discount_value), startsOn: o.starts_on, endsOn: o.ends_on,
        isActive: o.is_active, createdAt: o.created_at ? new Date(o.created_at).getTime() : null
      }));
    },

    async saveOffer(offer) {
      const row = {
        plan_id: offer.planId || null,
        title: offer.title,
        discount_type: offer.discountType || "percent",
        discount_value: Number(offer.discountValue || 0),
        starts_on: offer.startsOn,
        ends_on: offer.endsOn,
        is_active: offer.isActive !== false
      };
      if (offer.id) {
        const { error } = await client.from("offers").update(row).eq("id", offer.id);
        if (error) throw mapError(error);
        return offer.id;
      }
      const { data, error } = await client.from("offers").insert(row).select("id").single();
      if (error) throw mapError(error);
      return data.id;
    },

    async setOfferActive(id, isActive) {
      const { error } = await client.from("offers").update({ is_active: !!isActive }).eq("id", id);
      if (error) throw mapError(error);
      return { id, isActive: !!isActive };
    },

    /* ------------------------------ الاشتراكات ------------------------------ */
    async listSubscriptions() {
      const { data, error } = await client.from("subscriptions").select("*").order("created_at", { ascending: false });
      if (error) throw mapError(error);
      return (data || []).map((s) => ({
        id: s.id, userId: s.user_id, planId: s.plan_id, planName: s.plan_name,
        period: s.period, startsOn: s.starts_on, endsOn: s.ends_on,
        listPrice: Number(s.list_price), discountAmount: Number(s.discount_amount),
        paidAmount: Number(s.paid_amount), currency: s.currency,
        offerId: s.offer_id, offerTitle: s.offer_title, source: s.source,
        status: s.status, note: s.note || "",
        createdAt: s.created_at ? new Date(s.created_at).getTime() : null
      }));
    },

    async activateSubscription(payload) {
      const { data: session } = await client.auth.getSession();
      const plan = payload.planId
        ? (await client.from("plans").select("name,period,currency").eq("id", payload.planId).maybeSingle()).data
        : null;

      const { data, error } = await client.from("subscriptions").insert({
        user_id: payload.userId,
        plan_id: payload.planId || null,
        plan_name: plan?.name || payload.planName || "اشتراك",
        period: plan?.period || payload.period || "monthly",
        starts_on: payload.startsOn,
        ends_on: payload.endsOn,
        list_price: Number(payload.listPrice || 0),
        discount_amount: Number(payload.discountAmount || 0),
        paid_amount: Number(payload.paidAmount || 0),
        currency: plan?.currency || "EGP",
        offer_id: payload.offerId || null,
        offer_title: payload.offerTitle || null,
        source: "manual",
        status: "active",
        note: payload.note || null,
        created_by: session?.session?.user?.id || null
      }).select("id").single();
      if (error) throw mapError(error);
      return { id: data.id };
    },

    async cancelPlatformSubscription(id) {
      const { error } = await client.from("subscriptions").update({ status: "cancelled" }).eq("id", id).select("id").single();
      if (error) throw mapError(error);
      return { id, status: "cancelled" };
    },

    /* ==========================================================================
       المرحلة 2 — أدوات المعلم
       ========================================================================== */

    /* ------------------------------ الفصول ------------------------------ */
    async listClasses() {
      const { data, error } = await client.from("classes").select("*").order("created_at", { ascending: false });
      if (error) throw mapError(error);
      const { data: members } = await client.from("class_members").select("class_id");
      const counts = {};
      (members || []).forEach((m) => { counts[m.class_id] = (counts[m.class_id] || 0) + 1; });
      let codes = {};
      try { codes = await this.myClassCodes(); } catch (e) { codes = {}; }
      return (data || []).map((c) => ({
        id: c.id, teacherId: c.teacher_id, name: c.name, description: c.description || "",
        gradeLevel: c.grade_level || "", inviteCode: codes[c.id] || c.invite_code || "", isFree: c.is_free !== false,
        isActive: c.is_active,
        studentCount: counts[c.id] || 0,
        createdAt: c.created_at ? new Date(c.created_at).getTime() : null
      }));
    },

    async createClass({ name, description, gradeLevel, isFree }) {
      const { data: session } = await client.auth.getSession();
      const uid = session?.session?.user?.id;
      if (!uid) throw fail("لازم تسجّل دخول الأول");
      const { data, error } = await client.from("classes")
        .insert({ teacher_id: uid, name, description: description || null, grade_level: gradeLevel || null,
                  is_free: typeof isFree === "boolean" ? isFree : null })
        .select("id").single();
      if (error) throw mapError(error);
      return { id: data.id };
    },

    async updateClass(id, patch) {
      const row = {};
      if (patch.name !== undefined) row.name = patch.name;
      if (patch.description !== undefined) row.description = patch.description || null;
      if (patch.gradeLevel !== undefined) row.grade_level = patch.gradeLevel || null;
      if (patch.isFree !== undefined) row.is_free = !!patch.isFree;
      const { error } = await client.from("classes").update(row).eq("id", id);
      if (error) throw mapError(error);
      return { id };
    },

    async deleteClass(id) {
      const { error } = await client.from("classes").delete().eq("id", id);
      if (error) throw mapError(error);
      return { id };
    },

    async classStudents(classId) {
      const { data: members, error } = await client.from("class_members")
        .select("student_id, joined_at").eq("class_id", classId).order("joined_at", { ascending: true });
      if (error) throw mapError(error);
      const ids = (members || []).map((m) => m.student_id);
      if (!ids.length) return [];
      const { data: profiles, error: pErr } = await client.from("profiles")
        .select("id, username, email, full_name, phone, role, status").in("id", ids);
      if (pErr) throw mapError(pErr);
      const byId = {};
      (profiles || []).forEach((p) => { byId[p.id] = p; });
      return (members || []).map((m) => ({
        uid: m.student_id,
        joinedAt: m.joined_at ? new Date(m.joined_at).getTime() : null,
        username: byId[m.student_id]?.username || "",
        email: byId[m.student_id]?.email || "",
        fullName: byId[m.student_id]?.full_name || "",
        phone: byId[m.student_id]?.phone || "",
        status: byId[m.student_id]?.status || "active"
      }));
    },

    async findUserForClass(identifier) {
      const { data, error } = await client.rpc("find_user_for_class", { p_identifier: identifier });
      if (error) throw mapError(error);
      const row = Array.isArray(data) ? data[0] : data;
      if (!row) return null;
      return { uid: row.id, fullName: row.full_name, username: row.username, email: row.email, role: row.role };
    },

    async addStudentToClass(classId, studentId) {
      const { error } = await client.from("class_members")
        .insert({ class_id: classId, student_id: studentId });
      if (error) throw mapError(error);
      return { classId, studentId };
    },

    async removeStudentFromClass(classId, studentId) {
      const { error } = await client.from("class_members")
        .delete().eq("class_id", classId).eq("student_id", studentId);
      if (error) throw mapError(error);
      return { classId, studentId };
    },

    /* ------------------------------ المنهج ------------------------------ */
    async listUnits(classId) {
      const { data, error } = await client.from("units").select("*")
        .eq("class_id", classId).order("sort_order", { ascending: true });
      if (error) throw mapError(error);
      return (data || []).map((u) => ({
        id: u.id, classId: u.class_id, title: u.title, sortOrder: u.sort_order
      }));
    },

    async createUnit({ classId, title, sortOrder }) {
      const { data, error } = await client.from("units")
        .insert({ class_id: classId, title, sort_order: Number(sortOrder || 0) })
        .select("id").single();
      if (error) throw mapError(error);
      return { id: data.id };
    },

    async deleteUnit(id) {
      const { error } = await client.from("units").delete().eq("id", id);
      if (error) throw mapError(error);
      return { id };
    },

    async listLessons(classId) {
      const { data, error } = await client.from("lessons").select("*")
        .eq("class_id", classId).order("sort_order", { ascending: true });
      if (error) throw mapError(error);
      return (data || []).map((l) => ({
        id: l.id, classId: l.class_id, unitId: l.unit_id, title: l.title,
        content: l.content || "", sortOrder: l.sort_order, isPublished: l.is_published,
        isPreview: !!l.is_preview
      }));
    },

    async saveLesson({ id, classId, unitId, title, content, sortOrder, isPublished }) {
      const row = {
        class_id: classId, unit_id: unitId || null, title,
        content: content || null, sort_order: Number(sortOrder || 0),
        is_published: isPublished !== false
      };
      if (id) {
        const { error } = await client.from("lessons").update(row).eq("id", id);
        if (error) throw mapError(error);
        return { id };
      }
      const { data, error } = await client.from("lessons").insert(row).select("id").single();
      if (error) throw mapError(error);
      return { id: data.id };
    },

    async deleteLesson(id) {
      const { error } = await client.from("lessons").delete().eq("id", id);
      if (error) throw mapError(error);
      return { id };
    },

    /* ------------------------------ المواد والملفات ------------------------------ */
    async listMaterials(classId) {
      const { data, error } = await client.from("materials").select("*")
        .eq("class_id", classId).order("created_at", { ascending: false });
      if (error) throw mapError(error);
      return (data || []).map((m) => ({
        id: m.id, classId: m.class_id, lessonId: m.lesson_id, title: m.title,
        filePath: m.file_path, fileName: m.file_name, mimeType: m.mime_type,
        sizeBytes: Number(m.size_bytes || 0),
        isPreview: !!m.is_preview,
        createdAt: m.created_at ? new Date(m.created_at).getTime() : null
      }));
    },

    async uploadMaterial({ classId, lessonId, title, file }) {
      const { data: session } = await client.auth.getSession();
      const uid = session?.session?.user?.id;
      if (!uid) throw fail("لازم تسجّل دخول الأول");
      const safeName = String(file.name || "file").replace(/[^\w.\-\u0600-\u06FF]+/g, "_").slice(-80);
      const path = `${classId}/${uid}/${Date.now()}-${safeName}`;
      const { error: upErr } = await client.storage.from("materials")
        .upload(path, file, { cacheControl: "3600", upsert: false, contentType: file.type || "application/octet-stream" });
      if (upErr) throw mapError(upErr);
      const { data, error } = await client.from("materials").insert({
        class_id: classId, lesson_id: lessonId || null, teacher_id: uid,
        title: title || file.name, file_path: path, file_name: file.name,
        mime_type: file.type || null, size_bytes: file.size || null
      }).select("id").single();
      if (error) throw mapError(error);
      return { id: data.id, path };
    },

    async materialUrl(path, seconds = 3600) {
      const { data, error } = await client.storage.from("materials").createSignedUrl(path, seconds);
      if (error) throw mapError(error);
      return data.signedUrl;
    },

    async deleteMaterial(id, path) {
      if (path) {
        const { error: rmErr } = await client.storage.from("materials").remove([path]);
        if (rmErr) console.warn("storage remove:", rmErr.message);
      }
      const { error } = await client.from("materials").delete().eq("id", id);
      if (error) throw mapError(error);
      return { id };
    },

    /* ------------------------------ الاختبارات ------------------------------ */
    async listExams(classId) {
      const { data, error } = await client.from("exams").select("*")
        .eq("class_id", classId).order("created_at", { ascending: false });
      if (error) throw mapError(error);
      const ids = (data || []).map((e) => e.id);
      let questions = [];
      if (ids.length) {
        const { data: qs } = await client.from("exam_questions").select("*").in("exam_id", ids);
        questions = qs || [];
      }
      return (data || []).map((e) => {
        const qs = questions.filter((q) => q.exam_id === e.id)
          .sort((a, b) => a.sort_order - b.sort_order);
        return {
          id: e.id, classId: e.class_id, title: e.title, description: e.description || "",
          opensAt: e.opens_at, closesAt: e.closes_at, durationMinutes: e.duration_minutes,
          isPublished: e.is_published,
          createdAt: e.created_at ? new Date(e.created_at).getTime() : null,
          questions: qs.map((q) => ({
            id: q.id, question: q.question, options: q.options || [],
            correctIndex: q.correct_index, points: Number(q.points)
          })),
          totalPoints: qs.reduce((s, q) => s + Number(q.points || 0), 0)
        };
      });
    },

    async createExam({ classId, title, description, opensAt, closesAt, durationMinutes, questions }) {
      const { data: session } = await client.auth.getSession();
      const uid = session?.session?.user?.id;
      if (!uid) throw fail("لازم تسجّل دخول الأول");
      const { data, error } = await client.from("exams").insert({
        class_id: classId, teacher_id: uid, title, description: description || null,
        opens_at: opensAt || null, closes_at: closesAt || null,
        duration_minutes: durationMinutes ? Number(durationMinutes) : null
      }).select("id").single();
      if (error) throw mapError(error);

      const rows = (questions || []).map((q, i) => ({
        exam_id: data.id, question: q.question, options: q.options,
        correct_index: Number(q.correctIndex || 0), points: Number(q.points || 1), sort_order: i
      }));
      if (rows.length) {
        const { error: qErr } = await client.from("exam_questions").insert(rows);
        if (qErr) throw mapError(qErr);
      }
      return { id: data.id };
    },

    async publishExam(examId, studentIds) {
      const { error } = await client.from("exams").update({ is_published: true }).eq("id", examId);
      if (error) throw mapError(error);
      if (studentIds && studentIds.length) {
        const rows = studentIds.map((sid) => ({ exam_id: examId, student_id: sid }));
        const { error: aErr } = await client.from("exam_assignments")
          .upsert(rows, { onConflict: "exam_id,student_id" });
        if (aErr) throw mapError(aErr);
      }
      return { examId, assigned: (studentIds || []).length };
    },

    async deleteExam(id) {
      const { error } = await client.from("exams").delete().eq("id", id);
      if (error) throw mapError(error);
      return { id };
    },

    /* ------------------------------ جدول الحصص ------------------------------ */
    async listClassSessions(classId) {
      const { data, error } = await client.from("class_sessions").select("*")
        .eq("class_id", classId).order("starts_at", { ascending: true });
      if (error) throw mapError(error);
      return (data || []).map((s) => ({
        id: s.id, classId: s.class_id, title: s.title, startsAt: s.starts_at, endsAt: s.ends_at,
        location: s.location || "", meetingUrl: s.meeting_url || "", status: s.status
      }));
    },

    async createSession({ classId, title, startsAt, endsAt, location, meetingUrl }) {
      const { data: session } = await client.auth.getSession();
      const uid = session?.session?.user?.id;
      if (!uid) throw fail("لازم تسجّل دخول الأول");
      const { data, error } = await client.from("class_sessions").insert({
        class_id: classId, teacher_id: uid, title, starts_at: startsAt,
        ends_at: endsAt || null, location: location || null, meeting_url: meetingUrl || null
      }).select("id").single();
      if (error) throw mapError(error);
      return { id: data.id };
    },

    async setSessionStatus(id, status) {
      const { error } = await client.from("class_sessions").update({ status }).eq("id", id);
      if (error) throw mapError(error);
      return { id, status };
    },

    async deleteSession(id) {
      const { error } = await client.from("class_sessions").delete().eq("id", id);
      if (error) throw mapError(error);
      return { id };
    },

    /* ------------------------------ الإشعارات ------------------------------ */
    async listNotifications(limit = 30) {
      const { data, error } = await client.from("notifications").select("*")
        .order("created_at", { ascending: false }).limit(limit);
      if (error) throw mapError(error);
      return (data || []).map((n) => ({
        id: n.id, classId: n.class_id, recipientId: n.recipient_id, senderId: n.sender_id,
        title: n.title, body: n.body || "", kind: n.kind,
        createdAt: n.created_at ? new Date(n.created_at).getTime() : null, readAt: n.read_at
      }));
    },

    async listStudentNotifications(limit = 30) {
      const { data, error } = await client.rpc("student_notifications_v12", { p_limit: limit });
      if (error?.code === "PGRST202" || error?.code === "42883") {
        // قبل تشغيل v12، رسائل الفصل تظهر لكن لا ندّعي أن قراءتها تُحفظ لكل طالب.
        return (await this.listNotifications(limit)).map((n) => ({ ...n, markable: !!n.recipientId }));
      }
      if (error) throw mapError(error);
      return (data || []).map((n) => ({ id: n.id, title: n.title, body: n.body || "", kind: n.kind,
        createdAt: n.at, readAt: n.readAt, markable: true }));
    },

    async createNotification({ classId, recipientId, title, body, kind }) {
      const { data: session } = await client.auth.getSession();
      const uid = session?.session?.user?.id;
      if (!uid) throw fail("لازم تسجّل دخول الأول");
      const { data, error } = await client.from("notifications").insert({
        class_id: classId || null, recipient_id: recipientId || null,
        sender_id: uid, title, body: body || null, kind: kind || "general"
      }).select("id").single();
      if (error) throw mapError(error);
      return { id: data.id };
    },

    /* ------------------------------ الدردشة ------------------------------ */
    async listClassMessages(classId, limit = 100) {
      const { data, error } = await client.from("messages").select("*")
        .eq("class_id", classId).is("recipient_id", null)
        .order("created_at", { ascending: true }).limit(limit);
      if (error) throw mapError(error);
      return (data || []).map((m) => ({
        id: m.id, classId: m.class_id, senderId: m.sender_id, recipientId: m.recipient_id,
        body: m.body, createdAt: m.created_at ? new Date(m.created_at).getTime() : null
      }));
    },

    async sendClassMessage(classId, body) {
      const { data: session } = await client.auth.getSession();
      const uid = session?.session?.user?.id;
      if (!uid) throw fail("لازم تسجّل دخول الأول");
      const { data, error } = await client.from("messages")
        .insert({ class_id: classId, sender_id: uid, body }).select("id").single();
      if (error) throw mapError(error);
      return { id: data.id };
    },

    async listDirectMessages(studentId, limit = 100) {
      const { data: session } = await client.auth.getSession();
      const uid = session?.session?.user?.id;
      if (!uid) return [];
      const get = (from, to) => client.from("messages").select("*")
        .eq("sender_id", from).eq("recipient_id", to).is("class_id", null)
        .order("created_at", { ascending: false }).limit(limit);
      const [sent, received] = await Promise.all([get(uid, studentId), get(studentId, uid)]);
      if (sent.error || received.error) throw mapError(sent.error || received.error);
      return [...(sent.data || []), ...(received.data || [])].map((m) => ({
        id: m.id, senderId: m.sender_id, recipientId: m.recipient_id, body: m.body,
        createdAt: m.created_at ? new Date(m.created_at).getTime() : null
      })).sort((a, b) => a.createdAt - b.createdAt).slice(-limit);
    },

    /* ==========================================================================
       المرحلة 3 — الطالب، ولي الأمر، أرباح المعلم، الجلسات
       ========================================================================== */

    /* ------------------------------ الطالب ------------------------------ */
    async studentClasses() {
      const { data, error } = await client.from("classes")
        .select("*").order("name");
      if (error) throw mapError(error);
      const teacherIds = [...new Set((data || []).map((c) => c.teacher_id))];
      let teachers = {};
      if (teacherIds.length) {
        const { data: t } = await client.from("profiles").select("id, full_name, specialization").in("id", teacherIds);
        (t || []).forEach((p) => { teachers[p.id] = p; });
      }
      return (data || []).map((c) => ({
        id: c.id, name: c.name, description: c.description || "", gradeLevel: c.grade_level || "",
        teacherId: c.teacher_id,
        teacherName: teachers[c.teacher_id]?.full_name || "",
        teacherSpecialization: teachers[c.teacher_id]?.specialization || "",
        isFree: c.is_free !== false,
        isActive: c.is_active !== false
      }));
    },

    /* دليل الفصول المتاحة للاشتراك — بدون رمز الفصل */
    async classDirectory() {
      const { data, error } = await client.rpc("list_class_directory");
      if (error) throw mapError(error);
      return (data || []).map((c) => ({
        id: c.id, name: c.name, gradeLevel: c.grade_level || "",
        teacherId: c.teacher_id, teacherName: c.teacher_name || "",
        isFree: !!c.is_free, isActive: !!c.is_active,
        membersCount: Number(c.members_count || 0), joined: !!c.joined,
        hasAccess: !!c.has_access
      }));
    },

    /* الانضمام برمز الفصل — القاعدة هي اللي بتحكم */
    async joinClassByCode(code) {
      const { data, error } = await client.rpc("join_class_by_code", { p_code: code });
      if (error) throw mapError(error);
      return data || {};
    },

    async myClassCodes() {
      const { data, error } = await client.rpc("my_class_codes");
      if (error) throw mapError(error);
      const map = {};
      (data || []).forEach((r) => { map[r.class_id] = r.code; });
      return map;
    },

    async listAssignments(classId) {
      const { data, error } = await client.from("assignments").select("*")
        .eq("class_id", classId).order("created_at", { ascending: false });
      if (error) throw mapError(error);
      const ids = (data || []).map((a) => a.id);
      let mine = [];
      if (ids.length) {
        const { data: subs } = await client.from("assignment_submissions").select("*").in("assignment_id", ids);
        mine = subs || [];
      }
      const byId = {};
      mine.forEach((s) => { byId[s.assignment_id] = s; });
      return (data || []).map((a) => ({
        id: a.id, classId: a.class_id, lessonId: a.lesson_id, title: a.title,
        description: a.description || "", dueAt: a.due_at, maxScore: Number(a.max_score),
        createdAt: a.created_at ? new Date(a.created_at).getTime() : null,
        mySubmission: byId[a.id] ? {
          body: byId[a.id].body || "", score: byId[a.id].score, feedback: byId[a.id].feedback || "",
          submittedAt: byId[a.id].submitted_at, filePath: byId[a.id].file_path, fileName: byId[a.id].file_name,
          status: byId[a.id].status
        } : null
      }));
    },

    async submitAssignment({ assignmentId, classId, body, file }) {
      const { data: session } = await client.auth.getSession();
      const uid = session?.session?.user?.id;
      if (!uid) throw fail("لازم تسجّل دخول الأول");
      let path = null, name = null;
      if (file) {
        const safe = String(file.name || "file").replace(/[^\w.\-\u0600-\u06FF]+/g, "_").slice(-80);
        path = `${classId}/${uid}/${Date.now()}-${safe}`;
        name = file.name;
        const { error: upErr } = await client.storage.from("submissions")
          .upload(path, file, { upsert: true, contentType: file.type || "application/octet-stream" });
        if (upErr) throw mapError(upErr);
      }
      const { error } = await client.from("assignment_submissions").upsert({
        assignment_id: assignmentId, student_id: uid, body: body || null,
        file_path: path, file_name: name, submitted_at: new Date().toISOString(), status: "submitted"
      }, { onConflict: "assignment_id,student_id" });
      if (error) throw mapError(error);
      return { assignmentId };
    },

    async listMyExams() {
      const { data, error } = await client.from("exams").select("*")
        .eq("is_published", true).order("created_at", { ascending: false });
      if (error) throw mapError(error);
      const ids = (data || []).map((e) => e.id);
      let questions = [], attempts = [];
      if (ids.length) {
        const [{ data: q }, { data: at }] = await Promise.all([
          client.from("exam_questions").select("*").in("exam_id", ids),
          client.from("exam_attempts").select("*").in("exam_id", ids)
        ]);
        questions = q || []; attempts = at || [];
      }
      return (data || []).map((e) => {
        const qs = questions.filter((q) => q.exam_id === e.id).sort((a, b) => a.sort_order - b.sort_order);
        const at = attempts.find((a) => a.exam_id === e.id) || null;
        return {
          id: e.id, classId: e.class_id, title: e.title, description: e.description || "",
          opensAt: e.opens_at, closesAt: e.closes_at, durationMinutes: e.duration_minutes,
          questions: qs.map((q) => ({
            id: q.id, question: q.question, options: q.options || [], points: Number(q.points)
          })),
          totalPoints: qs.reduce((s, q) => s + Number(q.points || 0), 0),
          attempt: at ? {
            score: Number(at.score), totalPoints: Number(at.total_points),
            submittedAt: at.submitted_at, answers: at.answers || {}
          } : null
        };
      });
    },

    async submitExam(examId, answers) {
      const { data, error } = await client.rpc("submit_exam", { p_exam_id: examId, p_answers: answers });
      if (error) throw mapError(error);
      return { score: Number(data) };
    },

    /* ------------------------------ ولي الأمر ------------------------------ */
    async requestParentLink(identifier) {
      const { data, error } = await client.rpc("request_parent_link", { p_identifier: identifier });
      if (error) throw mapError(error);
      const row = Array.isArray(data) ? data[0] : data;
      if (!row) throw fail("مفيش طالب بالاسم ده");
      return { studentId: row.student_id, fullName: row.full_name, status: row.status };
    },

    async myChildren() {
      const { data: session } = await client.auth.getSession();
      const uid = session?.session?.user?.id;
      if (!uid) return [];
      const { data, error } = await client.from("parent_links").select("*").eq("parent_id", uid);
      if (error) throw mapError(error);
      const ids = (data || []).map((l) => l.student_id);
      if (!ids.length) return [];
      const { data: kids } = await client.from("profiles")
        .select("id, full_name, username, email, grade_level:specialization").in("id", ids);
      const byId = {};
      (kids || []).forEach((k) => { byId[k.id] = k; });
      return (data || []).map((l) => ({
        studentId: l.student_id, status: l.status,
        requestedAt: l.requested_at ? new Date(l.requested_at).getTime() : null,
        fullName: byId[l.student_id]?.full_name || "",
        username: byId[l.student_id]?.username || "",
        email: byId[l.student_id]?.email || ""
      }));
    },

    async pendingParentRequests() {
      const { data: session } = await client.auth.getSession();
      const uid = session?.session?.user?.id;
      if (!uid) return [];
      const { data, error } = await client.from("parent_links")
        .select("parent_id, requested_at, status").eq("student_id", uid).eq("status", "pending");
      if (error) throw mapError(error);
      return (data || []).map((l) => ({
        parentId: l.parent_id,
        requestedAt: l.requested_at ? new Date(l.requested_at).getTime() : null
      }));
    },

    async approveParentLink(parentId, approve = true) {
      const { data: session } = await client.auth.getSession();
      const uid = session?.session?.user?.id;
      if (!uid) throw fail("لازم تسجّل دخول الأول");
      if (approve) {
        const { error } = await client.from("parent_links")
          .update({ status: "approved", approved_at: new Date().toISOString() })
          .eq("student_id", uid).eq("parent_id", parentId);
        if (error) throw mapError(error);
      } else {
        const { error } = await client.from("parent_links")
          .delete().eq("student_id", uid).eq("parent_id", parentId);
        if (error) throw mapError(error);
      }
      return { parentId, approve };
    },

    /* ---------------------- طلبات الانضمام للفصول ---------------------- */
    // قايمة المعلمين وفصولهم المتاحة للطالب (دالة في القاعدة بترجّع بيانات محدودة)
    async listTeachersForStudent() {
      const { data, error } = await client.rpc("list_teachers_for_student");
      if (error) throw mapError(error);
      return (data || []).map((t) => ({
        teacherId: t.teacher_uid,
        teacherName: t.teacher_name || "",
        specialization: t.teacher_spec || "",
        classesCount: Number(t.active_classes || 0),
        studentsCount: Number(t.total_students || 0),
        classes: (t.class_list || []).map((c) => ({
          id: c.id,
          name: c.name,
          gradeLevel: c.gradeLevel || "",
          studentsCount: Number(c.studentsCount || 0),
          joined: !!c.joined,
          requestStatus: c.requestStatus || null
        }))
      }));
    },

    async requestClassJoin(classId, message) {
      const { data, error } = await client.rpc("request_class_join", {
        p_class_id: classId, p_message: message || null
      });
      if (error) throw mapError(error);
      return data;
    },

    async cancelJoinRequest(id) {
      const { error } = await client.from("join_requests").delete().eq("id", id);
      if (error) throw mapError(error);
      return { id };
    },

    // للمعلم: كل طلبات فصوله (أو طلبات فصل واحد لو اتبعت classId)
    async teacherJoinRequests(classId) {
      const { data, error } = await client.rpc("list_join_requests", { p_class_id: classId || null });
      if (error) throw mapError(error);
      return (data || []).map((r) => ({
        id: r.req_id,
        classId: r.req_class_id,
        className: r.req_class_name || "",
        studentId: r.req_student_id,
        studentName: r.req_student || "",
        username: r.req_username || "",
        email: r.req_email || "",
        status: r.req_status,
        message: r.req_message || "",
        createdAt: r.req_created_at ? new Date(r.req_created_at).getTime() : null,
        decidedAt: r.req_decided_at ? new Date(r.req_decided_at).getTime() : null
      }));
    },

    async decideJoinRequest(id, approve = true) {
      const { data, error } = await client.rpc("decide_join_request", {
        p_request_id: id, p_approve: !!approve
      });
      if (error) throw mapError(error);
      return data;
    },

    /* ---------------------- المرحلة 4: اشتراكات ودفع وشات ---------------------- */
    async teacherProfile(teacherId) {
      const { data, error } = await client.rpc("teacher_public_profile", { p_teacher: teacherId });
      if (error) throw mapError(error);
      return data || null;
    },

    async saveTeacherProfile(p) {
      const { data, error } = await client.rpc("save_teacher_profile", {
        p_headline: p.headline || null,
        p_about: p.about || null,
        p_subjects: p.subjects || null,
        p_experience: p.experience === "" || p.experience === undefined || p.experience === null ? null : Number(p.experience),
        p_content_price: Number(p.contentPrice || 0),
        p_content_days: Number(p.contentDays || 30),
        p_session_price: Number(p.sessionPrice || 0),
        p_payment_note: p.paymentNote || null,
        p_is_public: p.isPublic !== false
      });
      if (error) throw mapError(error);
      return data;
    },

    async teacherDirectory() {
      const { data, error } = await client.rpc("student_teacher_directory");
      if (error) throw mapError(error);
      return (data || []).map((t) => ({
        teacherId: t.teacher_uid,
        teacherName: t.teacher_name || "",
        specialization: t.teacher_spec || "",
        headline: t.headline || "",
        contentPrice: Number(t.content_price || 0),
        contentDays: Number(t.content_days || 30),
        sessionPrice: Number(t.session_price || 0),
        classesCount: Number(t.active_classes || 0),
        studentsCount: Number(t.total_students || 0),
        subStatus: t.sub_status || null,
        classes: (t.class_list || []).map((c) => ({
          id: c.id, name: c.name, gradeLevel: c.gradeLevel || "",
          studentsCount: Number(c.studentsCount || 0), joined: !!c.joined,
          requestStatus: c.requestStatus || null
        }))
      }));
    },

    async requestSubscription(teacherId, kind = "content", note) {
      const { data, error } = await client.rpc("request_subscription", {
        p_teacher: teacherId, p_kind: kind, p_note: note || null
      });
      if (error) throw mapError(error);
      return data;
    },

    async decideSubscriptionRequest(id, approve = true, note, durationMinutes, startsAt) {
      const { data, error } = await client.rpc("decide_subscription_request", {
        p_request: id,
        p_approve: !!approve,
        p_note: note || null,
        p_duration_minutes: durationMinutes ? Number(durationMinutes) : null,
        p_starts_at: startsAt || null
      });
      if (error) throw mapError(error);
      return data;
    },

    async cancelSubscription(id, reason) {
      const { data, error } = await client.rpc("cancel_subscription", {
        p_sub: id, p_reason: reason || null
      });
      if (error) throw mapError(error);
      return data;
    },

    async cancelSession(id) {
      const { data, error } = await client.rpc("cancel_session", { p_sub: id });
      if (error) throw mapError(error);
      return data;
    },

    async myCredits() {
      const { data, error } = await client.rpc("my_credits");
      if (error) throw mapError(error);
      return data || { balance: 0, entries: [] };
    },

    async submitPayment({ requestId, teacherId, amount, reference, proofFile, note }) {
      const { data: session } = await client.auth.getSession();
      const uid = session?.session?.user?.id;
      if (!uid) throw fail("لازم تسجّل دخول الأول");
      if (!proofFile) throw fail("ارفع صورة التحويل الأول");
      const safe = String(proofFile.name || "proof").replace(/[^\w.\-\u0600-\u06FF]+/g, "_").slice(-80);
      const path = `${uid}/${teacherId}/${Date.now()}-${safe}`;
      const { error: upErr } = await client.storage.from("payments")
        .upload(path, proofFile, { upsert: false, contentType: proofFile.type || "application/octet-stream" });
      if (upErr) throw mapError(upErr);
      const { data, error } = await client.rpc("submit_payment", {
        p_request: requestId,
        p_amount: amount === "" || amount === undefined || amount === null ? null : Number(amount),
        p_reference: reference || null,
        p_proof_path: path,
        p_note: note || null
      });
      if (error) throw mapError(error);
      return data;
    },

    async confirmPayment(id, approve = true, note) {
      const { data, error } = await client.rpc("confirm_payment", {
        p_payment: id, p_approve: !!approve, p_note: note || null
      });
      if (error) throw mapError(error);
      return data;
    },

    async mySubscriptions() {
      const { data, error } = await client.rpc("my_teacher_subscriptions");
      if (error) throw mapError(error);
      return data || [];
    },

    async myClassMemberships() {
      const { data, error } = await client.rpc("my_class_memberships");
      if (error) throw mapError(error);
      return data || { member: [], requests: [] };
    },

    async teacherSubscriptionBoard() {
      const { data, error } = await client.rpc("teacher_subscription_board");
      if (error) throw mapError(error);
      return data || { requests: [], payments: [], subscribers: [], revenue: {} };
    },

    async allPayments() {
      const { data, error } = await client.rpc("all_payments");
      if (error) throw mapError(error);
      return data || [];
    },

    async paymentProofUrl(path, seconds = 3600) {
      if (!path) return "";
      const { data, error } = await client.storage.from("payments").createSignedUrl(path, seconds);
      if (error) throw mapError(error);
      return data.signedUrl;
    },

    // محادثة مباشرة بين المستخدم الحالي وطرف تاني (الطالب والمعلم)
    async chatThread(otherId, limit = 200) {
      const { data: session } = await client.auth.getSession();
      const me = session?.session?.user?.id;
      if (!me) return [];
      const { data, error } = await client.from("messages").select("*")
        .or(`and(sender_id.eq.${me},recipient_id.eq.${otherId}),and(sender_id.eq.${otherId},recipient_id.eq.${me})`)
        .order("created_at", { ascending: true }).limit(limit);
      if (error) throw mapError(error);
      return (data || []).map((m) => ({
        id: m.id, senderId: m.sender_id, recipientId: m.recipient_id, body: m.body,
        createdAt: m.created_at ? new Date(m.created_at).getTime() : null
      }));
    },

    async sendChatMessage(otherId, body) {
      const { data: session } = await client.auth.getSession();
      const me = session?.session?.user?.id;
      if (!me) throw fail("لازم تسجّل دخول الأول");
      const { data, error } = await client.from("messages")
        .insert({ sender_id: me, recipient_id: otherId, body }).select("id").single();
      if (error) throw mapError(error);
      return { id: data.id };
    },

    /* ---------------- المرحلة 13: الألعاب ---------------- */
    async classGames(classId) {
      const { data, error } = await client.rpc("class_games", { p_class: classId });
      if (error) throw mapError(error);
      return data || { isTeacher: false, games: [] };
    },
    async saveGame(payload) {
      const { data, error } = await client.rpc("save_game", {
        p_class: payload.classId,
        p_id: payload.id || null,
        p_kind: payload.kind,
        p_title: payload.title,
        p_data: payload.data || {},
        p_publish: !!payload.publish
      });
      if (error) throw mapError(error);
      return data;
    },
    async deleteGame(id) {
      const { data, error } = await client.rpc("delete_game", { p_id: id });
      if (error) throw mapError(error);
      return data;
    },
    async submitGameAnswers(gameId, answers) {
      const { data, error } = await client.rpc("submit_game_answers", {
        p_game: gameId,
        p_answers: answers || []
      });
      if (error) throw mapError(error);
      return data;
    },
    async gameResults(gameId) {
      const { data, error } = await client.rpc("game_results_board", { p_game: gameId });
      if (error) throw mapError(error);
      return data || { plays: 0, students: 0, average: null, rows: [] };
    },

    /* ---------------- المرحلة 12: الاستوديو (سلايدات) ---------------- */
    async classDecks(classId) {
      const { data, error } = await client.rpc("class_decks", { p_class: classId });
      if (error) throw mapError(error);
      return data || { isTeacher: false, decks: [] };
    },
    async saveSlideDeck(payload) {
      const { data, error } = await client.rpc("save_slide_deck", {
        p_class: payload.classId,
        p_id: payload.id || null,
        p_title: payload.title,
        p_template: payload.template || "lesson",
        p_slides: payload.slides || [],
        p_publish: !!payload.publish
      });
      if (error) throw mapError(error);
      return data;
    },
    async deleteSlideDeck(id) {
      const { data, error } = await client.rpc("delete_slide_deck", { p_id: id });
      if (error) throw mapError(error);
      return data;
    },

    /* ---------------- المرحلة 11: الحضور + تصحيح الواجبات ---------------- */
    async markAttendance(classId, date, rows) {
      const { data, error } = await client.rpc("mark_attendance", {
        p_class: classId,
        p_date: date || null,
        p_rows: rows || []
      });
      if (error) throw mapError(error);
      return data;
    },
    async classAttendance(classId, date) {
      const { data, error } = await client.rpc("class_attendance", {
        p_class: classId,
        p_date: date || null
      });
      if (error) throw mapError(error);
      return data || { date, students: [] };
    },
    async attendanceReport(classId) {
      const { data, error } = await client.rpc("attendance_report", { p_class: classId });
      if (error) throw mapError(error);
      return data || [];
    },
    async studentAttendance(studentId) {
      const { data, error } = await client.rpc("student_attendance", { p_student: studentId || null });
      if (error) throw mapError(error);
      return data || { summary: null, recent: [] };
    },
    async classAssignments(classId) {
      const { data, error } = await client.rpc("class_assignments", { p_class: classId });
      if (error) throw mapError(error);
      return data || [];
    },
    async saveAssignment(payload) {
      const { data, error } = await client.rpc("save_assignment", {
        p_class: payload.classId,
        p_id: payload.id || null,
        p_title: payload.title,
        p_description: payload.description || null,
        p_due: payload.dueAt || null,
        p_max: payload.maxScore === undefined || payload.maxScore === null ? null : Number(payload.maxScore)
      });
      if (error) throw mapError(error);
      return data;
    },
    async assignmentSubmissions(assignmentId) {
      const { data, error } = await client.rpc("assignment_submissions_board", { p_assignment: assignmentId });
      if (error) throw mapError(error);
      return data || { submissions: [], maxScore: 10 };
    },
    async gradeSubmission(assignmentId, studentId, score, feedback) {
      const { data, error } = await client.rpc("grade_submission", {
        p_assignment: assignmentId,
        p_student: studentId,
        p_score: score === null || score === undefined ? null : Number(score),
        p_feedback: feedback || null
      });
      if (error) throw mapError(error);
      return data;
    },

    /* ---------------- المرحلة 10: دردشة لحظية + أصدقاء + إشعارات ---------------- */
    async myFriends() {
      const { data, error } = await client.rpc("my_friends");
      if (error) throw mapError(error);
      return data || { friends: [], incoming: [], outgoing: [] };
    },
    /* v14: قايمة معلمين المنصة — للمعلم بس */
    async listPlatformTeachers(query) {
      const { data, error } = await client.rpc("list_platform_teachers", { p_query: query || null });
      if (error) throw mapError(error);
      return Array.isArray(data) ? data : [];
    },
    async addFriend(query) {
      const { data, error } = await client.rpc("add_friend", { p_query: query });
      if (error) throw mapError(error);
      return data;
    },
    async decideFriendRequest(id, accept) {
      const { data, error } = await client.rpc("decide_friend_request", { p_id: id, p_accept: !!accept });
      if (error) throw mapError(error);
      return data;
    },
    async openThread(otherId) {
      const { data, error } = await client.rpc("open_thread", { p_other: otherId });
      if (error) throw mapError(error);
      return data;
    },
    async myThreads() {
      const { data, error } = await client.rpc("my_threads");
      if (error) throw mapError(error);
      return data || [];
    },
    async threadMessages(threadId) {
      const { data, error } = await client.rpc("thread_messages", { p_thread: threadId });
      if (error) throw mapError(error);
      return data || [];
    },
    async sendDirectMessage(threadId, body) {
      const { data, error } = await client.rpc("send_chat_message", { p_thread: threadId, p_body: body });
      if (error) throw mapError(error);
      return data;
    },
    async setTyping(threadId) {
      const { error } = await client.rpc("set_typing", { p_thread: threadId });
      if (error) return null;
      return true;
    },
    async threadTyping(threadId) {
      const { data, error } = await client.rpc("thread_typing", { p_thread: threadId });
      if (error) return [];
      return data || [];
    },
    async inboxCounts() {
      const { data, error } = await client.rpc("inbox_counts");
      if (error) return { notifications: 0, messages: 0 };
      return data || { notifications: 0, messages: 0 };
    },
    async notificationsFeed(limit = 20) {
      const { data, error } = await client.rpc("notifications_feed", { p_limit: limit });
      if (error) throw mapError(error);
      return data || [];
    },
    async markNotificationRead(id) {
      const { error } = await client.rpc("mark_notification_read", { p_id: id });
      if (error) throw mapError(error);
      return true;
    },
    async markAllNotificationsRead() {
      const { data, error } = await client.rpc("mark_all_notifications_read");
      if (error) throw mapError(error);
      return data;
    },
    subscribeInbox({ onMessage, onTyping, onNotification } = {}) {
      const ch = client.channel(`inbox-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`)
        .on("postgres_changes", { event: "INSERT", schema: "public", table: "chat_messages" }, (p) => onMessage && onMessage(p.new))
        .on("postgres_changes", { event: "*", schema: "public", table: "chat_typing" }, (p) => onTyping && onTyping(p.new))
        .on("postgres_changes", { event: "INSERT", schema: "public", table: "notifications" }, (p) => onNotification && onNotification(p.new))
        .subscribe();
      return () => { try { client.removeChannel(ch); } catch (e) {} };
    },

    async setLessonPreview(id, isPreview) {
      const { error } = await client.from("lessons").update({ is_preview: !!isPreview }).eq("id", id);
      if (error) throw mapError(error);
      return { id, isPreview: !!isPreview };
    },

    async setMaterialPreview(id, isPreview) {
      const { error } = await client.from("materials").update({ is_preview: !!isPreview }).eq("id", id);
      if (error) throw mapError(error);
      return { id, isPreview: !!isPreview };
    },

    /* ---------------------- المرحلة 5: عمولة المنصة ---------------------- */
    async managerCommissionBoard() {
      const { data, error } = await client.rpc("manager_commission_board");
      if (error) throw mapError(error);
      return data || { pct: 20, wallet: "", totals: {}, teachers: [], pending: [], payouts: [] };
    },

    async setPlatformCommissionPct(pct) {
      const { data, error } = await client.rpc("set_platform_commission_pct", { p_pct: Number(pct) });
      if (error) throw mapError(error);
      return Number(data);
    },

    async recordTeacherPayout(teacherId, note) {
      const { data, error } = await client.rpc("record_teacher_payout", {
        p_teacher: teacherId, p_note: note || null
      });
      if (error) throw mapError(error);
      return Number(data);
    },

    async teacherCommissionSummary() {
      const { data, error } = await client.rpc("teacher_commission_summary");
      if (error) throw mapError(error);
      return data || { total: 0, share: 0, platform: 0, paidOut: 0, due: 0, payments: [], payouts: [] };
    },

    async studentProfile(studentId) {
      const { data, error } = await client.rpc("student_profile", { p_student: studentId });
      if (error) throw mapError(error);
      return data || null;
    },

    /* ---------------------- المرحلة 6: السحب والكورسات ---------------------- */
    async teacherWithdrawals() {
      const { data, error } = await client.rpc("teacher_withdrawals");
      if (error) throw mapError(error);
      return data || { available: 0, requests: [] };
    },

    async requestWithdrawal(amount, wallet) {
      const { data, error } = await client.rpc("request_withdrawal", {
        p_amount: Number(amount), p_wallet: String(wallet || "")
      });
      if (error) throw mapError(error);
      return data;
    },

    async managerWithdrawalsBoard() {
      const { data, error } = await client.rpc("manager_withdrawals_board");
      if (error) throw mapError(error);
      return data || { pending: [], history: [] };
    },

    async decideWithdrawal(id, approve = true, reference) {
      const { data, error } = await client.rpc("decide_withdrawal", {
        p_id: id, p_approve: !!approve, p_reference: reference || null
      });
      if (error) throw mapError(error);
      return data;
    },

    async teacherCourses() {
      const { data, error } = await client.rpc("teacher_courses");
      if (error) throw mapError(error);
      return Array.isArray(data) ? data : [];
    },

    async saveCourse(course) {
      const { data, error } = await client.rpc("save_course", {
        p_id: course.id || null,
        p_title: course.title || null,
        p_description: course.description || null,
        p_price: Number(course.price || 0),
        p_published: !!course.published,
        p_cover_path: course.coverPath || null
      });
      if (error) throw mapError(error);
      return data;
    },

    async deleteCourse(id) {
      const { data, error } = await client.rpc("delete_course", { p_id: id });
      if (error) throw mapError(error);
      return data;
    },

    async saveCourseLesson(lesson) {
      const { data, error } = await client.rpc("save_course_lesson", {
        p_id: lesson.id || null,
        p_course: lesson.courseId || null,
        p_title: lesson.title || null,
        p_content: lesson.content || null,
        p_order: Number(lesson.order || 0),
        p_video_path: lesson.videoPath || null,
        p_is_preview: !!lesson.isPreview
      });
      if (error) throw mapError(error);
      return data;
    },

    async deleteCourseLesson(id) {
      const { data, error } = await client.rpc("delete_course_lesson", { p_id: id });
      if (error) throw mapError(error);
      return data;
    },

    async uploadCourseVideo(courseId, file) {
      const { data: session } = await client.auth.getSession();
      const uid = session?.session?.user?.id;
      if (!uid) throw fail("لازم تسجّل دخول الأول");
      if (!file) throw fail("اختار ملف الفيديو الأول");
      const limit = 100 * 1024 * 1024;
      if (file.size > limit) throw fail("حجم الفيديو أكبر من 100 ميجا — اضغط الفيديو أو قسّمه لدروس أصغر");
      const safe = String(file.name || "video.mp4").replace(/[^\w.\-]+/g, "_").slice(-60);
      const path = `${courseId}/${uid}/${Date.now()}-${safe}`;
      const { error } = await client.storage.from("courses")
        .upload(path, file, { upsert: false, contentType: file.type || "video/mp4" });
      if (error) throw mapError(error);
      return path;
    },

    async lessonVideoUrl(path) {
      if (!path) return null;
      const { data, error } = await client.storage.from("courses").createSignedUrl(path, 3600);
      if (error) throw mapError(error);
      return data?.signedUrl || null;
    },

    /* ------------------------------ السبورة ------------------------------ */
    async whiteboardPages(classId) {
      const { data, error } = await client.rpc("whiteboard_pages", { p_class: classId });
      if (error) throw mapError(error);
      return data || { isTeacher: false, pages: [] };
    },
    async saveWhiteboardPage(classId, pageNo, title, data, imagePath) {
      const { data: res, error } = await client.rpc("save_whiteboard_page", {
        p_class: classId,
        p_page_no: Number(pageNo) || 1,
        p_title: title || null,
        p_data: data || {},
        p_image_path: imagePath || null
      });
      if (error) throw mapError(error);
      return res;
    },
    async deleteWhiteboardPage(pageId) {
      const { data, error } = await client.rpc("delete_whiteboard_page", { p_id: pageId });
      if (error) throw mapError(error);
      return data;
    },
    async uploadWhiteboardImage(classId, pageNo, blob) {
      const { data: session } = await client.auth.getSession();
      const uid = session?.session?.user?.id;
      if (!uid) throw fail("لازم تسجّل دخول الأول");
      if (!blob) throw fail("مفيش صورة تتحفظ");
      const path = `${classId}/${uid}/page-${Number(pageNo) || 1}-${Date.now()}.png`;
      const { error } = await client.storage.from("whiteboards")
        .upload(path, blob, { upsert: false, contentType: "image/png" });
      if (error) throw mapError(error);
      return path;
    },
    async whiteboardImageUrl(path) {
      if (!path) return null;
      const { data, error } = await client.storage.from("whiteboards").createSignedUrl(path, 3600);
      if (error) throw mapError(error);
      return data?.signedUrl || null;
    },

    /* ------------------------------ البث المباشر ------------------------------ */
    async startLiveSession(classId) {
      const { data, error } = await client.rpc("start_live_session", { p_class: classId });
      if (error) throw mapError(error);
      return data;
    },
    async endLiveSession(sessionId) {
      const { data, error } = await client.rpc("end_live_session", { p_session: sessionId });
      if (error) throw mapError(error);
      return data;
    },
    async liveSessionStatus(classId) {
      const { data, error } = await client.rpc("live_session_status", { p_class: classId });
      if (error) throw mapError(error);
      return data;
    },
    async joinLiveSession(classId, code) {
      const { data, error } = await client.rpc("join_live_session", { p_class: classId, p_code: code });
      if (error) throw mapError(error);
      return data;
    },
    async liveSessionAttendance(sessionId) {
      const { data, error } = await client.rpc("live_session_attendance", { p_session: sessionId });
      if (error) throw mapError(error);
      return data || [];
    },

    async markLessonProgress(lessonId, seconds, completed) {
      const { data, error } = await client.rpc("mark_lesson_progress", {
        p_lesson: lessonId,
        p_seconds: seconds === undefined || seconds === null ? null : Number(seconds),
        p_completed: !!completed
      });
      if (error) throw mapError(error);
      return data;
    },

    async storeCourses() {
      const { data, error } = await client.rpc("store_courses");
      if (error) throw mapError(error);
      return Array.isArray(data) ? data : [];
    },

    async courseDetails(id) {
      const { data, error } = await client.rpc("course_details", { p_course: id });
      if (error) throw mapError(error);
      return data || null;
    },

    async buyCourse(id, payload = {}) {
      let proofPath = payload.proofPath || null;
      if (payload.proofFile) {
        const { data: session } = await client.auth.getSession();
        const uid = session?.session?.user?.id;
        if (!uid) throw fail("لازم تسجّل دخول الأول");
        const safe = String(payload.proofFile.name || "proof").replace(/[^\w.\-\u0600-\u06FF]+/g, "_").slice(-80);
        const path = `${uid}/course-${id}/${Date.now()}-${safe}`;
        const { error: upErr } = await client.storage.from("payments")
          .upload(path, payload.proofFile, { upsert: false, contentType: payload.proofFile.type || "application/octet-stream" });
        if (upErr) throw mapError(upErr);
        proofPath = path;
      }
      const { data, error } = await client.rpc("buy_course", {
        p_course: id,
        p_reference: payload.reference || null,
        p_proof_path: proofPath,
        p_note: payload.note || null
      });
      if (error) throw mapError(error);
      return data;
    },

    async managerCoursesBoard() {
      const { data, error } = await client.rpc("manager_courses_board");
      if (error) throw mapError(error);
      return data || { courses: [], pending: [] };
    },

    async walletSummary() {
      const { data, error } = await client.rpc("wallet_summary");
      if (error) throw mapError(error);
      return data || { role: "other" };
    },

    async walletLedger(filter) {
      const { data, error } = await client.rpc("wallet_ledger", { p_filter: filter || "all" });
      if (error) throw mapError(error);
      return Array.isArray(data) ? data : [];
    },

    async childProgress(studentId) {
      const [{ data: attempts }, { data: subs }, { data: exams }] = await Promise.all([
        client.from("exam_attempts").select("*").eq("student_id", studentId),
        client.from("assignment_submissions").select("*").eq("student_id", studentId),
        client.from("exams").select("id, title, total:exam_questions(points)")
      ]);
      const examTitles = {};
      (exams || []).forEach((e) => { examTitles[e.id] = e.title; });
      return {
        exams: (attempts || []).map((a) => ({
          title: examTitles[a.exam_id] || "اختبار", score: Number(a.score),
          totalPoints: Number(a.total_points), submittedAt: a.submitted_at
        })),
        assignments: (subs || []).map((s) => ({
          title: s.assignment_id, score: s.score === null ? null : Number(s.score),
          status: s.status, submittedAt: s.submitted_at, feedback: s.feedback || ""
        }))
      };
    },

    /* ------------------------------ أرباح المعلم ------------------------------ */
    async teacherEarnings() {
      const { data, error } = await client.rpc("teacher_earnings");
      if (error) throw mapError(error);
      const r = Array.isArray(data) ? data[0] : data;
      return {
        studentsCount: Number(r?.students_count || 0),
        payingStudents: Number(r?.paying_students || 0),
        totalPaid: Number(r?.total_paid || 0),
        teacherShare: Number(r?.teacher_share || 0),
        platformShare: Number(r?.platform_share || 0),
        commissionMode: r?.commission_mode || "none",
        teacherPct: Number(r?.teacher_pct || 0)
      };
    },

    /* ------------------------------ سجل الجلسات ------------------------------ */
    async recordSession(deviceLabel) {
      const { data: session } = await client.auth.getSession();
      const uid = session?.session?.user?.id;
      if (!uid) return null;
      const { data, error } = await client.from("login_sessions")
        .insert({ user_id: uid, device: deviceLabel, user_agent: navigator.userAgent.slice(0, 300) })
        .select("id").single();
      if (error) { console.warn("session log:", error.message); return null; }
      return { id: data.id };
    },

    async listSessions(classId) {
      return classId ? this.listClassSessions(classId) : this.listLoginSessions();
    },

    async listLoginSessions() {
      const { data: session } = await client.auth.getSession();
      const uid = session?.session?.user?.id;
      if (!uid) return [];
      const { data, error } = await client.from("login_sessions").select("*")
        .eq("user_id", uid).order("created_at", { ascending: false }).limit(50);
      if (error) throw mapError(error);
      return (data || []).map((s) => ({
        id: s.id, device: s.device || "", userAgent: s.user_agent || "",
        createdAt: s.created_at ? new Date(s.created_at).getTime() : null,
        revokedAt: s.revoked_at ? new Date(s.revoked_at).getTime() : null
      }));
    },

    async revokeSession(id) {
      const { error } = await client.from("login_sessions")
        .update({ revoked_at: new Date().toISOString() }).eq("id", id);
      if (error) throw mapError(error);
      return { id };
    },

    async clearOldSessions() {
      const { data: session } = await client.auth.getSession();
      const uid = session?.session?.user?.id;
      if (!uid) return { deleted: 0 };
      const cutoff = new Date(Date.now() - 30 * 86400000).toISOString();
      const { data, error } = await client.from("login_sessions")
        .delete().eq("user_id", uid).lt("created_at", cutoff).select("id");
      if (error) throw mapError(error);
      return { deleted: (data || []).length };
    },

    /* ------------------------------ الدعم الفني ------------------------------ */
    async createTicket({ subject, category, message }) {
      const { data: session } = await client.auth.getSession();
      const uid = session?.session?.user?.id;
      if (!uid) throw fail("لازم تسجّل دخول الأول");
      const { data, error } = await client
        .from("support_tickets")
        .insert({ user_id: uid, subject, category: category || "عام", message })
        .select("id")
        .single();
      if (error) throw mapError(error);
      return { id: data.id };
    }
  };
}
