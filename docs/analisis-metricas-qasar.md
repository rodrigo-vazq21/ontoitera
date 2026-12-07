# Análisis de métricas y adopción de QASAR

Fecha del análisis: 18 de octubre de 2026

Rama: `feature/qasar-compatible-quality`

## Decisión

QASAR es relevante como modelo de referencia, pero no conviene integrar su
aplicación web como una dependencia directa de OntoItera en esta etapa.

La recomendación es construir una integración **compatible con el enfoque de
QASAR**, local y por fases:

1. corregir la semántica y la agregación de las métricas existentes;
2. completar el catálogo OQuaRE y representar sus subcaracterísticas;
3. incorporar primero la parte de HURON que produce hallazgos accionables;
4. agregar reglas configurables, evidencia por entidad y evolución real;
5. exportar evaluaciones mediante OQUO para interoperar con QASAR u otras
   herramientas sin depender de una API privada.

No se recomienda, por ahora, enviar ontologías automáticamente al sitio de
QASAR. La documentación pública describe una aplicación con autenticación,
carga de archivos e integración con repositorios, pero no publica un contrato
de API estable ni el código del backend. Una integración contra endpoints
internos sería frágil, difícil de probar y agregaría una dependencia externa
para una función que hoy se ejecuta localmente.

## Qué es QASAR y qué aportaría

QASAR no es una métrica aislada. Es una plataforma que integra cuatro marcos:

- **OQuaRE**: métricas estructurales, escala de 1 a 5, características y
  subcaracterísticas de calidad.
- **HURON**: legibilidad humana y buenas prácticas sobre nombres, sinónimos y
  descripciones.
- **OntoEnrich**: regularidades léxicas y su relación con la estructura lógica.
- **Evaluome**: análisis de corpus y agrupamiento de ontologías.

Además, normaliza resultados con **OQUO**, conserva la evolución, permite
reglas y umbrales, y localiza problemas en entidades concretas.

La interfaz actual de OntoItera ya cubre una parte importante del mismo flujo:
calcula métricas, muestra un resumen, persiste evaluaciones por versión,
presenta fórmulas y lista problemas. El beneficio de QASAR no está entonces en
duplicar su pantalla, sino en ampliar y hacer más rigurosa la medición.

## Inventario de la implementación actual

### Medidas y métricas

El gateway Java extrae 19 medidas base sobre axiomas explícitos. Django deriva:

- 7 métricas OQuaRE: `DITOnto`, `NOCOnto`, `CBOOnto2`, `PROnto`, `CROnto`,
  `ANOnto` y `TMOnto`;
- 4 métricas OntoQA: `RR`, `AR`, `IR` y `CR`;
- 5 reglas de hallazgo: clases sin etiqueta y propiedades de objeto/datos sin
  dominio o rango.

Cinco de las siete métricas OQuaRE reciben un puntaje. Las métricas OntoQA y
`CBOOnto2` se muestran como informativas.

### Persistencia y trazabilidad

La base actual tiene decisiones acertadas que deben conservarse:

- cada evaluación guarda la versión del catálogo de cálculo;
- las fórmulas, operandos e interpretaciones viajan con el resultado;
- un puntaje puede ser nulo, sin inventar una calificación;
- las mediciones se anclan a una versión y a un commit;
- un fallo de cálculo se persiste explícitamente;
- se puede calcular el estado en memoria sin persistirlo.

### Presentación

La pantalla muestra resumen general, ocho características, medidas base,
métricas y hallazgos. Permite elegir una versión, pero todavía no representa
gráficamente la evolución. El endpoint de evaluaciones del proyecto existe,
pero no es consumido por el componente de métricas.

## Hallazgos del análisis

### 1. El puntaje general aparenta más cobertura de la que tiene

El `overall_score` promedia siete características evaluadas. Sin embargo, esas
características reutilizan las mismas cinco métricas y omiten las
subcaracterísticas OQuaRE.

Con el mapeo actual, el peso efectivo aproximado dentro del puntaje general es:

| Métrica | Peso efectivo |
| --- | ---: |
| `DITOnto` | 42,9 % |
| `NOCOnto` | 28,6 % |
| `ANOnto` | 11,9 % |
| `PROnto` | 11,9 % |
| `TMOnto` | 4,8 % |

Por lo tanto, el 71,4 % del número presentado como calidad general depende de
la profundidad y la amplitud de la jerarquía. Compatibilidad, mantenibilidad,
fiabilidad y transferibilidad no se evalúan de forma independiente: repiten
`DITOnto` y `NOCOnto`.

QASAR advierte incluso que su propio valor general sólo brinda una idea
superficial y no representa por sí solo la calidad real. En OntoItera, con un
catálogo mucho más pequeño, el riesgo de sobreinterpretación es mayor.

**Recomendación inmediata:** ocultar el puntaje general o rotularlo como
“índice estructural parcial” hasta implementar el modelo completo y publicar
los pesos. No usarlo como criterio de aprobación de una versión.

### 2. El mapeo de métricas a características no es el mapeo OQuaRE

OQuaRE relaciona métricas con 29 subcaracterísticas en su documentación actual;
otras publicaciones armonizadas recopilan todavía más variantes históricas.
OntoItera salta ese nivel y asocia unas pocas métricas directamente a ocho
características. Por ejemplo, el mapeo local asigna `PROnto` a adecuación
funcional y estructura, aunque la documentación oficial actual no lo usa en
esas asociaciones.

El problema no es sólo de completitud: las distintas publicaciones de OQuaRE
han usado definiciones y nombres contradictorios para algunas métricas. El
catálogo debe declarar de qué definición proviene cada fórmula, no sólo decir
“OQuaRE”.

**Recomendación:** modelar `métrica -> subcaracterística -> característica`,
guardar una URI o referencia de definición y versionar por separado fórmulas,
escalas y mapeos.

### 3. `PROnto` usa una medida base con otra semántica

El código local define `property_usages` como la cantidad de aserciones de
propiedades de objeto y datos entre individuos. OQuaRE define el uso de
propiedades a nivel de clase: restricciones o propiedades accesibles desde una
clase.

Esto produce un sesgo importante en ontologías principalmente terminológicas.
Una TBox puede usar propiedades intensamente en restricciones y no tener
ninguna aserción entre individuos; OntoItera contabilizaría cero usos y podría
otorgar a `PROnto` el máximo puntaje.

**Prioridad:** crítica. Debe corregirse antes de ampliar el catálogo.

### 4. `ANOnto` mezcla documentación con cualquier anotación

La medida local suma todas las aserciones de anotación de las clases. La
definición usual de `ANOnto` se centra en etiquetas y comentarios, y HURON
distingue nombres, sinónimos y descripciones por tipo de entidad.

Una ontología con muchas anotaciones técnicas (`deprecated`, `seeAlso`,
proveniencia, identificadores) puede parecer bien documentada aunque no tenga
descripciones legibles.

**Recomendación:** mantener el conteo total como estadística y calcular por
separado cobertura de nombre, descripción y sinónimos.

### 5. Algunos conteos no representan exactamente la fórmula publicada

- `CROnto` usa individuos únicos dividido clases. La fórmula OQuaRE suma
  individuos por clase; un individuo con varias clases puede contar más de una
  vez.
- La riqueza de atributos de OntoQA usa propiedades de datos declaradas
  dividido clases, sin comprobar dominio, herencia o uso por clase.
- Las divisiones por cero retornan cero y luego algunas escalas interpretan ese
  cero como el mejor resultado. Una ontología vacía no debería obtener 5/5.
- Los ciclos se evitan durante el cálculo de profundidad, pero no generan un
  hallazgo específico.

**Recomendación:** devolver `not_applicable` cuando no existe un denominador
válido y separar “no medible” de un valor real igual a cero.

### 6. Los hallazgos no permiten localizar ni corregir el problema

Cada hallazgo contiene un conteo, pero no las IRIs de las entidades afectadas.
QASAR presenta entidad, causa, severidad, entidades asociadas y recomendación.

Para un ciclo iterativo asistido por IA, la lista de IRIs es más útil que sumar
otra métrica global: permite navegar al editor, corregir y verificar el efecto
en el siguiente commit.

**Recomendación:** priorizar evidencia por entidad y enlaces al editor antes de
añadir indicadores que sólo produzcan otro número.

### 7. La evolución está almacenada pero no está visualizada

Existe persistencia por versión y un endpoint histórico, pero el frontend sólo
permite elegir una versión. Falta la serie temporal que permitiría observar si
una intervención mejoró o empeoró una métrica. Esa comparación es central tanto
en QASAR como en la propuesta de tesis.

**Recomendación:** gráfico por métrica/característica con aviso cuando cambia la
versión del catálogo de cálculo. No unir en una misma serie valores calculados
con definiciones distintas.

## Evaluación de alternativas

| Alternativa | Beneficio | Costo/riesgo | Decisión |
| --- | --- | --- | --- |
| Integrar el sitio QASAR mediante endpoints internos | Catálogo amplio rápidamente | Sin API pública; autenticación, privacidad, disponibilidad externa, cambios no controlados | No recomendable |
| Añadir la GitHub Action `oquare-metrics` | Referencia externa y 19 métricas | Analiza archivos del repositorio, no las ontologías dinámicas de los proyectos; Java y Python adicionales; genera archivos | Útil sólo como prueba de conformidad en CI |
| Ejecutar las herramientas abiertas de cada marco como procesos separados | Mayor fidelidad al ecosistema | Operación compleja, formatos diferentes, licencias y tiempos de ejecución | Posible a largo plazo |
| Implementar un catálogo local compatible con QASAR/OQUO | Control, trazabilidad, sin subir datos, buena integración con versiones | Requiere validar cuidadosamente fórmulas y mantener el catálogo | Recomendado |
| Mantener el estado actual | Costo cero | Puntaje general engañoso y una métrica OQuaRE usa una base incorrecta | No recomendable |

## Plan propuesto

Las estimaciones son de esfuerzo de desarrollo y pruebas, no de calendario.

### Fase 0 - Corregir la base (2 a 4 días)

- crear catálogo `2.0` sin alterar evaluaciones históricas;
- corregir el uso de propiedades a nivel de clases/restricciones;
- separar etiquetas, comentarios y otras anotaciones;
- devolver `not_applicable` para denominadores inválidos;
- documentar origen y versión de cada definición;
- renombrar u ocultar el puntaje general parcial;
- agregar ontologías OWL pequeñas como fixtures de referencia.

**Criterio de salida:** cada métrica tiene una fórmula, una fuente, una escala,
un caso normal y casos límite comprobables.

### Fase 1 - OQuaRE completo y subcaracterísticas (5 a 8 días)

- completar las 19 métricas derivadas;
- extraer en Java restricciones, usos por clase, ancestros y caminos;
- representar subcaracterísticas en el payload y la interfaz;
- usar un catálogo declarativo en lugar de asociaciones dispersas en código;
- validar una muestra de ontologías contra la implementación oficial de
  OQuaRE.

La GitHub Action oficial puede usarse aquí como oráculo de prueba sobre
fixtures versionados, no como motor de producción.

### Fase 2 - HURON acotado y hallazgos accionables (3 a 5 días)

- cobertura de nombre canónico por clase y propiedad;
- cobertura de descripción;
- cobertura de sinónimos cuando la ontología declare las propiedades léxicas;
- hallazgos con IRI, tipo de entidad y recomendación;
- navegación desde el hallazgo a la entidad en el editor.

Esta fase tiene la mejor relación beneficio/costo después de corregir la base:
mejora la comprensión para expertos de dominio y genera acciones concretas.

### Fase 3 - Reglas y evolución (4 a 7 días)

- reglas configurables por proyecto con umbrales y severidad;
- gráfico de evolución de métricas y características;
- comparación antes/después de una iteración de enriquecimiento;
- advertencias cuando dos evaluaciones usan catálogos distintos.

### Fase 4 - Exportación OQUO (2 a 4 días)

- serializar evaluación, medidas, observaciones e incidencias en Turtle o
  JSON-LD conforme a OQUO;
- conservar IRIs estables para métricas, escalas y entidades evaluadas;
- exponer una descarga desde la API y la interfaz.

Esto da interoperabilidad real con el ecosistema QASAR sin atar OntoItera a su
infraestructura.

### Fase 5 - Funciones a diferir

- **OntoEnrich**: requiere tokenización, normalización léxica, manejo de idioma
  y comparación entre léxico y axiomas. Estimación: varias semanas.
- **Evaluome**: sólo aporta valor con un corpus suficientemente grande y
  comparable; no es prioritario para proyectos con una o pocas ontologías.
- **Conexión automática con QASAR**: reconsiderar únicamente si sus autores
  publican una API soportada, autenticación de servicio, límites, política de
  datos y versionado de resultados.

## Alcance recomendado para la tesis

El MVP de la propuesta pide un conjunto reducido de métricas, trazabilidad y
comparación entre iteraciones. Implementar toda la plataforma QASAR desviaría
esfuerzo hacia análisis de corpus y léxico avanzado que no son el núcleo del
framework neurosimbólico.

El alcance equilibrado es completar las fases 0, 2 y 3, y luego sumar la fase 1
si el tiempo lo permite. La exportación OQUO es un buen resultado académico si
se busca demostrar interoperabilidad; OntoEnrich y Evaluome pueden quedar como
trabajo futuro.

## Criterios para una decisión futura de integración directa

Sólo debería abrirse una conexión de producción con QASAR si se cumplen todos
estos puntos:

- API pública y versionada;
- mecanismo documentado de autenticación de servicio;
- términos claros sobre almacenamiento y eliminación de ontologías;
- formato de resultados estable, preferentemente OQUO;
- posibilidad de consultar progreso y reintentar trabajos;
- límites de tamaño y tasa conocidos;
- entorno de prueba o fixtures reproducibles;
- estrategia local cuando el servicio no esté disponible.

## Fuentes principales

- Nicolás-Martínez et al., *Assessing Ontology Quality With QASAR*, FOIS 2025:
  <https://ceur-ws.org/Vol-4111/Demo_Paper_3.pdf>
- Sitio oficial de QASAR: <https://semantics.inf.um.es/qasar>
- Repositorio oficial OQuaRE: <https://github.com/tecnomod-um/oquare>
- Métricas OQuaRE: <https://github.com/tecnomod-um/oquare/blob/main/oquare_docs/quality_metrics.md>
- Modelo de calidad OQuaRE: <https://github.com/tecnomod-um/oquare/blob/main/oquare_docs/quality_model.md>
- GitHub Action oficial de OQuaRE: <https://github.com/tecnomod-um/oquare-metrics>
- Ontology QUality Ontology (OQUO): <https://github.com/tecnomod-um/oquo>
- Reiz y Sandkuhl, *Harmonizing the OQuaRE Quality Framework*, ICEIS 2022.
