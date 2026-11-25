# archify — diagramas de arquitectura de ViceRides

Carpeta raíz de los diagramas interactivos generados con la skill **`archify`**.
Sigue la misma idea que Payroll-Backend: los **entregables sí se versionan** y la
**suciedad temporal no**.

```
archify/
  vicerides-backend-architecture.json         fuente editable (spec de archify)
  vicerides-backend-architecture.html         artefacto entregado (NO editar a mano)
  vicerides-backend-architecture.visual-check.*   evidencia de navegador (PNG/JSON/HTML)
  tmp/                                        suciedad temporal (IGNORADA por git)
```

- **`archify/*.json`** — fuente editable del diagrama. Es lo único que se edita a
  mano; el HTML se **regenera** desde aquí.
- **`archify/*.html`** — artefacto entregado y autocontenido (visor interactivo:
  temas, zoom, búsqueda, foco, exportaciones). No se edita a mano.
- **`archify/*.visual-check.*`** — evidencia de navegador que produce
  `visual-check` (capturas PNG por viewport/tema, más el JSON/HTML del informe).
- **`archify/tmp/`** — staging temporal de las herramientas (`validate`,
  `deliver`, `preview`). Está en `.gitignore`; solo se conserva `tmp/.gitkeep`.

## Cómo generar / actualizar un diagrama

La skill `archify` manda. Con el binario de la skill (`<archify>` = ruta de la
skill, p. ej. `~/.agents/skills/archify`):

```bash
# 1. Editar archify/vicerides-backend-architecture.json (no el HTML).
# 2. Validar con el perfil showcase: exige 9/9 checks, 0 errores, 0 warnings.
node <archify>/bin/archify.mjs validate architecture \
  archify/vicerides-backend-architecture.json --quality showcase --json

# 3. Entregar (congela la spec y escribe el HTML de forma atómica).
node <archify>/bin/archify.mjs deliver architecture \
  archify/vicerides-backend-architecture.json archify/vicerides-backend-architecture.html \
  --quality showcase --json

# 4. Evidencia de navegador (no modifica el HTML entregado).
node <archify>/bin/archify.mjs visual-check \
  archify/vicerides-backend-architecture.html --json
```

Comprobación del entorno (sin instalar nada):

```bash
node <archify>/bin/archify.mjs doctor
```

## Tipos de diagrama

`architecture`, `workflow`, `sequence`, `dataflow` y `lifecycle`. Cada diagrama
nuevo se guarda aquí con el nombre `<asunto>-<tipo>.json` / `.html` (por ejemplo
`auth-service-sequence.json`, `etl-dataflow.json`).

## Regla de actualización

Cada cambio **importante** de topología o flujo debe refrescar el diagrama en el
mismo commit que el código (mover/crear/borrar un servicio o subsistema, cambiar
`/execute`, los clientes gRPC, la conexión a la BD o el arranque). Si el código y
el diagrama difieren, la tarea no está cerrada.
