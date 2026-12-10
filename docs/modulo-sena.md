# Módulo SENA · aprendices

Fuente: *Guía módulo SENA* (Karen), reuniones del 9-nov y 1-dic, el Excel
*INDICADOR ATRACCION SENA* (hojas SENA, Tetris y Consecutivos) y las respuestas
de Karen del 9-dic (mora mensual, cupos universitarios por empresa, caja
obligatoria, avisos de inicio a 90 y 30 días, analistas SENA configurables).

El módulo maneja la cuota de aprendices de cada empresa, las solicitudes de los
líderes, el registro público de aprendices, su seguimiento hasta el fin del
contrato y el reemplazo a tiempo, para no pagar monetización por mora.

## Pantallas

| Ruta | Quién | Qué hace |
|---|---|---|
| `/sena` | analista, coordinador, admin | Panel con pestañas: **Resumen** (cuota por empresa, cumplimiento, alertas, cupos universitarios, hoja Tetris), **Aprendices** (filtros, Excel, importar del Excel, registrar), **Solicitudes**, **Bolsa de HV**, **Terminaciones**, **Instituciones** y **Configuración**. La pestaña va en `?tab=`. |
| `/sena/solicitud` | líder, gh y Atracción | Formulario de solicitud de aprendiz. No pide comisiones ni garantizado; el salario sale de la etapa. `?reemplaza=<aprendizId>` lo llena para un reemplazo. Atracción puede crearla a nombre de un líder. |
| `/mis-aprendices` | líder, gh y Atracción (cada uno ve lo suyo) | Aprendices del usuario con sus fechas de fin, aprendices de su unidad, cupos universitarios abiertos por empresa, estado de sus solicitudes y botón **Crear reemplazo**. |
| `/aprendices/registro[?vacante=id]` | público (sesión anónima + Turnstile) | Registro del aprendiz: datos, formación, modalidad, fecha de inicio, instructor, contacto para la carta de aval, HV en PDF y Habeas Data. |
| `/vacantes/:id` (si `es_aprendiz`) | como cualquier vacante | Tarjeta **Solicitud de aprendiz**: datos SENA, copiar el enlace de registro, editar la solicitud y asignar o reasignar la analista SENA. Se ocultan *Editar identificación*, *Corregir cargo* y *Editar condiciones*. |
| Portal del candidato | aprendiz contratado | Tarjeta **Mi contrato de aprendizaje**: registra su tutor, descarga contrato, ARL y afiliaciones, y los envía a su institución con un clic. |

Las solicitudes de aprendiz **no aparecen** en los tableros generales (Vacantes,
Dashboard, Seguimiento, Mis vacantes, Mis áreas, Vacantes abiertas,
Aprobaciones). Se filtran en el cliente con `!v.es_aprendiz`.

## Flujo

1. **Solicitud.** La crea el líder (o una analista a su nombre) con la callable `crearSolicitudAprendiz`.
   - Es una `vacante` con `es_aprendiz: true`.
   - Consecutivo `AP-{ET|CU|IG|LT}-n`, con contador global `contadores/AP` que arranca en `consecutivo_inicial`.
   - Nace en estado `aprobada`, sin revisión de GH (`aval_no_requiere`).
   - Si es reemplazo, el aprendiz reemplazado queda con `reemplazo.estado = en_proceso`.
   - Si es reemplazo, se rechaza la solicitud cuando el reemplazo de ese aprendiz ya se contrató, cuando está marcado "no requiere" o cuando otra solicitud abierta ya lo cubre. Esto se valida dentro de la transacción.
   - Si es reemplazo, el líder solo puede pedir el reemplazo de sus propios aprendices.
   - Se asigna sola a una de las **analistas SENA** de Configuración: la que tenga menos solicitudes de aprendiz abiertas. Si no hay analistas configuradas, queda sin asignar.
   - Se avisa por correo a las analistas SENA y por campana a la asignada.
   - El equipo SENA puede reasignarla con `asignarAnalistaSena` (en el flujo general solo coordinación asigna).
2. **Edición.** Solo Atracción, con `editarSolicitudAprendiz`. Exige una observación.
   - Si cambia la empresa, recalcula el prefijo AP.
   - Si la solicitud deja de reemplazar a un aprendiz (porque cambió el aprendiz o el motivo), el reemplazo de ese aprendiz vuelve a `pendiente`.
   - Deja novedad y actualiza las postulaciones.
3. **Registro público.** `registrarAprendizPostulante` decide:
   - El formulario pregunta el estado de formación como en la Guía: *etapa lectiva*, *etapa productiva* o *ya terminé mi formación* (`estado_formacion` = `estudiando` + `etapa`, o `terminado`).
   - **No viable** si la modalidad no es *contrato de aprendizaje* o si ya terminó la formación. Recibe un correo de agradecimiento con el texto de Configuración.
   - **Bolsa** si es viable pero inicia en más de `dias_inicio_pronto` días, o si no llegó por una solicitud abierta.
   - **Postulado** si llegó por el enlace de una solicitud abierta.

   Una sola inscripción por persona (dedupe por tipo y número de documento; en CC/TI se ignoran puntos y espacios): si ya existía, se actualiza su `perfil_aprendiz` y no se pisan sus datos de contacto. La respuesta nunca dice si la persona ya existía.
4. **Proceso.** Se usa el pipeline normal de la vacante. La carpeta de un aprendiz:
   - pide *registro en aprendizaje* y *carta aval* (obligatorios);
   - no pide certificaciones laborales;
   - pide la afiliación a la caja de compensación (obligatoria: con la reforma laboral los aprendices cotizan).
5. **Contratación.** Al pasar la postulación a `contratado`, el trigger `onPostulacionAprendizContratado`:
   - crea `aprendices/post_{postulacionId}`;
   - marca el reemplazo como `cubierto`;
   - pone al candidato como `vinculado` en la bolsa.

   Cuando GH sube contrato, ARL, EPS o caja, `onDocContratacionAprendiz` le envía al aprendiz el enlace del portal.
6. **Seguimiento.** En el panel:
   - etapa lectiva/productiva, meses transcurridos y bitácora cada `meses_bitacora`;
   - observaciones y cambios con historial (subcolección `aprendices/{id}/historial`).
7. **Fin y reemplazo.**
   - A `meses_alerta_fin` del fin, la analista envía el recordatorio al líder (`enviarRecordatorioReemplazoAprendiz`) con el enlace prellenado.
   - Al terminar o retirarse el aprendiz empieza el plazo de reemplazo: `dias_habiles_reemplazo` (20) días hábiles, sin fines de semana ni festivos.
   - Pasado el plazo cuenta la **mora**. El SENA cobra mensual por cada aprendiz que falte: 1 SMMLV por cada mes de mora, y cada mes que empieza cuenta completo (estimado conservador). El panel muestra los días, los meses de cobro, el costo acumulado y el costo mensual en curso.
8. **Alertas.** `alertasSena` corre a diario a las 7:00 (Bogotá) y escribe a las analistas solo lo nuevo, con el resumen completo los lunes. Revisa:
   - mora;
   - plazo de reemplazo a ≤ 5 días hábiles;
   - fines en ≤ `meses_alerta_fin` sin aviso al líder;
   - bitácoras vencidas;
   - convenios por vencer;
   - HV de la bolsa que pueden iniciar en ≤ `dias_aviso_inicio` (90) días y otra vez en ≤ `dias_inicio_pronto` (30) días;
   - bolsa por recontactar (cada `meses_recontacto_bolsa`).

   Las alertas van a las analistas SENA de Configuración (su correo se toma de su usuario); si no hay, a coordinación.

   El estado de lo ya avisado queda en `sena_config/alertas_estado`. Desde Configuración se puede simular sin enviar.

## Datos

| Colección / campo | Contenido |
|---|---|
| `vacantes` (`es_aprendiz: true`) | Solicitud de aprendiz. Campos SENA:<br>• `tipo_aprendiz`, `etapa_aprendiz`, `programa_aprendiz`, `nivel_formacion`, `duracion_meses_aprendiz`<br>• `motivo_aprendiz` (reemplazo / cupo_nuevo / compensacion), `reemplaza_aprendiz_id`, `reemplaza_a_nombre`<br>• `funciones_aprendiz`, `fecha_inicio_deseada`, `salario_lectiva`, `salario_productiva`<br>• `empresa_servicio_*`, `cupo_cubre`<br>`cargo_id` es sintético: `APRENDIZ_SENA` o `APRENDIZ_UNIVERSITARIO`. |
| `aprendices/{id}` | Aprendiz vinculado:<br>• empresa, unidad, líder (`lider_uid`), institución, programa, tipo<br>• fechas `yyyy-MM-dd`: ingreso, inicio productiva, fin de contrato, retiro<br>• estado (activo / finalizado / retirado), motivo de retiro<br>• `reemplazo {estado, vacante_id, vacante_consecutivo, cubierto_en}`<br>• `ultima_bitacora`, `recordatorio_reemplazo_enviado_en`<br>Id `post_{postulacionId}` si nació de una contratación. |
| `aprendices/{id}/historial` | Bitácora y cambios. Solo se crea, no se edita. |
| `instituciones/{id}` | Convenios:<br>• nombre, tipo, activa<br>• fechas del convenio y archivo en Storage `sena_convenios/{id}/`<br>• programas<br>• contacto para la carta de aval |
| `sena_config/general` | Configuración editable por Atracción:<br>• cuotas por empresa (con sus cupos universitarios) con historial y motivo<br>• SMMLV, % lectiva<br>• plazos y alertas (`dias_aviso_inicio`, `dias_inicio_pronto`…)<br>• `analistas_sena [{uid, nombre, email}]`<br>• texto para no viables<br>• consecutivo inicial |
| `sena_config/resumen_publico` | Lo escribe el servidor y no tiene datos personales: activos por empresa y unidad, y cupos universitarios por empresa (Lap Technologies va con la clave LAP aunque en el catálogo sea SLP). Lo leen los líderes. |
| `sena_config/alertas_estado` | Lo escribe el servidor: alertas ya enviadas. |
| `candidatos` | Campos de aprendiz:<br>• `es_aprendiz`<br>• `perfil_aprendiz` (último registro)<br>• `bolsa_aprendiz {estado, motivo, fecha_disponibilidad, proximo_recontacto, ultimo_aviso}`<br>Subcolección `registros_aprendiz`: auditoría de cada registro público, con IP en hash. |
| `postulaciones` | Campos de aprendiz:<br>• `es_aprendiz`<br>• `aprendiz_tutor {nombre, telefono, correo}`<br>• `aprendiz_envio_institucion` (último envío de documentos y conteo diario) |

## Valores por defecto (Configuración)

- **Cuotas SENA:** CUM 18, EQT 13, ING 4, LAP 2.
- **Cupos universitarios (por empresa):** CUM 4, EQT 3, ING 1, Lap Technologies no tiene.
- **Salarios:** SMMLV 1.750.905; etapa lectiva al 75 %.
- **Plazos:**
  - aviso de fin: 3 meses antes;
  - reemplazo: 20 días hábiles; después, mora de 1 SMMLV por mes por aprendiz;
  - bitácora: cada 3 meses;
  - recontacto de la bolsa: cada 3 meses;
  - avisos de inicio de la bolsa: 90 y 30 días antes (quien inicia en ≤ 30 días entra directo al proceso);
  - alerta de convenio: 60 días antes.
- **Analistas SENA:** se eligen en Configuración (hoy Catalina y Camila, según Karen).

## Seguridad

- Ningún cliente puede crear una vacante con `es_aprendiz: true` ni cambiar ese campo: la crean las callables.
- `aprendices`:
  - leen Atracción, GH y el líder dueño (`lider_uid`);
  - escriben solo las analistas, coordinación y admin.
- El registro público valida Turnstile en el servidor. La HV tiene que estar en `cvs/aprendices/` de este bucket.
- El portal del aprendiz:
  - exige token y cédula;
  - envía los documentos a la institución como adjuntos, no como enlaces permanentes;
  - limita los envíos a uno cada 5 minutos y 5 por día.

## Carga inicial

En **Panel SENA → Aprendices → Importar Excel** se carga el *INDICADOR ATRACCION SENA .xlsx*:

- Lee las hojas SENA y Tetris por el nombre de las columnas.
- Convierte los prefijos ET/CU/IG/LT en EQT/CUM/ING/LAP.
- Los `PENDIENTE` quedan finalizados con el reemplazo pendiente, o cubierto si ya tienen integrante. En el indicador esas filas no traen *NOMBRE DEL APRENDIZ*: el aprendiz que terminó está en *Reemplaza a* (el documento, el contacto y las fechas de la fila son suyos; se verificó contra las hojas Indicadores y Seguimiento proceso). La fecha de retiro es *Fecha Contrato Hasta*.
- Las filas con datos pero sin nombre, o sin empresa, salen en la vista previa como no importables, para completarlas a mano.
- El líder se busca entre los usuarios (líder, gh, gerente, coordinación, admin). En el indicador viene con el nombre completo y en la plataforma como nombre + apellido, así que casi nunca coincide exacto (0 de 20 con el archivo del 9-dic): se acepta si todas las palabras de uno están en el otro (mínimo 2) y un solo usuario cumple (10 de 20; los otros 10 no comparten más de una palabra con ningún usuario). La vista previa muestra el líder de cada fila y marca los que quedan sin usuario, para asignarlos en Editar.
- La unidad se busca en el catálogo por nombre; "INGENERGIA X" del indicador equivale a "IG X".
- Deduplica por documento o nombre y muestra una vista previa antes de guardar.
