/* ============================================================
   db.js  —  BME Supabase Data Layer
   Uses Supabase JS client with Auth sessions.
   Project: bme-system  (eu-central-1)
   ============================================================ */

const SUPABASE_URL = "https://eyglitqkxwdkutsteojh.supabase.co";
const SUPABASE_KEY = "sb_publishable__AODSxzRQ3IfE4-fHoobzg_kVJC_WnK";

/* ── Load Supabase JS client (loaded via CDN in each HTML page) ── */
let _supabase = null;
function getClient() {
  if (!_supabase) {
    if (typeof supabase !== "undefined" && supabase.createClient) {
      _supabase = supabase.createClient(SUPABASE_URL, SUPABASE_KEY, {
        auth: {
          persistSession: true,
          autoRefreshToken: true,
          detectSessionInUrl: false,
          storage: sessionStorage,         // session dies when tab closes
        }
      });
    } else {
      throw new Error("Supabase JS client not loaded. Add the CDN script to your HTML.");
    }
  }
  return _supabase;
}

/* ── Auth helpers ── */
const BME_AUTH = {
  /** Sign in with email + password — returns { session, user, bmeProfile } */
  async signIn(email, password) {
    const client = getClient();
    const { data, error } = await client.auth.signInWithPassword({ email, password });
    if (error) throw new Error(error.message);
    // Fetch BME profile (role, hospital, technician, department)
    const { data: profile, error: pErr } = await client
      .from("bme_users")
      .select("*")
      .eq("id", data.user.id)
      .single();
    if (pErr) throw new Error("Profile not found: " + pErr.message);
    return { session: data.session, user: data.user, bmeProfile: profile };
  },

  /** Sign out */
  async signOut() {
    const client = getClient();
    await client.auth.signOut();
    sessionStorage.clear();
  },

  /** Get current session (null if not logged in) */
  async getSession() {
    const client = getClient();
    const { data } = await client.auth.getSession();
    return data.session;
  },

  /** Get current user */
  async getUser() {
    const client = getClient();
    const { data } = await client.auth.getUser();
    return data.user;
  },
};

/* ── Supabase REST helper ── */
async function sbFetch(path, options = {}) {
  const url = `${SUPABASE_URL}/rest/v1/${path}`;

  // Always send the publishable key as both apikey and Bearer token.
  // RLS policies use USING(true) so all roles are permitted.
  // If a Supabase Auth session exists, use its JWT instead for extra security.
  let authHeader = `Bearer ${SUPABASE_KEY}`;
  try {
    if (typeof supabase !== "undefined") {
      const c = supabase.createClient(SUPABASE_URL, SUPABASE_KEY,
        { auth:{ persistSession:true, storage:sessionStorage }});
      const { data } = await c.auth.getSession();
      if (data?.session?.access_token) {
        authHeader = `Bearer ${data.session.access_token}`;
      }
    }
  } catch(_) {}

  const res = await fetch(url, {
    ...options,
    headers: {
      "apikey":        SUPABASE_KEY,
      "Authorization": authHeader,
      "Content-Type":  "application/json",
      "Prefer":        options.prefer || "return=representation",
      ...(options.headers || {}),
    },
  });
  if (!res.ok) {
    const err = await res.text();
    console.error("Supabase error:", err);
    throw new Error(err);
  }
  const text = await res.text();
  return text ? JSON.parse(text) : [];
}

/* ============================================================
   DB  — public API used by all dashboards
   All methods are async and return data directly.
   ============================================================ */
const DB = {

  /* ── Public URL + KEY for direct fetch use ── */
  _url: SUPABASE_URL,
  _key: SUPABASE_KEY,

  /* ── HOSPITALS & CONSTANTS ── */
  HOSPITALS: [
    "Chinhoyi Hospital","Chidamoyo Mission","Kariba","Karoi",
    "Norton Hospital","Sanyati Baptist Mission","Chegutu Hospital",
    "Father Ohea","Siyakobvu","St Ruperts","St Michaels",
    "Makonde Christian","Kadoma General","Banket"
  ],

  TECHNICIANS: [
    "Lesley Green Thompson","Tinashe Nyakurimwa","Jonathan Mawadza",
    "Nyaradzo Kamudende","Adonia Chitevere","Sam Maremera"
  ],

  /* ============================================================
     EQUIPMENT
     ============================================================ */

  /** Get all equipment (optionally filter by hospital) */
  async getEquipment(hospital = null) {
    let path = "equipment?order=created_at.desc";
    if (hospital) path += `&hospital=eq.${encodeURIComponent(hospital)}`;
    return await sbFetch(path);
  },

  /** Add new equipment */
  async addEquipment(item) {
    const row = {
      name:         item.name,
      serial:       item.serial       || null,
      model:        item.model        || null,
      barcode:      item.barcode      || null,
      hospital:     item.hospital,
      dept:         item.dept         || null,
      location:     item.location     || item.dept || null,
      last_service: item.lastService  || null,
      next_service: item.nextService  || null,
      status:       item.status       || "Operational",
      assigned_to:  item.assignedTo   || null,
      notes:        item.notes        || null,
      added_by:     item.addedBy      || null,
    };
    const result = await sbFetch("equipment", {
      method: "POST",
      body: JSON.stringify(row),
    });
    return Array.isArray(result) ? result[0] : result;
  },

  /** Update equipment status */
  async updateEquipmentStatus(id, status) {
    return await sbFetch(`equipment?id=eq.${id}`, {
      method: "PATCH",
      body: JSON.stringify({ status }),
    });
  },

  async updateEquipmentDates(id, lastService, nextService) {
    const patch = {};
    if (lastService !== undefined) patch.last_service = lastService || null;
    if (nextService !== undefined) patch.next_service = nextService || null;
    return await sbFetch(`equipment?id=eq.${id}`, {
      method: "PATCH",
      body: JSON.stringify(patch),
    });
  },

  /** Delete equipment */
  async deleteEquipment(id) {
    return await sbFetch(`equipment?id=eq.${id}`, {
      method: "DELETE",
      prefer: "return=minimal",
    });
  },

  /* ============================================================
     EQUIPMENT IMAGES
     ============================================================ */

  async getEquipImages() {
    return await sbFetch("equip_images?order=created_at.desc");
  },

  async saveEquipImage(equipId, dataUrl) {
    // Delete existing first
    await sbFetch(`equip_images?equip_id=eq.${equipId}`, {
      method: "DELETE",
      prefer: "return=minimal",
    });
    return await sbFetch("equip_images", {
      method: "POST",
      body: JSON.stringify({ equip_id: equipId, data_url: dataUrl }),
    });
  },

  /* ============================================================
     FAULT REQUESTS
     ============================================================ */

  async getFaults(hospital = null) {
    let path = "fault_requests?order=created_at.desc";
    if (hospital) path += `&hospital=eq.${encodeURIComponent(hospital)}`;
    return await sbFetch(path);
  },

  async addFault(item) {
    // Auto-generate REF number
    const existing = await this.getFaults();
    const ref = "REQ-" + String(existing.length + 1).padStart(4, "0");
    const row = {
      ref,
      hospital:       item.hospital,
      department:     item.department   || null,
      equipment_name: item.equipment    || null,
      fault_type:     item.faultType    || null,
      location:       item.location     || null,
      priority:       item.priority     || "Medium",
      description:    item.description  || null,
      reported_by:    item.reportedBy   || null,
      date:           item.date         || new Date().toISOString().split("T")[0],
      status:         "Pending",
      assigned_to:    null,
    };
    const result = await sbFetch("fault_requests", {
      method: "POST",
      body: JSON.stringify(row),
    });
    return Array.isArray(result) ? result[0] : result;
  },

  async updateFaultStatus(id, status) {
    return await sbFetch(`fault_requests?id=eq.${id}`, {
      method: "PATCH",
      body: JSON.stringify({ status }),
    });
  },

  async assignFaultTechnician(id, tech) {
    return await sbFetch(`fault_requests?id=eq.${id}`, {
      method: "PATCH",
      body: JSON.stringify({ assigned_to: tech, status: "In Progress" }),
    });
  },

  /* ============================================================
     MAINTENANCE SCHEDULE
     ============================================================ */

  async getSchedule(hospital = null) {
    let path = "maintenance_schedule?order=date.asc";
    if (hospital) path += `&hospital=eq.${encodeURIComponent(hospital)}`;
    return await sbFetch(path);
  },

  async addSchedule(item) {
    const row = {
      equipment:      item.equipment,
      hospital:       item.hospital,
      dept:           item.dept       || null,
      location:       item.location   || item.dept || null,
      type:           item.type       || "Preventive Maintenance",
      date:           item.date,
      last_service:   item.lastService || null,
      technician:     item.technician || null,
      status:         item.status     || "Upcoming",
      auto_generated: item.autoGenerated || false,
    };
    const result = await sbFetch("maintenance_schedule", {
      method: "POST",
      body: JSON.stringify(row),
    });
    return Array.isArray(result) ? result[0] : result;
  },

  async deleteSchedule(id) {
    return await sbFetch(`maintenance_schedule?id=eq.${id}`, {
      method: "DELETE",
      prefer: "return=minimal",
    });
  },

  /* ============================================================
     MACHINE RECEIVAL
     ============================================================ */

  async getReceival() {
    return await sbFetch("receival?order=created_at.desc");
  },

  async addReceival(item) {
    const row = {
      date:        item.date,
      machine_name:item.machineName || item.name || null,
      model:       item.model       || null,
      serial:      item.serial      || null,
      hospital:    item.hospital,
      dept:        item.dept        || null,
      fault:       item.fault       || null,
      handed_by:   item.handedBy    || null,
      received_by: item.receivedBy  || null,
      notes:       item.notes       || null,
      status:      "In Repair",
      sop:         item.sop         || null,
    };
    const result = await sbFetch("receival", {
      method: "POST",
      body: JSON.stringify(row),
    });
    return Array.isArray(result) ? result[0] : result;
  },

  async deleteReceival(id) {
    return await sbFetch(`receival?id=eq.${id}`, {
      method: "DELETE",
      prefer: "return=minimal",
    });
  },

  /* ============================================================
     MACHINE COLLECTION
     ============================================================ */

  async getCollection() {
    return await sbFetch("collection?order=created_at.desc");
  },

  async addCollection(item) {
    const row = {
      date:        item.date,
      model:       item.model       || null,
      serial:      item.serial      || null,
      hospital:    item.hospital,
      summary:     item.summary     || null,
      condition:   item.condition   || null,
      handed_by:   item.handedBy    || null,
      received_by: item.receivedBy  || null,
      notes:       item.notes       || null,
    };
    const result = await sbFetch("collection", {
      method: "POST",
      body: JSON.stringify(row),
    });
    return Array.isArray(result) ? result[0] : result;
  },

  async deleteCollection(id) {
    return await sbFetch(`collection?id=eq.${id}`, {
      method: "DELETE",
      prefer: "return=minimal",
    });
  },

  /* ============================================================
     INVENTORY / STOCK
     ============================================================ */

  async getInventory() {
    return await sbFetch("inventory?order=created_at.desc");
  },

  async addInventory(item) {
    const row = {
      date:        item.date,
      hospital:    item.hospital,
      dept:        item.dept        || null,
      item:        item.item,
      qty:         parseInt(item.qty) || 0,
      issued_by:   item.issuedBy    || null,
      received_by: item.receivedBy  || null,
      notes:       item.notes       || null,
    };
    const result = await sbFetch("inventory", {
      method: "POST",
      body: JSON.stringify(row),
    });
    return Array.isArray(result) ? result[0] : result;
  },

  async deleteInventory(id) {
    return await sbFetch(`inventory?id=eq.${id}`, {
      method: "DELETE",
      prefer: "return=minimal",
    });
  },

  /* ============================================================
     MANUALS
     ============================================================ */

  async getManuals() {
    return await sbFetch("manuals?order=created_at.desc");
  },

  async addManual(item) {
    const row = {
      equip:    item.equip,
      brand:    item.brand    || null,
      filename: item.filename || null,
      data:     item.data     || null,
    };
    const result = await sbFetch("manuals", {
      method: "POST",
      body: JSON.stringify(row),
    });
    return Array.isArray(result) ? result[0] : result;
  },

  async deleteManual(id) {
    return await sbFetch(`manuals?id=eq.${id}`, {
      method: "DELETE",
      prefer: "return=minimal",
    });
  },

  /* ============================================================
     DEPARTMENT TARGETS  (Chief Engineer charts)
     ============================================================ */

  async getDepartmentTargets(hospital = null) {
    let path = "department_targets?order=department.asc";
    if (hospital) path += `&hospital=eq.${encodeURIComponent(hospital)}`;
    return await sbFetch(path);
  },

  async upsertDeptItem(hospital, dept, name, have, target) {
    // Check if row exists
    const existing = await sbFetch(
      `department_targets?department=eq.${encodeURIComponent(dept)}&name=eq.${encodeURIComponent(name)}`
        + (hospital ? `&hospital=eq.${encodeURIComponent(hospital)}` : "")
    );
    if (existing.length > 0) {
      await sbFetch(`department_targets?id=eq.${existing[0].id}`, {
        method: "PATCH",
        body: JSON.stringify({ have: +have, target: +target }),
      });
    } else {
      await sbFetch("department_targets", {
        method: "POST",
        body: JSON.stringify({ hospital: hospital || null, department: dept, name, have: +have, target: +target }),
      });
    }
  },

  async deleteDeptItem(hospital, dept, name) {
    let path = `department_targets?department=eq.${encodeURIComponent(dept)}&name=eq.${encodeURIComponent(name)}`;
    if (hospital) path += `&hospital=eq.${encodeURIComponent(hospital)}`;
    return await sbFetch(path, {
      method: "DELETE",
      prefer: "return=minimal",
    });
  },

  /** Delete a single row by its UUID — used by per-row delete buttons in dept cards */
  async deleteDeptItemById(id) {
    return await sbFetch(`department_targets?id=eq.${id}`, {
      method: "DELETE",
      prefer: "return=minimal",
    });
  },

  /* ============================================================
     TECHNICIAN ALLOCATIONS
     Full assignment rules — hospitals + departments per tech
     Rules: Chinhoyi = dept-filtered, other hospitals = full access
     ============================================================ */

  async getAllocations() {
    return await sbFetch("dept_allocations?order=technician.asc");
  },

  async getAllocationForTech(tech) {
    const rows = await sbFetch(`dept_allocations?technician=eq.${encodeURIComponent(tech)}`);
    return rows[0] || null;
  },

  async getEquipmentForTech(tech) {
    const alloc = await this.getAllocationForTech(tech);
    if (!alloc) return [];
    const hospitals = alloc.hospitals  || [];
    const depts     = alloc.departments || [];
    const CHINHOYI  = "Chinhoyi Hospital";
    const all = await this.getEquipment();
    return all.filter(e => {
      if (e.hospital === CHINHOYI)
        return depts.some(d => d.toLowerCase() === (e.dept||"").toLowerCase());
      return hospitals.includes(e.hospital);
    });
  },

  async getFaultsForTech(tech) {
    const alloc = await this.getAllocationForTech(tech);
    if (!alloc) return [];
    const hospitals = alloc.hospitals  || [];
    const depts     = alloc.departments || [];
    const CHINHOYI  = "Chinhoyi Hospital";
    const all = await this.getFaults();
    return all.filter(f => {
      if (f.hospital === CHINHOYI)
        return depts.some(d => d.toLowerCase() === (f.department||"").toLowerCase());
      return hospitals.includes(f.hospital);
    });
  },

  async getScheduleForTech(tech) {
    const alloc = await this.getAllocationForTech(tech);
    if (!alloc) return [];
    const hospitals = alloc.hospitals  || [];
    const depts     = alloc.departments || [];
    const CHINHOYI  = "Chinhoyi Hospital";
    const all = await this.getSchedule();
    return all.filter(s => {
      if (s.hospital === CHINHOYI)
        return depts.some(d => d.toLowerCase() === (s.dept||"").toLowerCase());
      return hospitals.includes(s.hospital);
    });
  },

  async saveAllocation(tech, hospitals, departments) {
    const existing = await sbFetch(`dept_allocations?technician=eq.${encodeURIComponent(tech)}`);
    if (existing.length > 0) {
      return await sbFetch(`dept_allocations?technician=eq.${encodeURIComponent(tech)}`, {
        method: "PATCH",
        body: JSON.stringify({ hospitals, departments, updated_at: new Date().toISOString() }),
      });
    }
    return await sbFetch("dept_allocations", {
      method: "POST",
      body: JSON.stringify({ technician: tech, hospitals, departments }),
    });
  },

  /* ============================================================
     STATS HELPER  (used by Chief Overview)
     ============================================================ */

  async getStats(hospital) {
    const [eq, faults, sched] = await Promise.all([
      this.getEquipment(hospital),
      this.getFaults(hospital),
      this.getSchedule(hospital),
    ]);
    return {
      total:       eq.length,
      operational: eq.filter(e => e.status === "Operational").length,
      faults:      eq.filter(e => ["Fault Reported","Under Repair"].includes(e.status)).length,
      pending:     faults.filter(f => f.status === "Pending").length,
      openReq:     faults.filter(f => ["Pending","In Progress"].includes(f.status)).length,
      overdue:     sched.filter(s => s.status === "Overdue").length,
    };
  },
};

/* ============================================================
   CONNECTION INDICATOR
   Pings Supabase on load and updates any element with
   id="db-status" in the page.
   ============================================================ */
DB.checkConnection = async function () {
  const el = document.getElementById("db-status");
  if (!el) return;

  // Set checking state
  el.innerHTML = `
    <span style="width:8px;height:8px;border-radius:50%;background:#888;display:inline-block;flex-shrink:0;"></span>
    <span style="font-size:11px;color:#888;">Checking...</span>`;

  try {
    const start = Date.now();
    await sbFetch("fault_requests?limit=1&select=id");
    const ms = Date.now() - start;

    el.innerHTML = `
      <span style="width:8px;height:8px;border-radius:50%;background:#22c55e;box-shadow:0 0 6px #22c55e;display:inline-block;flex-shrink:0;animation:db-pulse 2s infinite;"></span>
      <span style="font-size:11px;color:#22c55e;font-weight:600;">Supabase Connected</span>
      <span style="font-size:10px;color:rgba(34,197,94,0.5);">${ms}ms</span>`;
    el.title = `Connected to Supabase (${ms}ms)`;
  } catch (e) {
    el.innerHTML = `
      <span style="width:8px;height:8px;border-radius:50%;background:#ef4444;box-shadow:0 0 6px #ef4444;display:inline-block;flex-shrink:0;"></span>
      <span style="font-size:11px;color:#ef4444;font-weight:600;">DB Disconnected</span>`;
    el.title = "Cannot reach Supabase: " + e.message;
    console.error("Supabase connection failed:", e);
  }
};

/* Auto-run check when DOM is ready */
if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", () => DB.checkConnection());
} else {
  DB.checkConnection();
}

window.DB = DB;