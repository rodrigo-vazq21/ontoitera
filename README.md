# prgrado_owl

Proyecto de tesis con backend Django, frontend React/Vite y un gateway Java para trabajar con ontologias OWL.

## Estructura

- `django-app/`: backend Django. Expone la API OWL y la API de autenticacion.
- `frontend/`: interfaz React/Vite. Incluye las pantallas de login y registro, y el panel de proyectos con edicion de ontologias, vista de grafo, metricas de calidad, auditoria y enriquecimiento.
- `java-gateway/`: servicio Java usado por Django para operaciones OWL.

## API de calidad ontologica

El gateway Java extrae medidas base desde la ontologia cargada y Django calcula
un subconjunto de indicadores OQuaRE y OntoQA. La respuesta incluye el valor, la
formula, sus operandos y la interpretacion.

Una evaluacion pedida a mano mide el estado actual en memoria, incluido lo que
todavia no se guardo. Ademas, cada guardado de la ontologia deja registradas sus
metricas, asi que queda el historico de como fue evolucionando la calidad a lo
largo de una version. Si la medicion falla, se guarda el intento con el motivo
en lugar de perderse.

Endpoints (requieren sesion y pertenecer al proyecto):

- `POST /api/quality/versions/<version_id>/evaluate/`: calcula la calidad del estado actual.
- `GET /api/quality/versions/<version_id>/evaluation/`: ultima medicion guardada de una version.
- `GET /api/quality/projects/<project_id>/evaluations/`: historico de mediciones del proyecto.

Metricas iniciales: DITOnto, NOCOnto, CBOOnto2, PROnto, CROnto, ANOnto y
TMOnto (OQuaRE), junto con RR, AR, IR y CR (OntoQA). El informe tambien incluye
hallazgos sobre etiquetas y dominios/rangos ausentes.

El resultado agrega las metricas en las ocho caracteristicas del modelo OQuaRE.
Cuando una caracteristica no posee evidencia automatica suficiente devuelve
`score: null` y `status: not_evaluated`; no se inventan valores para completar
los graficos.

## Auditoria y trazabilidad

Cada proyecto tiene un historial unico y consultable con lo que se hizo, quien
lo hizo y cuando. Conviven ahi los eventos del proyecto (creacion, edicion,
altas y bajas de participantes, cambios de rol) y los de la ontologia.

Las ediciones de la ontologia se registran con su detalle —que se agrego,
elimino o modifico y sobre que entidad— agrupadas bajo el guardado que las
incorporo. Los cambios se acumulan mientras dura la sesion de edicion: si el
trabajo se descarta, su registro se descarta con el.

Cada cambio se muestra como un axioma y no como una entidad: **sujeto,
relacion y objeto** (`Food` · equivalente a · `Hot or Medium or Mild`), con el
ambito que afecta —la ontologia, una entidad entera, un axioma, o un axioma
general sin entidad duena—. Cada entidad lleva su tipo y su IRI con prefijo, y
se nombra con el mismo modo "Mostrar como" que el editor. Cada fila se puede
abrir para ver el axioma en Manchester y en sintaxis funcional.

Los prefijos del documento se guardan con cada entrada (`metadata.document`),
asi que un guardado se lee con los de su ontologia aunque hoy este cargada
otra, sin volver a leer su `.owl`. Se toman del gateway al guardar, importar o
guardar un enriquecimiento; una restauracion copia los del guardado al que
vuelve. Los nombres por etiqueta, en cambio, siguen saliendo de la ontologia
cargada. Si una IRI no tiene ningun prefijo conocido, la opcion de verla con
prefijos queda deshabilitada.

Lo que fue una sola operacion se ve como una sola fila: mudar un espacio de
nombres (cientos de renombres), fusionar dos entidades (los axiomas que movio),
o cambiar el valor de una anotacion (la que salio y la que entro). Sus cambios
se ven al entrar a esa fila. Por dentro se guardan las mismas filas de siempre,
colgadas de la de la operacion, asi que la restauracion las sigue leyendo igual.

Anotar un axioma (el "@" del editor) tambien es una operacion. En OWL las
anotaciones de un axioma son parte del axioma, y la OWL API no modifica
axiomas: anotar uno es sacarlo y poner el anotado. Sin agruparlas, las dos filas
decian que se borro y se creo lo mismo, o —con una anotacion— que su valor paso
a ser el mismo valor. Ahora es una fila "Anotaciones del axioma": el axioma se
lee como siempre y debajo van las anotaciones que entraron y las que salieron.
Cualquier axioma anotado lleva ademas una marca con cuantas tiene, y al abrir la
fila se listan.

Cada entrada admite una justificacion, editable por los roles que tengan el
permiso correspondiente. El historial se filtra por tipo de evento, usuario,
fechas, version y texto libre, y se exporta a CSV.

El historial esta agrupado por version: cada una abre con una fila que dice
cual es, si esta en curso, esperando aprobacion o cerrada (cuando y quien la
aprobo) y cuantos guardados tiene, y arriba se ve cual es la actual. Cada
entrada pertenece a una version: un guardado por su commit, un evento del ciclo
de versiones por la version que nombra —el cierre aprobado es de la que
cierra—, y el resto por la fecha, desde que empieza una version hasta que
empieza la siguiente.

Endpoints (requieren sesion y pertenecer al proyecto):

- `GET /api/audit/projects/<project_id>/history/`: historial filtrable y paginado.
- `GET /api/audit/projects/<project_id>/history/<entry_id>/`: detalle de una
  entrada, con el guardado anterior y el siguiente del mismo archivo.
- `GET /api/audit/projects/<project_id>/history/<entry_id>/changes/<change_id>/`:
  los cambios de una operacion, paginados y con busqueda.
- `GET /api/audit/projects/<project_id>/history/filters/`: valores disponibles para filtrar.
- `GET /api/audit/projects/<project_id>/history/export/`: exportacion a CSV.
- `PATCH /api/audit/projects/<project_id>/history/<entry_id>/justification/`: justificar una entrada.

El cierre de una version es de dos pasos: primero se solicita y despues se
aprueba, aun cuando quien solicita tenga permiso para aprobar. Queda registrado
quien pidio el cierre y quien lo resolvio. Al pedirlo, a todos los que pueden
aprobar versiones —menos a quien lo pidio— les llega una notificacion: mientras
el cierre espera, nadie puede editar el proyecto.

Desde el historial se puede **restaurar** el estado de un guardado anterior, con
el permiso `REVERT_ONTOLOGY` (administrador e ingeniero de ontologia). Restaurar
la v0.3 no devuelve a la v0.3: crea un guardado nuevo con su contenido. La
historia no se toca, porque de cada commit cuelgan un tag, una fila y entradas de
auditoria, y mover la rama los dejaria a todos mintiendo.

Se restaura el contenido del archivo y no se revierte el commit: un `.owl` es un
XML de una sola pieza, y una fusion a tres bandas puede dejar marcadores de
conflicto adentro, o sea algo que ni siquiera parsea.

Antes de confirmar se muestra que cambiaria, comparando los axiomas de los dos
estados. Ese diff es tambien lo que se audita, asi que una restauracion queda
registrada con su detalle igual que una edicion a mano. Exige tener el modo
edicion y no tener cambios sin guardar: restaurar pisa el archivo para todos.

Endpoints de restauracion:

- `GET /api/versioning/commits/<commit_id>/revert/preview/`: que cambiaria, sin tocar nada.
- `POST /api/versioning/commits/<commit_id>/revert/`: restaura ese estado.

La vista previa se calcula una vez y se pagina desde una cache en archivos
(`DIFF_CACHE_DIR`), con el HEAD del repositorio en la clave: cambiar de pagina o
buscar no la vuelve a calcular. Las altas, las bajas y los renombres sueltos se
paginan juntos; los renombres que mudan un espacio de nombres se resumen en una
linea por mudanza.

Una edicion a mano se audita por lo que le paso al modelo y no por lo que se
pidio: el gateway escucha los cambios de axiomas que la OWL API aplica y lleva
el neto desde el ultimo guardado. Agregar algo que ya existia no deja nada,
agregar y quitar lo mismo se cancela, y borrar una clase anota cada axioma que
se llevo. Los renombres y la cabecera no son cambios de axiomas, asi que se
anotan aparte. Guardado y restauracion producen el mismo diff y se auditan con
el mismo codigo.

Limitaciones conocidas: no hay politica de purga del historial, y el neto se
mide contra el ultimo guardado hecho desde la aplicacion: un commit hecho a mano
en el repositorio del proyecto no figura en la auditoria, y al restaurar sobre
ese rango se cae al diff entre archivos del gateway. Los guardados anteriores a
la vista de sujeto, relacion y objeto se muestran con la descripcion que tenian,
y las operaciones solo se agrupan desde el diario de una sesion: comparando dos
archivos no hay forma de saber que fue una sola operacion.

## Actualizacion en vivo

Cuando varias personas trabajan en el mismo proyecto, cada pantalla se entera
sola de lo que hacen las demas, en pocos segundos y sin recargar:

- **Edicion**: al lado del boton Editar se ve quien tiene el modo edicion y
  desde cuando. Cuando lo suelta, el boton se habilita y se avisa un momento
  que quedo libre. Quien lo tenia y lo perdio —vencio y otra persona lo tomo—
  se entera en el acto, sin esperar al proximo heartbeat. Quien mira el editor
  sin editar sigue viendo los cambios en curso del que edita. Salir del
  proyecto —a la lista con la casita o la ruta, a configuracion, o cerrando
  sesion— suelta el modo edicion, para no dejar a los demas esperando el
  vencimiento; si hay cambios sin guardar, se pregunta antes, porque soltarlo
  los descarta.
- **Razonador**: cada persona prende el suyo, y quienes eligen el mismo
  comparten la instancia. Una edicion lo deja desactualizado, a la vista y
  marcado, hasta sincronizar; sincronizar lo recalcula para todos los que lo
  comparten, y sus pantallas se ponen al dia solas. Mientras alguien edita, lo
  que se calcula lo decide esa persona: los demas no pueden sincronizar, y
  prender un razonador es sumarse al que ya este prendido, sin recalcularlo; si
  nadie tiene prendido ese, hay que esperar a que deje el modo edicion.
  Calcular ocupa el proyecto mientras dura, y quien edita no tiene por que
  esperar por un pedido ajeno.
- **Grafo**: si la ontologia cambia, lo dibujado se pone al dia en el lugar: se
  van los nodos que ya no existen, los demas toman su nombre y su cuenta de
  vecinos de ahora, y un aviso al pasar dice con los cambios de quien. Lo nuevo
  entra solo donde el lienzo ya lo mostraba todo: una clase raiz nueva, si
  estaban dibujadas todas las raices, y un vecino nuevo de un nodo que tenia
  todos los suyos a la vista (hasta 40). En un lienzo armado a mano, el nodo
  que gano vecinos lo muestra en su cuenta y se lo expande. Si el
  proyecto pasa a otra ontologia el lienzo no cambia solo, porque lo dibujado y
  las vistas guardadas son de la anterior: se avisa y se ofrece abrir la nueva.
  Las vistas que guardan, cambian o borran los demas aparecen solas en el
  selector; si se borra la que estaba abierta, el lienzo queda como esta.
- **Informacion general**: las preguntas de competencia que crean, editan o
  borran los demas aparecen solas, sin pisarle el texto a quien esta editando
  una. La lista de ontologias se actualiza cuando alguien carga o elige otra.
  Quien gestiona participantes ve tambien las invitaciones sin responder, ahi y
  en la edicion del proyecto: se van solas cuando alguien acepta, rechaza o las
  cancela.
  Los datos del proyecto y sus integrantes llegan con el pulso de la cuenta
  (ver abajo).
- **Auditoria**: en la primera pagina y sin filtros, las entradas nuevas
  aparecen solas y resaltadas. En otra pagina o filtrando, la lista no se mueve
  y una pastilla avisa que hay eventos nuevos.
- **Metricas**: la medicion que deja un guardado aparece sola si se esta
  mirando esa version. Si en pantalla hay un calculo hecho a mano no se lo
  pisa: se ofrece ver la guardada. Un calculo a mano sobre la ontologia actual
  avisa cuando alguien la edita despues, y ofrece recalcular. El selector de
  ontologia y la lista de versiones siguen al modo edicion y a los cierres de
  version. La medicion se detecta por su propio id y no por el historial: la
  entrada del guardado se escribe antes de medir, y medir lleva segundos.

Cada pestania abierta en un proyecto consulta un **pulso** cada 2,5 segundos:
una foto barata de lo que cambia (la revision de la ontologia en memoria, quien
tiene el modo edicion, la ultima entrada del historial, la ultima medicion de
calidad, la version abierta, y una huella de las preguntas de competencia, de las
vistas de grafo y de las invitaciones pendientes, que no dejan entrada en el
historial).
Cada pantalla compara la parte que le importa y recien si cambio pide lo suyo.
Con la pestania oculta se deja de consultar, y al volver se consulta en el acto.

Se consulta y no se empuja (WebSockets o SSE) porque el servidor corre gunicorn
con workers sincronicos: cada conexion abierta ocuparia uno entero. Un pulso
responde en milisegundos y no cambia nada del despliegue. Si hiciera falta
menos demora, SSE se puede agregar cambiando solo `useProjectPulse`: las
pantallas no saben por donde les llega.

El pulso no toca nada del gateway que espere el candado del proyecto. Guardar o
sincronizar el razonador lo tienen durante segundos o minutos, y un pulso
esperando retendria un worker por cada pestania abierta. La revision se lee sin
candado, y leerla no carga la ontologia ni cuenta como uso: una pestania
abierta no impide que el gateway la libere por inactividad.

Lo que no es de un proyecto tiene su propio pulso, el **de la cuenta**, que
corre mientras haya sesion, cada 5 segundos:

- **Lista de proyectos**: trae una huella de todo lo que la lista muestra. Si
  a uno lo suman a un proyecto o lo sacan, si se borra uno, o si en uno de los
  suyos cambia el nombre, la descripcion, quien participa o sus roles, la lista
  se vuelve a pedir sola. Los permisos del proyecto abierto salen de ahi, asi
  que tambien se ponen al dia. Si el proyecto que se tenia abierto desaparece,
  se vuelve a la lista con un aviso.
- **Campana**: trae el aviso mas nuevo y cuantos hay sin leer, y recien si no
  coincide con lo cargado se pide la lista de avisos.

Endpoints (requieren sesion; el del proyecto, ademas, pertenecer a el):

- `GET /api/projects/<project_id>/pulse/`: el pulso del proyecto.
- `GET /api/projects/pulse/`: el pulso de la cuenta.

Los dos van con ETag: si nada cambio, el servidor contesta 304 sin cuerpo.

Limitaciones conocidas: la demora es de hasta 2,5 segundos dentro de un
proyecto y de 5 fuera; y una justificacion editada por otra persona no llega
sola, porque no crea una entrada nueva en el historial.

## Vista de grafo

Cada proyecto se puede mirar como grafo: nodos para clases, individuos y valores
literales; aristas para la herencia, las aserciones y las restricciones.

El grafo nunca se devuelve entero. Una ontologia real tiene decenas de miles de
clases y un layout de fuerzas no las sostiene, asi que el gateway responde
vecindarios acotados y la pantalla se arma explorando: se arranca por las clases
principales, por el arbol lateral o por una busqueda, y se expande nodo a nodo.
Cada nodo informa cuantos vecinos tiene en la ontologia, y la vista resta los que
ya dibujo para saber cuantos quedan.

Se dibujan tambien las restricciones (`A subClassOf p some B`), que son la
relacion que uno viene a leer en una ontologia de dominio, con el cuantificador
en la etiqueta.

La herencia que vive adentro de una expresion compuesta se dibuja como cualquier
otra: `InterestingPizza` no tiene ningun `SubClassOf`, su herencia esta adentro
del `EquivalentTo`, y sin leerla la clase quedaba sin una sola conexion. No es
una inferencia —el razonador estructural de la OWL API, que no razona nada,
reporta lo mismo—, y se dibuja igual que la escrita porque es la misma relacion.
Lo que se distingue es la clase: las definidas llevan una marca en el nodo, como
el icono que usa Protege.

`owl:Thing` queda afuera de las raices, del arbol y del buscador, y solo aparece
como extremo de una restriccion —`hasTopping min 3` no nombra ninguna clase, y
sin el nodo del otro lado esa cardinalidad no se veria—. Nunca por herencia ni
por tipo, que apuntan todos ahi, y no se lo puede expandir.

Endpoints (requieren sesion y pertenecer al proyecto):

- `GET /api/editor/<project_id>/graph/`: vecindario inicial, o alrededor de `root`.
- `GET /api/editor/<project_id>/graph/neighbors/`: un tramo de vecinos de un nodo.
- `GET /api/editor/<project_id>/graph/neighbors/list/`: los vecinos listados, para elegir cual traer.
- `POST /api/editor/<project_id>/graph/closure/`: las aristas entre los nodos ya dibujados.
- `GET /api/editor/<project_id>/graph/axioms/`: los axiomas donde participa un nodo.
- `POST /api/editor/<project_id>/graph/nodes/`: los nodos dibujados, con los nombres de ahora.
- `GET /api/editor/<project_id>/graph/search/`: entidades por las que empezar a explorar.
- `GET /api/editor/<project_id>/graph/classes/`: un nivel del arbol de clases.

Limitaciones conocidas: los tipos de dato (`xsd:string`, ...) todavia no se
dibujan; las restricciones con relleno anonimo —otra expresion adentro— no
generan arista porque no hay un nodo del otro lado al que llevarla; y el grafo se
lee, no se edita.

## Mostrar como

Con que texto se nombra cada entidad en el editor, el grafo, Manchester y la
auditoria. Son las opciones de Protege, con sus mismas reglas:

- **Nombre corto de la IRI**: `Margherita`. Es lo que ve quien nunca eligio.
- **Nombre con prefijo**: `pizza:Margherita`, con los prefijos del documento y
  los de los vocabularios estandar. Sin prefijo que le corresponda, la IRI
  entera entre angulos.
- **Por propiedad de anotacion**: una lista ordenada de propiedades, por
  defecto `rdfs:label` y `skos:prefLabel`. Gana la primera que tenga un valor en
  un idioma aceptado; dentro de ella, el idioma mejor ubicado. Sin valor en
  ninguna, el nombre corto.
- **Por propiedad de anotacion con prefijo**: lo mismo, con el prefijo de la
  entidad adelante. Sin valor, el nombre con prefijo.

Cada propiedad lleva su propia lista ordenada de idiomas, que se escribe como en
Protege, donde `!` son los valores sin idioma. Toda propiedad arranca con el
orden por defecto de Protege, `es, es-ES, !, en` —el idioma de la interfaz, su
variante regional, sin idioma e ingles—, y despues se edita. Un valor en un
idioma que no esta en la lista se ignora: no se mezclan idiomas en una misma
pantalla. Una lista vacia, en cambio, acepta cualquiera; entre varios el orden
es fijo: sin idioma, `es`, `en` y el resto alfabetico. Las mayusculas de cada
codigo se guardan como se escribieron y no cuentan al comparar.

Protege guarda una sola lista de idiomas para todas las propiedades; aca va una
por propiedad, para poder pedir, por ejemplo, `rdfs:label` en portugues y
`skos:prefLabel` en cualquier idioma.

El desplegable tiene las opciones del menu View de Protege, los idiomas en que
la ontologia trae etiquetas como atajo, y "Personalizar…", que abre la
configuracion entera: el modo, el orden de las propiedades y el de los idiomas
de cada una. Las propiedades de anotacion son todas las de la pestania de
propiedades, y como no entran en la lista se eligen en un dialogo con buscador:
primero las que tienen valores, con cuantos y en que idiomas, y despues las que
no tienen ninguno.

Es una preferencia de cada usuario en cada proyecto: quien traduce ve su idioma
sin imponerselo al resto. Los nombres los resuelve el gateway
(`EntityRendering`), que es el unico lugar con esas reglas: las pantallas
reciben el nombre ya armado.

En Manchester se escribe con el nombre que se ve. Un nombre con prefijo va
suelto (`pizza:Margherita`), uno con espacios va entre comillas simples
(`'pizza:Pizza linda'`) y la IRI entera entre angulos se acepta tal cual. El
final de la IRI se sigue aceptando en cualquier modo.

Endpoints (requieren sesion y pertenecer al proyecto):

- `GET /api/projects/<project_id>/display-preference/`: la configuracion de quien pide.
- `PUT /api/projects/<project_id>/display-preference/`: guardarla, con `mode` y
  `annotations` (`[{"iri": ..., "languages": [...]}]`).
- `GET /api/editor/<project_id>/rendering/options/`: todas las propiedades de
  anotacion, con sus idiomas y cuantos valores hay de cada uno.

## Ontologias del proyecto

Un proyecto puede tener varias ontologias, cada una un `.owl` en su
repositorio. Desde el menu de tres puntos del editor, "Ontologias del
proyecto..." abre una ventana que las lista y, en modo edicion, permite crear
una desde cero, cargar un archivo, abrir otra, renombrarla o eliminarla.

Cada ontologia tiene una fila propia (`ProjectOntologyFile`) y una identidad que
no es el nombre de su archivo. De esa fila cuelgan sus guardados, sus vistas de
grafo y las preferencias de quien la abre, asi que siguen siendo suyos aunque
el archivo cambie de nombre, y otra ontologia que despues use el nombre de una
eliminada no los hereda. Cada guardado conserva ademas el nombre que tenia el
archivo entonces (`ProjectCommit.ontology_file`), que es con el que git lo
encuentra en ese commit.

- **Crear**: como "New ontology" de Protege. Se pide el nombre del archivo, la
  IRI de la ontologia (obligatoria: las entidades nuevas arman la suya a partir
  de ella) y, si se quiere, la IRI de version. La pantalla propone una IRI con
  la forma de las de Protege, con el proyecto en lugar del usuario. El gateway
  escribe la ontologia vacia en RDF/XML, con su espacio de nombres como prefijo
  por defecto, y desde ahi sigue el camino de un import: se carga, queda
  abierta y entra en un guardado. Como al cargar, lo no guardado de la abierta
  se descarta, y la pantalla lo avisa.
- **Renombrar**: cambia el nombre del archivo, no la IRI ni el contenido. Es un
  `git mv` con su guardado. Los imports de las otras ontologias del proyecto no
  se rompen, porque se resuelven por IRI. Como cualquier guardado, deja sin
  efecto los resultados de enriquecimiento sin cargar y las sesiones
  iterativas de esa ontologia.
- **Eliminar**: saca el archivo con un guardado y marca la fila; no borra
  nada de la historia. Pide el permiso `DELETE_ONTOLOGY` (en la semilla, el
  ingeniero de ontologia) ademas del modo edicion. Si era la abierta, el
  proyecto queda sin ontologia en uso y el gateway la suelta de memoria.
- **Recuperar**: restaurar cualquier guardado de una ontologia eliminada la
  vuelve a poner en el proyecto, con su misma identidad y en un guardado nuevo.
  Desde la fila de la eliminacion se recupera el estado de justo antes. Si su
  nombre lo usa otra, se elige uno nuevo.

Renombrar y eliminar se niegan si esa ontologia tiene cambios sin guardar, o un
enriquecimiento cargandose o cargado en el editor: el guardado que dejan no
llevaria ese trabajo. Restaurar un guardado anterior a un renombre escribe en
el archivo de hoy, no en el de entonces.

Las demas pantallas se enteran por el pulso del proyecto, que lleva el id de la
ontologia en uso y una huella de la lista: si la abierta se renombra, el grafo
la sigue sin tocar el lienzo; si se elimina, el editor muestra que no hay
ninguna abierta y el grafo lo avisa y ofrece empezar de nuevo. Las listas de
Informacion general, Metricas y Enriquecimiento se actualizan solas.

Endpoints (requieren sesion, pertenecer al proyecto y el modo edicion):

- `GET /api/editor/<project_id>/ontologies/`: las ontologias, con su id y cual
  esta en uso.
- `POST /api/editor/<project_id>/ontologies/create/`: crea una (`filename`,
  `iri`, `version_iri`).
- `POST /api/editor/<project_id>/ontologies/<ontology_id>/rename/`: la
  renombra (`filename`, `justification`).
- `POST /api/editor/<project_id>/ontologies/<ontology_id>/delete/`: la elimina
  (`justification`).

La recuperacion es la restauracion de siempre
(`POST /api/versioning/commits/<commit_id>/revert/`), que acepta `filename` para
el caso de un nombre ocupado; su vista previa lo dice en `recovery`.

Limitaciones conocidas: eliminar no detecta si otra ontologia del proyecto la
importa (ese import pasa a faltante, y se avisa en la confirmacion); las
eliminadas no tienen una papelera propia, se recuperan desde la auditoria; y
el gateway tiene que estar compilado con `createOntologyFile` para crear.

## Imports y archivos de afuera

El gateway lee archivos que no controla: los `.owl` que suben los usuarios y los
`owl:imports` que declaran. Los analiza y nunca los ejecuta, y aun asi los trata
con cuidado:

- Un import se resuelve primero con las ontologias del proyecto: los `.owl` de
  su repositorio, que Django le dice cual es. Nunca con los de otro proyecto ni
  con archivos del servidor (`file:`).
- Si no esta en el proyecto, se baja de la web por `http` o `https`, sin
  direcciones internas, con topes de tamano y de tiempo, y siguiendo las
  redirecciones a mano para validar cada salto. Lo bajado vive en memoria
  mientras se trabaja: no se guarda en el proyecto ni en el repositorio.
- Lo que no se pudo resolver queda como import faltante, con el motivo.
- Agregar un import baja el archivo sin tomar el proyecto: los demas siguen
  leyendo mientras tanto.
- Exportar y el editor Manchester no bajan nada.
- Solo se aceptan RDF/XML, Turtle, OWL/XML, funcional, Manchester y OBO.
- El razonador tiene un tope de tiempo (dos minutos por defecto); si se pasa, lo
  dice y sugiere ELK.

Los topes se ajustan con propiedades de la JVM; ver `DESPLIEGUE.md`, paso 8.

Estos cuidados no protegen la memoria del gateway: un archivo grande, sus imports
o la suma de los proyectos abiertos pueden llenarla, y esa caida se lleva lo que
todos tengan sin guardar. Ver "Si el proceso Java se queda sin memoria" en
`django-app/README.md`.

Los identificadores numericos de las entidades nuevas no se reusan: el ultimo
entregado de cada serie queda guardado en la politica de nombres del proyecto,
asi que borrar la entidad no libera su numero.

## Enriquecimiento con la API onto-pipeline

La pestania Enriquecimiento manda la ontologia de un proyecto, junto con
documentos de texto, a una API externa (onto-pipeline) que propone clases,
relaciones e individuos sacados de esos documentos con ayuda de modelos de
lenguaje. La propuesta no se guarda sola: se carga en el editor como trabajo sin
guardar, la persona la revisa sugerencia por sugerencia, y recien al guardar
entra en un commit. La auditoria registra de cada cambio si lo sugirio la API o
lo hizo la persona.

El navegador nunca le habla a la API: le habla a Django, que es el unico que
tiene la clave. La configuracion esta en `django-app/.env` (`ONTO_PIPELINE_URL`
y `ONTO_PIPELINE_KEY`); sin ella, la pestania avisa que la API no esta
configurada.

### Quien puede hacer que

- **Ver** las corridas y la biblioteca de documentos: cualquier miembro.
- **Subir y borrar documentos, lanzar corridas y reintentar una conversion**: el
  permiso `RUN_ENRICHMENT` (ingeniero de ontologia y cientifico de datos).
- **Cargar el resultado en el editor, revisarlo y guardarlo**: lo mismo que
  editar, el permiso `MANAGE_ONTOLOGY` y el modo edicion.

Lanzar y cargar son permisos distintos a proposito: lanzar no toca la ontologia
del proyecto, cargar si. Por lo mismo, **lanzar no exige el modo edicion**: se
manda el archivo guardado, y si alguien lo cambia mientras la API trabaja, cargar
el resultado lo detecta y se rechaza. Exigirlo bloquearia a los demas editores
durante toda la corrida sin ganar nada.

### La biblioteca de documentos

Los documentos (PDF o texto plano, hasta 50 MB cada uno) se suben una vez y
quedan en el proyecto, no en una ontologia: en cada corrida se eligen de ahi,
hasta 50. Un documento con el mismo nombre y el mismo contenido que otro no se
duplica; uno con el mismo nombre y otro contenido se rechaza, para que un nombre
diga siempre de que documento se habla, que es lo que queda en la auditoria.

La pantalla sube la seleccion en tandas de hasta 200 MB: nginx corta los pedidos
de mas de 512 MB. Cada tanda se guarda entera o nada, asi que si falla una, las
anteriores quedan guardadas, y el aviso dice cuantas.

Borrar un documento no cambia las corridas que lo usaron: cada una guarda el
nombre, el tamano y el hash de lo que mando.

### Los dos modos

- **Rapido (one-shot)**: la ontologia y los documentos elegidos, una pasada
  completa. En la API tarda unos 12 minutos.
- **Iterativo**: primero se entrena una sesion, que acumula documentos y cuesta
  lo mismo que una pasada completa; despues se le piden sugerencias, mucho mas
  baratas, con documentos extra opcionales que entran solo a esa sugerencia. Una
  sesion queda atada al commit de la ontologia con que se la entreno: cuando la
  ontologia tiene un commit nuevo, hay que entrenar otra.

### El recorrido de una corrida

1. **Lanzar.** Se valida el pedido y se copia el archivo guardado de la
   ontologia (sin cambios sin guardar de por medio). En segundo plano se lo
   convierte a Turtle, se sube con los documentos a URLs firmadas del almacen de
   la API y se encola el job.
2. **Esperar.** La pantalla consulta cada pocos segundos y el servidor le
   pregunta a la API, que informa la etapa y una estimacion de lo que falta. Se
   puede cerrar la pestania: la corrida sigue en el servidor. Al terminar, el
   servidor baja el resultado (TriG) y el gateway lo convierte a RDF/XML,
   juntando en uno los grafos que la API arma por documento.
3. **Cargar en el editor.** Si quien carga no tiene el modo edicion y esta libre,
   la pantalla lo toma antes de pedir la carga, nunca despues. El servidor
   compara el resultado con la ontologia axioma por axioma (esas son las
   "sugerencias") y la reemplaza, sin commitear. Corre en segundo plano: al
   terminar, si la persona seguia en la pestania la lleva al editor, y si no, le
   avisa arriba de cualquier pestania del proyecto y en sus notificaciones. Se
   rechaza si hay cambios sin guardar, si la ontologia cambio desde que se envio,
   o si en el camino se perdio el modo edicion o alguien edito: lo ultimo se
   vuelve a mirar justo antes de reemplazar, dentro del mismo candado del
   proyecto que usan tomar y soltar el modo edicion.
4. **Revisar.** En el editor, el panel de sugerencias lista cada una; se pueden
   rechazar o volver a aceptar, de a una o todas, y el arbol marca las entidades
   nuevas. Rechazar la declaracion de una clase nueva rechaza tambien lo que la
   nombra, porque si no la OWL API la volveria a declarar al guardar.
5. **Guardar.** Es el guardado de siempre. Cada cambio del commit queda marcado
   como sugerido por la API o hecho por la persona, y el historial describe lo
   rechazado (hasta 500 sugerencias; las cuentas van enteras). Si se rechazo
   todo, no hay commit. La exportacion a CSV de la auditoria suma el
   enriquecimiento, cuantos cambios sugirio la API y con que documentos.

| Estado | Que significa |
| --- | --- |
| `running` | La API trabaja, o el servidor prepara el envio o baja el resultado |
| `ready` | El resultado esta listo para cargar |
| `applied` | Cargado en el editor, sin guardar |
| `saved` | Lo cargado se guardo en un commit |
| `discarded` | Lo cargado se descarto o se rechazo entero; se puede volver a cargar |
| `done` | Termino un entrenamiento: no hay ontologia que cargar |
| `failed` | Fallo; el motivo queda en la corrida |

### Que se revisa y que no

Al cargar el resultado, el servidor compara el archivo del que partio la API con
el que devolvio. Al guardar, el archivo se compara contra el ultimo commit, asi
que todo lo que cambio queda en la auditoria. Lo que varia segun el caso es si
el cambio aparece en el panel de sugerencias, si se puede rechazar desde ahi y a
quien se le atribuye. Lo que no se puede revisar se guarda igual, como hecho a
mano.

| Lo que cambia la API | En el panel | Se puede rechazar | Al guardar se atribuye a |
| --- | --- | --- | --- |
| Axiomas del documento: declaraciones, jerarquia, propiedades, individuos y anotaciones de entidades (el `rdfs:label` de una clase, por ejemplo) | Si | Si | La API |
| Renombre de una entidad | Si, como bajas y altas de axiomas | Si, axioma por axioma | La API |
| Prefijos del documento | Si | Si | La API |
| Declaraciones que la OWL API agrega sola al guardar | No | No | La API (`implied`) |
| Anotaciones de la ontologia (las de `owl:Ontology`: su `rdfs:comment`, `dc:creator`, `owl:versionInfo`...) | No | No; solo a mano, en la cabecera del editor | La persona |
| Imports | No | No | La persona |
| IRI de la ontologia e IRI de version | No | No | La persona |

- **"Anotacion" son tres cosas distintas.** Las de una entidad son axiomas
  (`AnnotationAssertion`) y se revisan como cualquier otro. Las de la ontologia
  no son axiomas: la OWL API las maneja aparte (`AddOntologyAnnotation`), y el
  gateway las compara por foto, junto con los imports, las IRIs y los prefijos,
  en la cabecera del diff (`header`). Las que van sobre un axioma son parte del
  axioma: si la API le agrega una a uno que ya estaba, son dos sugerencias,
  quitar el viejo y poner el anotado. Para dejarlo como estaba hay que rechazar
  las dos; rechazando solo la segunda, el axioma desaparece.
- **Los renombres no se ven como tales.** El diario del editor los anota, pero
  la comparacion entre dos archivos no: que la API cambie la IRI de una entidad
  se ve como sacar los axiomas que la nombraban y poner los nuevos.
- **No todo lo que difiere es un cambio.** Guardar y volver a leer un archivo
  agrega o quita declaraciones que nadie pidio, y la comparacion las descarta;
  la de una entidad que solo aparece nombrada si cuenta, porque ahi la
  declaracion es el cambio. Lo importado no se compara: solo los axiomas propios
  del documento.
- **Un prefijo es un nombre con un valor.** Rechazarlo lo vuelve a como estaba,
  o lo quita si era nuevo; restaurarlo lo deja como lo propuso la API. El panel
  los muestra juntos, en un grupo aparte. El RDF/XML siempre lleva un espacio de
  nombres por defecto: si la ontologia original no declaraba `:`, rechazar el
  `:` que agrego la API no dura, porque al guardar vuelve.
- **Una sugerencia que el gateway no puede aplicar** (un axioma cuya forma
  canonica no sabe releer, un prefijo con un nombre que el editor no admite)
  queda como estaba, y la pantalla avisa cuantas fueron.
- **Deshacer a mano lo que no se revisa** (una anotacion de la ontologia, por
  ejemplo) no deja rastro en el commit, pero tampoco figura entre las
  sugerencias rechazadas del historial.
- **Las cuentas de la corrida no son las del panel.** "La API sugirio agregar N
  axiomas y quitar M" suma tambien las altas y bajas de la cabecera (prefijos,
  anotaciones de la ontologia, imports) y deja afuera los cambios de valor (un
  prefijo que pasa a apuntar a otro lado, la IRI de la ontologia). El panel
  cuenta axiomas y prefijos.

### Lo que tarda va en segundo plano

Convertir y subir go-basic, bajar y convertir su resultado, y cargarlo en el
editor son minutos cada uno, mas de lo que aguanta un pedido HTTP. Cada uno
corre en un hilo del proceso de Django que late cada 15 segundos. Si el proceso
se reinicia en el medio, el latido se corta y la proxima consulta lo nota:

- preparando el envio, la corrida se da por fallida y hay que volver a lanzarla;
- bajando el resultado, se retoma solo, porque la API lo sigue teniendo;
- cargando en el editor, se avisa que se interrumpio y se puede volver a cargar.
  El reemplazo de la ontologia es el ultimo paso, asi que no queda a medias.

Lo que tarda la API no depende de Django: un reinicio no lo afecta.

### Que se guarda en disco

Todo va en la carpeta del enriquecimiento (`ENRICHMENT_STORAGE_ROOT`; por
defecto, `enrichment/` al lado de la de repositorios), fuera de los repositorios
git: un archivo suelto ahi adentro contaria como cambio sin guardar.

- `<proyecto>/corpus/`: la biblioteca de documentos. Se conserva.
- `<proyecto>/<corrida>/`: lo que dejo cada corrida. Cada archivo se borra
  apenas deja de usarse, y lo que tenia se puede recuperar de otro lado:

| Archivo | Para que se usa | Cuando se borra |
| --- | --- | --- |
| `result.trig` | Lo que devolvio la API; solo para convertirlo | Al convertirse bien. Si la conversion fallo se conserva, para reintentarla sin pagar otra corrida |
| `result.rdf` | Lo que se carga en el editor, tambien al volver a cargar una corrida descartada | Al guardar, o cuando la ontologia tiene un commit nuevo: desde ahi cargarlo se rechaza para siempre |
| `suggestions.json` | Las sugerencias: la revision y la atribucion de cada cambio al guardar | Al guardar (la auditoria ya tiene todo) o al descartar (se recalcula si se vuelve a cargar) |

De cada resultado se guarda tambien donde lo dejo la API (bucket y clave), con
lo que se lo puede volver a pedir despues de borrar la copia local, mientras la
API lo conserve. Para lo que quedo de antes de esta regla, o de un proceso que
murio, esta `python manage.py clean_enrichment_files`.

### Seguridad

- La clave va en `X-Auth-Key` a la API y **nunca** a las URLs firmadas del
  almacen: la firma ya autoriza, y mandarle la clave al almacen seria regalarla.
- Con el almacen solo se habla `http` o `https`, tambien al seguir
  redirecciones. Una URL `file:` en la respuesta de un job haria que el servidor
  leyera sus propios archivos (el `.env`, o la ontologia de otro proyecto).
- Lo que se baja tiene tope (256 MB) y se escribe a disco de a bloques; nada de
  lo que se sube o se baja pasa entero por memoria.
- Con `ONTO_PIPELINE_URL` en `http`, la clave y las respuestas viajan sin
  cifrar. Si la API ofrece `https`, conviene usarlo.

### Una API simulada para desarrollo

`start-mock-api.bat` (raiz) levanta en el puerto 9000 una imitacion de la API
que contesta lo mismo en segundos y sin modelos de lenguaje: agrega una clase por
documento y un individuo por cada una. Sirve para recorrer la pantalla entera sin
esperar 12 minutos. En el `.env`:

```env
ONTO_PIPELINE_URL=http://127.0.0.1:9000
ONTO_PIPELINE_KEY=clave-simulada
```

`--duration 5` acorta los jobs y `--fail` los hace fallar.

Endpoints (requieren sesion y pertenecer al proyecto):

- `GET /api/enrichment/<project_id>/runs/`: las ultimas corridas, las sesiones y
  si la API esta configurada.
- `POST /api/enrichment/<project_id>/runs/`: lanza una corrida (`mode`:
  `one_shot`, `train` o `suggest`; `documents`, ids de la biblioteca;
  `ontology` o `session` segun el modo).
- `GET /api/enrichment/<project_id>/runs/<run_id>/`: una corrida; si sigue en
  curso, el servidor le pregunta a la API.
- `POST /api/enrichment/<project_id>/runs/<run_id>/apply/`: empieza a cargarla
  en el editor (202, fase `loading` hasta que termina).
- `POST /api/enrichment/<project_id>/runs/<run_id>/retry-conversion/`: vuelve a
  convertir un resultado que fallo al convertirse.
- `GET /api/enrichment/<project_id>/review/`: las sugerencias cargadas sin
  guardar, con su estado.
- `POST /api/enrichment/<project_id>/review/`: rechazar o aceptar sugerencias
  (`{"action": "reject" | "accept", "ids": [...] | "all"}`). Dice cuantas no se
  pudieron aplicar (`failed`).
- `GET` y `POST /api/enrichment/<project_id>/documents/`, y
  `DELETE /api/enrichment/<project_id>/documents/<document_id>/`: la biblioteca.

Limitaciones conocidas:

- Una sesion del modo iterativo sirve hasta el proximo commit de su ontologia:
  guardar una sugerencia obliga a entrenar otra. La API no documenta una forma de
  darle a una sesion la ontologia nueva.
- Dos sugerencias con nodos en blanco de la misma forma (dos toppings anonimos de
  la misma pizza) no se distinguen por su contenido: si se rechaza solo una, el
  panel muestra las dos como aceptadas.
- Mientras compara el resultado, la carga tiene tomado el candado del proyecto:
  sobre go-basic son minutos en los que guardar o tomar el modo edicion esperan.
- La biblioteca no tiene cuota por proyecto, y quien tiene `RUN_ENRICHMENT` puede
  borrar cualquier documento, no solo los suyos.
- Una URL del almacen en `http(s)` hacia una direccion interna no se bloquea.

## Base de datos y usuarios

Django ya trae modelos para usuarios, grupos, permisos y sesiones mediante `django.contrib.auth` y `django.contrib.sessions`.

El proyecto usa PostgreSQL, tambien en desarrollo. La configuracion esta en `django-app/ontoitera/settings.py` y toma las credenciales de `django-app/.env`, que no se versiona. Para empezar hay que:

1. Tener el servicio de PostgreSQL corriendo en `localhost:5432`.
2. Crear el `.env` copiando el ejemplo y completando la contrasena:

```bash
cd django-app
copy .env.example .env
```

3. Crear las tablas:

```bash
python manage.py migrate
```

Si la base todavia no existe, `reset-db.bat` (en la raiz) la crea desde cero junto con los repositorios git de ontologias.

Cuando un usuario se registra desde el frontend, Django guarda ese usuario en la tabla nativa `auth_user`. El login/logout usa sesiones de Django, guardadas en la base y enviadas al navegador como cookies.

### Correo y recuperación de contraseña

El registro y la recuperación usan una interfaz común de envío. Con la
configuración SMTP completa se usa Gmail; si falta cualquier variable,
`LogEmailSender` escribe el destinatario, asunto y contenido en el log del
backend sin enviar nada. Con `DEBUG=True` se ve en la consola de Django; sin él
no se registra, para que los códigos no queden en claro en el servidor. Así el recorrido puede probarse localmente y cambiar de
proveedor más adelante sin modificar la lógica de cuentas.

Las variables esperadas están vacías en `django-app/.env.example`:

```env
SMTP_HOST=
SMTP_PORT=
SMTP_USE_TLS=
SMTP_USERNAME=
SMTP_PASSWORD=
SMTP_FROM_EMAIL=
SMTP_FROM_NAME=
APP_DISPLAY_NAME=
PASSWORD_RESET_MIN_RESPONSE_SECONDS=
SMTP_TIMEOUT_SECONDS=
EMAIL_BACKGROUND=
```

Para Gmail se configura `smtp.gmail.com`, puerto `587` y STARTTLS. La contraseña
normal de Gmail no sirve para SMTP: hay que activar la verificación en dos pasos
en la cuenta de Google, abrir
[Contraseñas de aplicación](https://myaccount.google.com/apppasswords), crear
una para **correo** y copiar sus 16 caracteres a `SMTP_PASSWORD` en el `.env`
real. El secreto nunca se agrega al repositorio.


`PASSWORD_RESET_MIN_RESPONSE_SECONDS` es opcional; vacío usa el piso seguro de
1,5 segundos. Solo se reduce en pruebas automáticas para no demorar la suite.

`SMTP_TIMEOUT_SECONDS` también es opcional: cuánto se espera al servidor de
correo en cada paso, 10 segundos si queda vacío. Las notificaciones y la
recuperación de contraseña salen en un hilo aparte, así que quien las provoca no
espera; `EMAIL_BACKGROUND=0` las manda en el mismo pedido, para depurar. El código
de una cuenta nueva sí se espera: si no sale, el registro se deshace.

`ontoitera.duckdns.org` identifica el servidor web, pero no puede usarse como
remitente ni verificarse para correo: DuckDNS no ofrece MX ni DKIM y dispone de
un único TXT compartido. El remitente debe ser la casilla configurada en
`SMTP_FROM_EMAIL`; no se intenta configurar SPF/DKIM sobre DuckDNS. Gmail tiene
un límite aproximado de 500 envíos diarios, suficiente para este uso acotado.

Recuperar la contraseña, sin sesión:

- `POST /api/auth/forgot-password/` con `email`: responde siempre el mismo
  texto, exista o no la cuenta, y mantiene un piso de respuesta de 1,5 segundos.
- `POST /api/auth/reset-password/` con `email`, `code` y `newPassword`: valida
  el código de seis dígitos, cambia la contraseña y cierra todas las sesiones.

El código vence a los 20 minutos, se guarda protegido y es de un solo uso. Hay
un máximo de cinco intentos por código y cinco envíos por cuenta cada 24 horas.

Registrarse, sin sesión:

- `POST /api/auth/register/`: crea la cuenta inactiva y manda el código. Si el
  usuario o el email son de una cuenta que nunca se verificó y cuyo código ya
  venció, la reemplaza; antes de que venza responde 409.
- `POST /api/auth/verify-email/` con `username` y `code`: activa la cuenta y abre
  la sesión.
- `POST /api/auth/verify-email/resend/` con `username`: manda otro código, como
  máximo uno por minuto.

Cambiar el email, con sesión. Hasta confirmarlo sigue valiendo el anterior:

- `POST /api/auth/email-change/` con `email` y `current_password`: manda el código
  al email nuevo. Para reenviarlo no hace falta la contraseña.
- `POST /api/auth/email-change/confirm/` con `code`: lo reemplaza.
- `DELETE /api/auth/email-change/`: cancela el cambio pendiente.

Estos dos códigos vencen a los 10 minutos y admiten cinco intentos. Los del cambio
de email también tienen un máximo de cinco envíos por cuenta cada 24 horas.

Un email no puede estar en dos cuentas, sin distinguir mayúsculas: lo garantiza
un índice de la base (`accounts/migrations/0011_unique_email.py`). Los correos
salen en el idioma elegido en las preferencias; el texto de cada notificación se
guarda ya redactado, en español.

## Como correr todo

La via rapida es `start-all.bat` en la raiz: verifica que PostgreSQL responda y abre una consola por cada proceso (gateway Java, backend Django y frontend Vite). Los pasos de abajo son lo mismo, a mano.

Esto es para desarrollo local. Para el servidor, `DESPLIEGUE.md` describe la
instalacion completa y el porque de cada decision.

### 1. Backend Django

```bash
cd django-app
install-deps.bat
python manage.py migrate
python manage.py runserver
```

`install-deps.bat` crea el entorno virtual si no existe e instala las dependencias dentro. Los tests se corren con `run-tests.bat`.

El backend queda disponible en `http://127.0.0.1:8000/`.

Endpoints principales de autenticacion:

- `GET /api/auth/csrf/`
- `GET /api/auth/session/`
- `POST /api/auth/register/`
- `POST /api/auth/verify-email/`
- `POST /api/auth/verify-email/resend/`
- `POST /api/auth/email-change/`
- `POST /api/auth/email-change/confirm/`
- `POST /api/auth/forgot-password/`
- `POST /api/auth/reset-password/`
- `POST /api/auth/login/`
- `POST /api/auth/logout/`

### 2. Frontend React

En otra terminal:

```bash
cd frontend
npm install
npm run dev
```

El frontend queda disponible en `http://127.0.0.1:5173/`.

En desarrollo no hace falta `VITE_API_URL`: el frontend usa el proxy de Vite y llama a `/api/...` en el mismo origen.

Si el backend corre en otra URL (por ejemplo en otro entorno), crear un archivo `frontend/.env` con:

```env
VITE_API_URL=http://127.0.0.1:8000
```

Importante: para evitar problemas de CSRF, no mezclar `localhost` y `127.0.0.1` entre frontend y backend durante una misma sesion.

### 3. Probar registro y login

1. Abrir `http://127.0.0.1:5173/`.
2. Entrar a `Registrarme`.
3. Completar usuario, contrasena y repeticion de contrasena.
4. Al registrarse correctamente, Django crea el usuario y deja la sesion iniciada.
5. Usar `Cerrar sesion` para probar el logout.
6. Volver a entrar con `Iniciar Sesion`.

## Admin de Django

`seed-test-data.bat` ya deja creado un superusuario **admin** con contraseña
**123**, la misma de los usuarios de prueba. Alcanza con levantar el servidor y
abrir `http://127.0.0.1:8000/admin/`.

Es para desarrollo local: esas credenciales están escritas en el repositorio y
no sirven para nada que se publique.

Un superusuario entra solo al panel. La aplicación lo rechaza al iniciar sesión,
no lo reconoce aunque tenga el panel abierto, y no lo ofrece para sumarlo a
proyectos. Para usar la aplicación están los usuarios de prueba.

Si se prefiere uno propio:

```bash
cd django-app
.venv\Scripts\activate
python manage.py createsuperuser
python manage.py runserver
```

## Notas

- La base es PostgreSQL en todos los entornos; las credenciales salen de `django-app/.env` (ver `.env.example`).
- Ademas de la base, cada proyecto tiene su propio repositorio git en `django-app/owl_files/projects/<project_id>/`, con los `.owl` importados. Ese arbol no se versiona en este repositorio.
- Los documentos y resultados del enriquecimiento van en `django-app/owl_files/enrichment/`, tampoco versionado.
- El gateway Java tiene que estar corriendo para poder importar o editar ontologias: sin el, esos endpoints responden 503.
- Las contrasenas no se guardan en texto plano: Django las guarda hasheadas automaticamente con `create_user`.
- Los permisos se pueden manejar con grupos/permisos nativos de Django y ya se devuelven en `/api/auth/session/`.
