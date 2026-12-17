#!/usr/bin/env node
/*
 Carga los datos iniciales (carpeta seed/, generada por importar_datos.py) en Supabase
 y crea el primer usuario administrador.

 Uso:
   SUPABASE_URL=https://xxxx.supabase.co \
   SUPABASE_SERVICE_ROLE_KEY=...  \
   node scripts/cargar_supabase.mjs --seed seed --admin-usuario admin --admin-nombre "Nombre Apellido"

 El PIN del administrador se pide en pantalla (o se toma de PMEC_PIN_ADMIN).
 Se le pedirá cambiarlo la primera vez que entre.
 La clave de servicio NO se guarda en ningún archivo: pásela solo como variable de entorno.
 Se puede correr más de una vez: actualiza los registros con el mismo código.
*/
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { createInterface } from "node:readline";

const args = Object.fromEntries(
  process.argv.slice(2).reduce((acc, a, i, all) => {
    if (a.startsWith("--")) acc.push([a.slice(2), all[i + 1]?.startsWith("--") ? true : all[i + 1] ?? true]);
    return acc;
  }, []),
);
const URL_ = (process.env.SUPABASE_URL || "").replace(/\/$/, "");
const KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SECRET_KEY || "";
const SEED = args.seed || "seed";
const ADMIN_USUARIO = String(args["admin-usuario"] || "admin").toLowerCase();
const ADMIN_NOMBRE = args["admin-nombre"] || "Administrador";
const ADMIN_EMAIL = args["admin-email"] || "";
const DOMINIO = "usuarios.pmec.app";
const DEBILES = new Set(["0000", "1111", "2222", "3333", "4444", "5555", "6666", "7777", "8888", "9999", "1234", "4321", "0123", "1212", "2580", "1004", "2000", "6969"]);

if (!URL_ || !KEY) {
  console.error("Faltan SUPABASE_URL y SUPABASE_SERVICE_ROLE_KEY (o SUPABASE_SECRET_KEY) en el entorno.");
  process.exit(1);
}
if (!/^[a-z0-9._-]{3,40}$/.test(ADMIN_USUARIO)) {
  console.error("--admin-usuario: use de 3 a 40 letras minúsculas, números, punto, guion o guion bajo.");
  process.exit(1);
}

const H = { apikey: KEY, "Content-Type": "application/json" };
if (KEY.startsWith("eyJ")) H.Authorization = `Bearer ${KEY}`;

async function api(method, path, body, extra = {}) {
  const r = await fetch(URL_ + path, { method, headers: { ...H, ...extra }, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await r.text();
  if (!r.ok) throw new Error(`${method} ${path} → ${r.status}: ${t.slice(0, 300)}`);
  return t ? JSON.parse(t) : null;
}
const upsert = (tabla, filas) =>
  api("POST", `/rest/v1/${tabla}?on_conflict=id`, filas, { Prefer: "resolution=merge-duplicates,return=minimal" });

function preguntarPin() {
  if (process.env.PMEC_PIN_ADMIN) return Promise.resolve(process.env.PMEC_PIN_ADMIN);
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((res) => rl.question("PIN inicial del administrador (4 dígitos): ", (a) => { rl.close(); res(a.trim()); }));
}

// ---------- 1. Leer seed ----------
const porColeccion = {};
for (const f of readdirSync(SEED)) {
  const m = f.match(/^([a-z]+)__(.+)\.json$/);
  if (!m) continue; // _loteN.json, proyectos.csv, etc.
  const [, coll, id] = m;
  if (coll === "usuarios") continue; // los usuarios se crean aparte, con PIN en el servidor
  (porColeccion[coll] ||= []).push({ id, data: JSON.parse(readFileSync(join(SEED, f), "utf8")) });
}
const orden = ["roles", "proyectos", "tareas", "incidentes", "fondos"];
const desconocidas = Object.keys(porColeccion).filter((c) => !orden.includes(c));
if (desconocidas.length) console.warn("Se ignoran colecciones desconocidas:", desconocidas.join(", "));

// ---------- 2. Cargar ----------
for (const coll of orden) {
  const docs = porColeccion[coll] || [];
  if (!docs.length) continue;
  const filas = coll === "roles"
    ? docs.map(({ id, data }) => ({ id, nombre: data.nombre, orden: data.orden ?? 99, permisos: data.permisos || {} }))
    : docs.map(({ id, data }) => ({ id, data }));
  for (let i = 0; i < filas.length; i += 200) await upsert(coll, filas.slice(i, i + 200));
  console.log(`${coll}: ${filas.length}`);
}

// ---------- 3. Administrador ----------
const rolAdmin = (porColeccion.roles || []).find((r) => r.data?.permisos?.usuarios === "editar")?.id || "admin";
const existe = await api("GET", `/rest/v1/perfiles?usuario=eq.${encodeURIComponent(ADMIN_USUARIO)}&select=id`);
if (existe.length) {
  console.log(`El usuario "${ADMIN_USUARIO}" ya existe; no se cambia su PIN.`);
} else {
  const pin = await preguntarPin();
  if (!/^\d{4}$/.test(pin) || DEBILES.has(pin)) {
    console.error("El PIN debe tener 4 dígitos y no ser fácil de adivinar (como 1234 o 0000).");
    process.exit(1);
  }
  const u = await api("POST", "/auth/v1/admin/users", {
    email: `${ADMIN_USUARIO}@${DOMINIO}`,
    password: randomBytes(24).toString("base64url"),
    email_confirm: true,
  });
  try {
    await api("POST", "/rest/v1/perfiles", {
      id: u.id, usuario: ADMIN_USUARIO, nombre: ADMIN_NOMBRE, email: ADMIN_EMAIL,
      rol: rolAdmin, proyectos: [], activo: true, cambiar_pin: true,
    }, { Prefer: "return=minimal" });
    await api("POST", "/rest/v1/rpc/pin_fijar", { p_user: u.id, p_pin: pin });
  } catch (e) {
    await api("DELETE", `/auth/v1/admin/users/${u.id}`).catch(() => {});
    throw e;
  }
  console.log(`Administrador creado: usuario "${ADMIN_USUARIO}". Se le pedirá cambiar el PIN al entrar.`);
}
console.log("Listo.");
