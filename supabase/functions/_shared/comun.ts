// Utilidades compartidas por las funciones. Sin dependencias externas:
// habla directamente con las API REST de Supabase (PostgREST y Auth).

export const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

export function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, "Content-Type": "application/json" },
  });
}

const URL_ = (Deno.env.get("SUPABASE_URL") ?? "").replace(/\/$/, "");

function primeraClave(lista: string | undefined): string {
  if (!lista) return "";
  try {
    const o = JSON.parse(lista);
    return typeof o === "string" ? o : (o.default ?? Object.values(o)[0] ?? "") as string;
  } catch {
    return lista;
  }
}
const CLAVE_SERVICIO = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || primeraClave(Deno.env.get("SUPABASE_SECRET_KEYS"));
const CLAVE_PUBLICA = Deno.env.get("SUPABASE_ANON_KEY") || primeraClave(Deno.env.get("SUPABASE_PUBLISHABLE_KEYS"));

const cabeceras = (clave: string, token?: string): Record<string, string> => {
  const h: Record<string, string> = { apikey: clave, "Content-Type": "application/json" };
  const bearer = token ?? (clave.startsWith("eyJ") ? clave : undefined);
  if (bearer) h.Authorization = `Bearer ${bearer}`;
  return h;
};

// deno-lint-ignore no-explicit-any
type Cualquiera = any;
export type Resultado<T = Cualquiera> = { data: T | null; error: { status: number; message: string } | null };

async function pedir<T = Cualquiera>(
  metodo: string,
  ruta: string,
  opts: { cuerpo?: unknown; clave?: string; token?: string; extra?: Record<string, string> } = {},
): Promise<Resultado<T>> {
  try {
    const r = await fetch(URL_ + ruta, {
      method: metodo,
      headers: { ...cabeceras(opts.clave ?? CLAVE_SERVICIO, opts.token), ...(opts.extra ?? {}) },
      body: opts.cuerpo === undefined ? undefined : JSON.stringify(opts.cuerpo),
    });
    const t = await r.text();
    let d: Cualquiera = null;
    try { d = t ? JSON.parse(t) : null; } catch { d = t; }
    if (!r.ok) {
      return { data: null, error: { status: r.status, message: d?.message ?? d?.msg ?? d?.error_description ?? String(t).slice(0, 200) } };
    }
    return { data: d as T, error: null };
  } catch (e) {
    return { data: null, error: { status: 0, message: String(e) } };
  }
}

const q = (v: string) => encodeURIComponent(v);

/** Acceso a la base de datos con la clave de servicio (ignora RLS). Solo dentro de las funciones. */
export const db = {
  rpc: <T = Cualquiera>(fn: string, args: Record<string, unknown>) => pedir<T>("POST", `/rest/v1/rpc/${fn}`, { cuerpo: args }),
  /** Primer registro que cumple `filtro` (formato PostgREST, p. ej. db.eq("id", x)), o null. */
  async uno<T = Cualquiera>(tabla: string, filtro: string, columnas = "*"): Promise<T | null> {
    const r = await pedir<T[]>("GET", `/rest/v1/${tabla}?select=${q(columnas)}&${filtro}&limit=1`);
    return r.data?.[0] ?? null;
  },
  async lista<T = Cualquiera>(tabla: string, filtro = "", columnas = "*"): Promise<T[]> {
    const r = await pedir<T[]>("GET", `/rest/v1/${tabla}?select=${q(columnas)}${filtro ? "&" + filtro : ""}`);
    return r.data ?? [];
  },
  insertar: (tabla: string, fila: Record<string, unknown>) =>
    pedir("POST", `/rest/v1/${tabla}`, { cuerpo: fila, extra: { Prefer: "return=minimal" } }),
  actualizar: (tabla: string, filtro: string, cambios: Record<string, unknown>) =>
    pedir("PATCH", `/rest/v1/${tabla}?${filtro}`, { cuerpo: cambios, extra: { Prefer: "return=minimal" } }),
  eq: (col: string, v: string) => `${col}=eq.${q(v)}`,
};

/** Administración de cuentas de Supabase Auth. */
export const auth = {
  /** Id del usuario dueño de un token de sesión, o null si el token no es válido. */
  async usuarioDelToken(token: string): Promise<string | null> {
    if (!token) return null;
    const r = await pedir("GET", "/auth/v1/user", { clave: CLAVE_PUBLICA, token });
    return r.data?.id ?? null;
  },
  obtener: (id: string) => pedir("GET", `/auth/v1/admin/users/${q(id)}`),
  crear: (email: string) =>
    pedir("POST", "/auth/v1/admin/users", {
      cuerpo: { email, email_confirm: true, password: crypto.randomUUID() + crypto.randomUUID() },
    }),
  cambiarCorreo: (id: string, email: string) =>
    pedir("PUT", `/auth/v1/admin/users/${q(id)}`, { cuerpo: { email, email_confirm: true } }),
  eliminar: (id: string) => pedir("DELETE", `/auth/v1/admin/users/${q(id)}`),
  /** Bloquea (o desbloquea) la cuenta: un usuario bloqueado no puede renovar su sesión. */
  bloquear: (id: string, si: boolean) =>
    pedir("PUT", `/auth/v1/admin/users/${q(id)}`, { cuerpo: { ban_duration: si ? "876000h" : "none" } }),
  /** Crea una sesión para la cuenta sin enviar correos: enlace interno y verificación inmediata. */
  async sesion(email: string): Promise<{ access_token: string; refresh_token: string } | null> {
    const l = await pedir("POST", "/auth/v1/admin/generate_link", { cuerpo: { type: "magiclink", email } });
    const hash = l.data?.hashed_token ?? l.data?.properties?.hashed_token;
    if (!hash) return null;
    const v = await pedir("POST", "/auth/v1/verify", { clave: CLAVE_PUBLICA, cuerpo: { type: "magiclink", token_hash: hash } });
    const s = v.data?.session ?? v.data;
    return s?.access_token ? { access_token: s.access_token, refresh_token: s.refresh_token } : null;
  },
};

/** Correo interno de la cuenta de autenticación. No se usa para enviar mensajes. */
export const correoInterno = (usuario: string) => `${usuario}@usuarios.pmec.app`;

export const PIN_DEBILES = new Set(["0000", "1111", "2222", "3333", "4444", "5555", "6666", "7777", "8888", "9999", "1234", "4321", "1212", "0123"]);
