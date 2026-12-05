# Informe de avances – Práctica de campo N.º 15: Analítica web y observabilidad

**Proyecto:** AlertaCiudadana – Sistema web de alertas (MININTER / PNP)
**Curso:** Interacción Humano-Computador (COMP1302) · **Grupo:** 6
**Integrantes:** 1. ________ (Frontend) · 2. ________ (Servidor) · 3. ________ (Backend) · 4. ________ (SGBD) · 5. ________ (Integración)

## 1. Arquitectura real

```
 Usuario ─► Navegador: React 18 + Vite + TypeScript (PWA)
              │  gtag.js ───────────────────────────────►  Google Analytics 4 (Cloud)
              │  HTTPS
              ├──► Vercel: entrega los archivos estáticos (HTML, JS, CSS)
              │
              └──► Supabase API Gateway  ◄── Access / Error LOG nativo (edge_logs)
                     ├─► Auth (inicio de sesión)
                     ├─► PostgREST / RPC registrar_eventos ─► tabla eventos_log   (analítica Frontend propia)
                     └─► Edge Functions (Deno/TypeScript)  ◄── Backend LOG: console JSON + tabla logs_backend
                              │
                              ▼
                     PostgreSQL (Supabase)  ◄── LOG nativo (postgres_logs) + pg_stat_statements
```

| Capa | Tecnología | Registros nativos | Registros programados |
|---|---|---|---|
| Frontend | React + Vite (navegador) | Consola (no persistente) | GA4 (`gtag`) y `eventos_log` vía RPC |
| Servidor web | Vercel (estáticos) + API Gateway de Supabase | `edge_logs` (método, ruta, estado HTTP) | — |
| Backend | Supabase Edge Functions (Deno) | Edge Function Logs | `servir()` en `supabase/functions/_shared/comun.ts` → `logs_backend` |
| SGBD | PostgreSQL de Supabase | `postgres_logs`, `pg_stat_statements` | — |

**Flujo hacia Google:** el navegador carga `gtag.js` (`src/lib/analitica.ts`) y envía los eventos por HTTPS a GA4; sin datos personales y con rutas normalizadas (`/app/alertas/:id`).
**Flujo hacia nuestra API:** el navegador encola los eventos (`src/lib/logs.ts`) y los envía por POST JSON a la RPC `registrar_eventos`, que valida y guarda en `eventos_log`. El navegador nunca recibe credenciales del SGBD: solo la clave pública, y RLS impide leer los logs a quien no sea operador.

## 2. Herramientas seleccionadas

| Fuente | Alternativa A: existente | Alternativa B: propia |
|---|---|---|
| Frontend | Google Analytics 4 (Cloud) | `logs.ts` → RPC `registrar_eventos` → `eventos_log` |
| Servidor | Supabase Logs Explorer (`edge_logs`) | Script propio que lee la exportación CSV de `edge_logs` y la normaliza |
| Backend | Supabase Edge Function Logs | Tabla `logs_backend` (escrita por `servir()`) |
| SGBD | Supabase Logs Explorer (`postgres_logs`) + Query Performance (`pg_stat_statements`) | Script propio que normaliza la exportación de `postgres_logs` |

## 3. Eventos definidos

| Fuente | Eventos (mínimo 3) |
|---|---|
| Frontend (propia) | `visita` (cada pantalla), `inicio_sesion`, `inicio_sesion_fallido`, `llamada_funcion` (con `request_id`) |
| Frontend (GA4) | `login`, `login_error`, `sos_iniciado`, `alerta_enviada`, `evidencia_agregada` |
| Servidor | Solicitud exitosa (2xx), rechazada (4xx), error (5xx) |
| Backend | `<funcion>_inicio`, `<funcion>_exitosa`, `<funcion>_rechazada` (validación fallida), `<funcion>_error` |
| SGBD | Error registrado (`ERROR`), consulta registrada (`pg_stat_statements`) |

## 4. Formato común y repositorio

Repositorio elegido: **archivo JSONL** (`datos/registros.jsonl`, fuera del repositorio público), generado por un script propio que lee las cuatro fuentes. Cada línea usa los campos de la guía:

| Campo | Frontend | Servidor | Backend | SGBD |
|---|---|---|---|---|
| `timestamp` (UTC ISO) | `ocurrido_en` | `timestamp` | `ocurrido_en` | `timestamp` |
| `source` | `frontend` | `server` | `backend` | `database` |
| `event` | `evento` | `METODO_ruta` | `evento` | `error_severity` / `consulta` |
| `status` | `detalle.status` u `ok` | `status_code` | `status` | severidad |
| `duration_ms` | `detalle.duracion_ms` | — | `duracion_ms` | `mean_exec_time` |
| `request_id` | `detalle.request_id` | — | `request_id` | vacío (el SGBD no lo conoce) |

Ejemplo real (P05, login con DNI y contraseña incorrecta):
```
{"timestamp":"2026-12-05T16:21:00.803Z","source":"backend","event":"ingresar_dni_inicio","status":null,"duration_ms":null,"request_id":"5e8d8fac-4875-4b30-aacc-5353eeeab3b3"}
{"timestamp":"2026-12-05T16:21:01.817Z","source":"backend","event":"ingresar_dni_rechazada","status":401,"duration_ms":1014,"request_id":"5e8d8fac-4875-4b30-aacc-5353eeeab3b3"}
```

## 5. Wireframe del dashboard de observabilidad

```
┌────────────────────────────────────────────────────────────────────────┐
│ Observabilidad · AlertaCiudadana        [Periodo ▾]  [Fuente ▾]        │
├────────────────┬────────────────┬────────────────┬─────────────────────┤
│ Eventos        │ Solicitudes    │ Operaciones    │ Errores registrados │
│ Frontend: 999  │ HTTP: 999      │ Backend: 99    │ SGBD: 9             │
├────────────────┴───────┬────────┴────────────────┴─────────────────────┤
│ Barras: eventos         │ Dona: estados HTTP (2xx / 4xx / 5xx)          │
│ Frontend por tipo       │                                               │
├─────────────────────────┼──────────────────────────────────────────────┤
│ Barras apiladas: Backend│ Línea: errores y duración de consultas        │
│ exitosa/rechazada/error │ del SGBD por hora                             │
├─────────────────────────┴──────────────────────────────────────────────┤
│ Tabla: seguimiento por request_id (Frontend → Servidor → Backend)      │
│ Texto alternativo de cada gráfico debajo (accesibilidad)               │
└────────────────────────────────────────────────────────────────────────┘
```

## 6. Matriz de avances

| Responsable | Avance | Evidencia | Pendiente |
|---|---|---|---|
| Frontend | React; 4 eventos propios y 5 en GA4; GA4 activo (`G-985Z4M5MRF`) | Captura: GA4 Tiempo real + `eventos_log` + DevTools Network (`registrar_eventos` 200, `collect` 204) | Exportar GA4 (`npm run exportar:ga4`) |
| Servidor | API Gateway de Supabase; `edge_logs` como Access/Error LOG; herramienta: Logs Explorer | Captura: 5 registros HTTP reales (consulta 2a) y errores 4xx (2b) | Exportar CSV y normalizar |
| Backend | Edge Functions (Deno); logger: `console` JSON + `logs_backend`; 4 eventos | Captura: `ingresar_dni_inicio` / `ingresar_dni_rechazada` (401, 1014 ms) | Probar P04 (login exitoso) |
| SGBD | PostgreSQL (versión: ______); LOG: `postgres_logs` + `pg_stat_statements` | Captura: `select version()`, error controlado `1/0` (4c), INSERT en `logs_backend` (4d) | Exportar y normalizar |
| Integración | Diagrama, formato común, repositorio JSONL, wireframe | Este documento | Script de normalización y dashboard (semana 16) |

## 7. Bloqueos

- Los logs de Vercel en plan gratuito se conservan poco tiempo; por eso el Access LOG se toma del API Gateway de Supabase, por donde pasa todo el tráfico de negocio.
- Supabase no da acceso a los archivos de LOG del servidor ni de PostgreSQL; se usa la exportación autorizada del Logs Explorer (permitido por la guía, sección 14).
- El SGBD no conoce el `request_id`; la correlación con la base de datos es aproximada por fecha y hora.
