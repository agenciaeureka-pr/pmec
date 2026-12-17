#!/usr/bin/env python3
"""Genera los documentos iniciales de la base de datos de la plataforma PMEC.

Lee el listado de proyectos (CSV), el registro de incidentes y reclamaciones
(Excel) y el registro de asignación de fondos (Excel), y escribe un archivo
JSON por documento en la carpeta de salida, junto con manifiestos en lotes de
50 listos para cargarse con la herramienta db_write_files.

Los archivos de salida contienen información personal de residentes: la
carpeta de salida por defecto (seed/) está excluida en .gitignore. No la suba
al repositorio.

Uso:
    python3 scripts/importar_datos.py \\
        --proyectos ruta/proyectos.csv \\
        --incidentes ruta/Registro_Incidentes.xlsx \\
        --fondos ruta/Registro_Asignacion_Fondos.xlsx \\
        [--salida seed] [--aseguradora Multinational]

El PIN temporal del administrador se pide en pantalla (o se lee de la
variable de entorno PMEC_PIN_ADMIN). Nunca se guarda en texto: solo su hash.

Columnas del CSV de proyectos (con encabezado):
    municipio,rq,amp,nombre,telefonos,email,tipo,etiqueta
`tipo` (Residencial, Operaciones, Oficina de área...) y `etiqueta` (cómo
aparece el proyecto en el registro de fondos) son opcionales. Si falta la
etiqueta y hay RQ, se arma como "Nombre (RQ-5024)".
"""
import argparse
import csv
import datetime
import getpass
import hashlib
import json
import os
import re
import sys
import unicodedata
import warnings

try:
    import openpyxl
except ImportError:
    sys.exit("Falta openpyxl: pip install openpyxl")

warnings.filterwarnings("ignore")

MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio",
         "agosto", "septiembre", "octubre", "noviembre", "diciembre"]
PIN_DEBILES = {"0000", "1111", "2222", "9999", "1234", "4321"}

ROLES = {
    "admin": ("Administrador", dict(panel="editar", proyectos="editar", tareas="editar", incidentes="editar", fondos="editar", usuarios="editar")),
    "gerente": ("Gerente de proyectos", dict(panel="ver", proyectos="editar", tareas="editar", incidentes="ver", fondos="editar", usuarios="no")),
    "seguros": ("Coordinador de seguros", dict(panel="ver", proyectos="ver", tareas="editar", incidentes="editar", fondos="no", usuarios="no")),
    "finanzas": ("Finanzas y fondos", dict(panel="ver", proyectos="ver", tareas="ver", incidentes="no", fondos="editar", usuarios="no")),
    "campo": ("Administrador de residencial", dict(panel="ver", proyectos="ver", tareas="editar", incidentes="editar", fondos="ver", usuarios="no")),
    "consulta": ("Solo consulta", dict(panel="ver", proyectos="ver", tareas="ver", incidentes="ver", fondos="ver", usuarios="no")),
}


def norm(s):
    s = unicodedata.normalize("NFD", str(s).lower())
    s = "".join(c for c in s if unicodedata.category(c) != "Mn")
    return s.replace("apartments", "apts").strip()


def iso(v):
    """Convierte una fecha de Excel o un texto de fecha a AAAA-MM-DD."""
    if isinstance(v, datetime.datetime):
        return v.strftime("%Y-%m-%d")
    if isinstance(v, str):
        s = v.strip()
        m = re.match(r"^(\d{1,2})/(\d{1,2})/(\d{4})$", s)
        if m:
            a, b, y = map(int, m.groups())
            mo, d = (b, a) if a > 12 else (a, b)
            return f"{y}-{mo:02d}-{d:02d}"
        m = re.match(r"^([a-z]+)\s+(\d{1,2}),\s*(\d{4})$", s.lower())
        if m and m.group(1) in MESES:
            return f"{m.group(3)}-{MESES.index(m.group(1)) + 1:02d}-{int(m.group(2)):02d}"
    return None


def txt(v):
    return "" if v is None else str(v).strip()


def num(v):
    return float(v) if isinstance(v, (int, float)) else None


def leer_proyectos(ruta, docs):
    indice = {}
    with open(ruta, newline="", encoding="utf-8-sig") as f:
        for i, row in enumerate(csv.DictReader(f), 1):
            row = {k.strip().lower(): txt(v) for k, v in row.items() if k}
            nombre = row.get("nombre", "")
            if not nombre:
                continue
            pid = f"p{i:02d}"
            corto = re.sub(r"\s*\(\d+\)$", "", nombre)
            rq = row.get("rq", "")
            etiqueta = row.get("etiqueta") or (
                f"{corto} (RQ-{int(rq.split()[-1])})" if re.search(r"\d", rq) else corto)
            docs[f"proyectos/{pid}"] = dict(
                num=i, nombre=nombre, municipio=row.get("municipio", ""), rq=rq,
                amp=row.get("amp", ""), telefonos=row.get("telefonos", ""),
                email=row.get("email", ""), etiqueta=etiqueta,
                tipo=row.get("tipo") or "Residencial")
            for clave in (corto, nombre, etiqueta):
                indice[norm(clave)] = pid
    return indice


def leer_incidentes(ruta, proj, docs, ahora, aseguradora, avisos):
    ws = openpyxl.load_workbook(ruta)["Incidentes_Reclamaciones"]
    k = 0
    for r in ws.iter_rows(min_row=5, max_col=11, values_only=True):
        if not r[1] or r[2] == "NOMBRE PERJUDICADO":
            continue
        k += 1
        _, fi, nom, lugar, apt, mun, desc, avp, aseg, caso, com = r
        pid = proj.get(norm(lugar), "")
        if not pid:
            avisos.append(f"Incidente {k}: no se encontró el proyecto “{txt(lugar)}”.")
        caso_s, com_s = txt(caso), txt(com)
        if caso_s and not caso_s.isdigit():  # texto en la columna de # caso
            com_s = caso_s.capitalize() + (". " + com_s if com_s else "")
            caso_s = ""
        estatus = ("Reclamación abierta" if caso_s else
                   "Sometido a aseguradora" if aseg else
                   "Notificado a AVP" if avp else "Recibido")
        docs[f"incidentes/i{k:03d}"] = dict(
            num=k, fechaIncidente=iso(fi) or "", perjudicado=txt(nom), proyectoId=pid,
            lugar=txt(lugar), apt="" if txt(apt) == "-" else txt(apt), municipio=txt(mun),
            descripcion=txt(desc), fechaAVP=iso(avp) or "", fechaAseguradora=iso(aseg) or "",
            aseguradora=aseguradora if aseg else "", numeroCaso=caso_s, estatus=estatus,
            comentarios=com_s, otrasNotificaciones="", montoReclamado=None, montoPagado=None,
            documentos=[], historial=[dict(at=ahora, por="Importación inicial", accion="Importado del registro Excel")],
            creado=ahora, actualizado=ahora)


def leer_fondos(ruta, proj, docs, ahora, avisos):
    ws = openpyxl.load_workbook(ruta)["Registro de Fondos"]
    k = 0
    for r in ws.iter_rows(min_row=3, max_col=21, values_only=True):
        if not r[0]:
            continue
        k += 1
        A, B, C, D, E, F, G, _H, I, J, K, L, M, N, O, P, Q, R, _S, T, U = r
        notas = []

        def fecha(v, etiqueta):
            x = iso(v)
            if x is None and v not in (None, ""):
                notas.append(f"{etiqueta}: {txt(v)}")
            return x or ""

        pid = proj.get(norm(C), "")
        if not pid:
            avisos.append(f"Fondos {k}: no se encontró el proyecto “{txt(C)}” (se guarda como texto).")
        d = dict(
            num=k, estatus=txt(A), fechaSolicitud=fecha(B, "Fecha solicitud"), proyectoId=pid,
            proyecto=txt(C), montoSolicitado=num(D), descripcion=txt(E),
            fechaCarta=fecha(F, "Fecha carta aprobación"), montoAprobado=num(G),
            contratoYardi=txt(I), fechaLimite=fecha(J, "Fecha límite"), presupuesto=txt(K),
            descripcionFondo=txt(L), copiaContratoAVP=txt(M), subastaInformal=txt(N),
            estatusPliegos=txt(O), fechaAdjudicacion=fecha(P, "Fecha adjudicación"),
            contratista=txt(Q), montoAdjudicado=num(R), fechaNTP=fecha(T, "Fecha NTP"),
            comentarios=txt(U), documentos=[],
            historial=[dict(at=ahora, por="Importación inicial", accion="Importado del registro Excel")],
            creado=ahora, actualizado=ahora)
        if notas:
            d["comentarios"] += (" | " if d["comentarios"] else "") + "; ".join(notas)
        docs[f"fondos/f{k:03d}"] = d


def pedir_pin():
    pin = os.environ.get("PMEC_PIN_ADMIN") or getpass.getpass("PIN temporal del administrador (4 dígitos): ")
    if not re.fullmatch(r"\d{4}", pin):
        sys.exit("El PIN debe tener exactamente 4 dígitos.")
    if pin in PIN_DEBILES:
        sys.exit("Escoja un PIN menos predecible.")
    return pin


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--proyectos", required=True, help="CSV con el listado de proyectos")
    ap.add_argument("--incidentes", required=True, help="Excel del registro de incidentes y reclamaciones")
    ap.add_argument("--fondos", required=True, help="Excel del registro de asignación de fondos")
    ap.add_argument("--salida", default="seed", help="carpeta de salida (por defecto: seed)")
    ap.add_argument("--aseguradora", default="Multinational", help="aseguradora de los incidentes reportados")
    ap.add_argument("--admin-nombre", default="Administrador PMEC", help="nombre del usuario administrador inicial")
    a = ap.parse_args()

    pin = pedir_pin()
    ahora = datetime.datetime.now().replace(microsecond=0).isoformat()
    docs, avisos = {}, []
    proj = leer_proyectos(a.proyectos, docs)
    leer_incidentes(a.incidentes, proj, docs, ahora, a.aseguradora, avisos)
    leer_fondos(a.fondos, proj, docs, ahora, avisos)
    for i, (rid, (nombre, permisos)) in enumerate(ROLES.items(), 1):
        docs[f"roles/{rid}"] = dict(nombre=nombre, orden=i, permisos=permisos)
    uid = "u-admin"
    docs[f"usuarios/{uid}"] = dict(
        nombre=a.admin_nombre, email="", rol="admin", proyectos=[], activo=True,
        pinHash=hashlib.sha256(f"pmec:{uid}:{pin}".encode()).hexdigest(),
        cambiarPin=True, creado=ahora)

    os.makedirs(a.salida, exist_ok=True)
    salida = os.path.abspath(a.salida)
    manifiesto = []
    for ruta, d in docs.items():
        fn = os.path.join(salida, ruta.replace("/", "__") + ".json")
        with open(fn, "w", encoding="utf-8") as f:
            json.dump(d, f, ensure_ascii=False)
        manifiesto.append(dict(op="set", path=ruta, file_path=fn))
    lotes = [manifiesto[i:i + 50] for i in range(0, len(manifiesto), 50)]
    for n, lote in enumerate(lotes):
        with open(os.path.join(salida, f"_lote{n}.json"), "w", encoding="utf-8") as f:
            json.dump(lote, f, ensure_ascii=False)

    cuenta = {}
    for ruta in docs:
        c = ruta.split("/")[0]
        cuenta[c] = cuenta.get(c, 0) + 1
    print(f"{len(docs)} documentos en {salida} ({len(lotes)} lotes de hasta 50):",
          ", ".join(f"{c} {n}" for c, n in cuenta.items()))
    for x in avisos:
        print("Aviso:", x)


if __name__ == "__main__":
    main()
