// Inicio de sesión con usuario y PIN de 4 dígitos.
// Verifica el PIN en la base de datos (con bloqueo tras 5 intentos fallidos)
// y, si es correcto, devuelve una sesión de Supabase Auth.
import { auth, cors, db, json } from "../_shared/comun.ts";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Método no permitido" }, 405);

  let usuario = "", pin = "";
  try {
    const b = await req.json();
    usuario = String(b.usuario ?? "").trim().toLowerCase();
    pin = String(b.pin ?? "");
  } catch {
    return json({ error: "Solicitud inválida" }, 400);
  }
  if (!usuario || !/^\d{4}$/.test(pin)) return json({ error: "Entre su usuario y un PIN de 4 dígitos." }, 400);

  const { data: r, error } = await db.rpc("pin_verificar", { p_usuario: usuario, p_pin: pin });
  if (error || !r) return json({ error: "No se pudo verificar el acceso." }, 500);

  if (!r.ok) {
    if (r.bloqueado) {
      const min = Math.ceil(r.bloqueado / 60);
      return json({ error: `Demasiados intentos. Intente de nuevo en ${min} minuto${min === 1 ? "" : "s"}.` }, 429);
    }
    return json({ error: `Usuario o PIN incorrecto. Intentos restantes: ${r.restantes}.` }, 401);
  }

  const { data: u } = await auth.obtener(r.user_id);
  if (!u?.email) return json({ error: "La cuenta no está disponible." }, 500);
  const s = await auth.sesion(u.email);
  if (!s) return json({ error: "No se pudo iniciar la sesión." }, 500);
  return json(s);
});
