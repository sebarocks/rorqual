# AGENTS

Este repositorio separa la documentación de usuario de la documentación de desarrollo.

## Dónde está cada cosa

- `docs/` — documentación de usuario vigente: guías de uso, capacidades, proveedores y versiones.
- `dev-docs/` — registro de desarrollo y material provisional: guías, proceso, diseño, decisiones,
  deuda, planes, notas y archivo histórico.
- `.scratch/` — evidencia temporal de smokes y revisiones; no es código del proyecto.
- `research/` — clones y material de estudio; no se versiona. El kit de A2UI no depende de esta
  carpeta: su contrato es [`dev-docs/a2ui/kit.md`](dev-docs/a2ui/kit.md).

## Antes de tocar código

1. Lee [`dev-docs/README.md`](dev-docs/README.md).
2. Lee [`dev-docs/metodologia.md`](dev-docs/metodologia.md).
3. Consulta la deuda abierta en [`dev-docs/deuda.md`](dev-docs/deuda.md); el trabajo se registra en
   `dev-docs/development-log.md`.
4. Consulta la decisión (`D`) que gobierna el área en
   [`dev-docs/decisiones.md`](dev-docs/decisiones.md); el log solo la menciona y no registra estado.

## Reglas

- No escribas planes, decisiones, deuda ni historia en `docs/`: eso va a `dev-docs/`.
- No presentes un documento de desarrollo como guía de usuario.
- No reescribas `dev-docs/archive/`: es historia.
- Una decisión de producto o contrato se escribe con su `D` en `dev-docs/decisiones.md`; una deuda,
  con su `P` y su condición de cierre en `dev-docs/deuda.md`.
- No muevas documentos entre `docs/` y `dev-docs/` sin justificarlo en el cambio.
- Los cambios de documentación y método no son decisiones `D`: se anotan en el documento y en
  `dev-docs/development-log.md`. El `CHANGELOG.md` registra solo cambios de versión (al preparar una
  release), no cambios individuales por commit.

## Antes de cerrar

- Si el cambio toca código o configuración de paquetes, `deno task verify` en 0, con el código de
  salida real (los cambios puramente documentales no requieren `check` ni `verify`; basta revisar
  enlaces y claridad).
- `dev-docs/decisiones.md`, `dev-docs/deuda.md` y `dev-docs/development-log.md` actualizados; el log
  no lleva estado.
- `CHANGELOG.md` actualizado solo al preparar una release (cambio de versión).
- Documentación viva (`docs/`, `dev-docs/`) actualizada.
- Deuda abierta o cerrada anotada en `dev-docs/deuda.md`.
