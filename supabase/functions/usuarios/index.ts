// Gestión de usuarios: el administrador crea, edita y elimina cuentas;
// cada usuario puede cambiar su propio PIN.
import { auth, cors, correoInterno, db, json, PIN_DEBILES } from "../_shared/comun.ts";

type Rol = { id: string; permisos: Record<string, string> | null };
type Perfil = { id: string; usuario: string; rol: string; activo: boolean };
const esRolAdmin = (r?: Rol | null) => r?.permisos?.usuarios === "editar";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Método no permitido" }, 405);

  const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  const yoId = await auth.usuarioDelToken(token);
  if (!yoId) return json({ error: "Sesión no válida. Entre de nuevo." }, 401);

  const yo = await db.uno<Perfil>("perfiles", db.eq("id", yoId), "id,usuario,rol,activo");
  if (!yo || !yo.activo) return json({ error: "Su usuario no está activo." }, 403);
  const miRol = await db.uno<Rol>("roles", db.eq("id", yo.rol), "id,permisos");

  let b: Record<string, unknown>;
  try { b = await req.json(); } catch { return json({ error: "Solicitud inválida" }, 400); }
  const accion = String(b.accion ?? "");

  // ---- Cambiar mi PIN ------------------------------------------------------
  if (accion === "cambiar_pin") {
    const actual = String(b.actual ?? ""), nuevo = String(b.nuevo ?? "");
    if (!/^\d{4}$/.test(nuevo)) return json({ error: "El PIN nuevo debe tener exactamente 4 dígitos." }, 400);
    if (nuevo === actual) return json({ error: "El PIN nuevo debe ser distinto al actual." }, 400);
    if (PIN_DEBILES.has(nuevo)) return json({ error: "Escoja un PIN menos predecible (no 1234, 0000, etc.)." }, 400);
    const { data: v } = await db.rpc("pin_verificar", { p_usuario: yo.usuario, p_pin: actual });
    if (!v?.ok) return json({ error: v?.bloqueado ? "Demasiados intentos. Espere unos minutos." : "El PIN actual no es correcto." }, 400);
    const { error } = await db.rpc("pin_fijar", { p_user: yoId, p_pin: nuevo });
    if (error) return json({ error: "No se pudo guardar el PIN." }, 500);
    await db.actualizar("perfiles", db.eq("id", yoId), { cambiar_pin: false });
    return json({ ok: true });
  }

  if (!esRolAdmin(miRol)) return json({ error: "Solo un administrador puede gestionar usuarios." }, 403);

  /** ¿Queda algún administrador activo además de `excepto`? */
  const quedanAdmins = async (excepto: string) => {
    const ids = (await db.lista<Rol>("roles", "", "id,permisos")).filter(esRolAdmin).map((r) => r.id);
    if (!ids.length) return false;
    const otros = await db.lista("perfiles", `rol=in.(${ids.map(encodeURIComponent).join(",")})&activo=is.true&id=neq.${encodeURIComponent(excepto)}`, "id");
    return otros.length > 0;
  };

  // ---- Crear o editar un usuario ------------------------------------------
  if (accion === "guardar") {
    const id = b.id ? String(b.id) : null;
    const usuario = String(b.usuario ?? "").trim().toLowerCase();
    const nombre = String(b.nombre ?? "").trim();
    const email = String(b.email ?? "").trim();
    const rol = String(b.rol ?? "");
    const proyectos = Array.isArray(b.proyectos) ? b.proyectos.map(String) : [];
    const activo = b.activo !== false;
    const pin = b.pin ? String(b.pin) : "";

    if (!nombre) return json({ error: "Escriba el nombre." }, 400);
    if (!/^[a-z0-9._-]{3,40}$/.test(usuario)) {
      return json({ error: "El usuario debe tener de 3 a 40 letras minúsculas, números, punto, guion o guion bajo, sin espacios." }, 400);
    }
    if (!id && !pin) return json({ error: "Asigne un PIN inicial de 4 dígitos." }, 400);
    if (pin && !/^\d{4}$/.test(pin)) return json({ error: "El PIN debe tener 4 dígitos." }, 400);
    if (pin && PIN_DEBILES.has(pin)) return json({ error: "Escoja un PIN menos predecible (no 1234, 0000, etc.)." }, 400);
    const rolNuevo = await db.uno<Rol>("roles", db.eq("id", rol), "id,permisos");
    if (!rolNuevo) return json({ error: "Seleccione un rol válido." }, 400);
    const repetido = await db.uno<Perfil>("perfiles", db.eq("usuario", usuario), "id");
    if (repetido && repetido.id !== id) return json({ error: "Ese nombre de usuario ya existe." }, 400);

    if (id) {
      const antes = await db.uno<Perfil>("perfiles", db.eq("id", id));
      if (!antes) return json({ error: "El usuario no existe." }, 404);
      if (id === yoId && !activo) return json({ error: "No puede desactivar su propio usuario." }, 400);
      const eraAdmin = antes.activo && esRolAdmin(await db.uno<Rol>("roles", db.eq("id", antes.rol), "id,permisos"));
      const seraAdmin = activo && esRolAdmin(rolNuevo);
      if (eraAdmin && !seraAdmin && !(await quedanAdmins(id))) {
        return json({ error: "Debe quedar al menos un administrador activo." }, 400);
      }
      if (usuario !== antes.usuario) {
        const { error } = await auth.cambiarCorreo(id, correoInterno(usuario));
        if (error) return json({ error: "No se pudo cambiar el nombre de usuario." }, 500);
      }
      const cambios: Record<string, unknown> = { usuario, nombre, email, rol, proyectos, activo };
      if (pin) cambios.cambiar_pin = true;
      const { error } = await db.actualizar("perfiles", db.eq("id", id), cambios);
      if (error) return json({ error: "No se pudo guardar el usuario." }, 500);
      if (pin) await db.rpc("pin_fijar", { p_user: id, p_pin: pin });
      if (activo !== antes.activo) await auth.bloquear(id, !activo);
      return json({ ok: true, id });
    }

    const { data: nuevo, error: ec } = await auth.crear(correoInterno(usuario));
    if (ec || !nuevo?.id) return json({ error: "No se pudo crear la cuenta." }, 500);
    const nid: string = nuevo.id;
    const { error: ep } = await db.insertar("perfiles", { id: nid, usuario, nombre, email, rol, proyectos, activo, cambiar_pin: true });
    const { error: ef } = ep ? { error: ep } : await db.rpc("pin_fijar", { p_user: nid, p_pin: pin });
    if (!ep && !ef && !activo) await auth.bloquear(nid, true);
    if (ep || ef) {
      await auth.eliminar(nid);
      return json({ error: "No se pudo crear el usuario." }, 500);
    }
    return json({ ok: true, id: nid });
  }

  // ---- Eliminar un usuario -------------------------------------------------
  if (accion === "eliminar") {
    const id = String(b.id ?? "");
    if (!id) return json({ error: "Falta el usuario." }, 400);
    if (id === yoId) return json({ error: "No puede eliminar su propio usuario." }, 400);
    const { error } = await auth.eliminar(id);
    if (error) return json({ error: "No se pudo eliminar el usuario." }, 500);
    return json({ ok: true });
  }

  return json({ error: "Acción desconocida" }, 400);
});
