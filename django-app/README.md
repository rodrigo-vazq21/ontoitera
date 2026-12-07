# django-app

Backend Django del proyecto. Contiene:

- `ontoitera`: configuracion principal del proyecto Django.
- `accounts`: API de autenticacion basada en el sistema nativo de usuarios de Django.
- `projects`: proyectos, miembros, roles y permisos por proyecto.
- `versioning`: versiones, commits, el modo edicion (lock) y la restauracion de
  estados anteriores, sobre un repositorio git por proyecto.
- `quality`: metricas de calidad de ontologias (OQuaRE / OntoQA) y su persistencia por version.
- `editor`: endpoints de edicion de ontologias OWL contra el gateway Java.
- `audit`: historial de cada proyecto, con el detalle de los cambios de la ontologia
  agrupados por guardado, y su API de consulta y exportacion.
- `notifications`: notificaciones y preferencias de alerta por usuario.
- `core`: utilidades compartidas y comandos de management (`reset_db`, `seed_test_data`).
- `enrichment`: enriquecimiento de ontologias con la API externa onto-pipeline:
  la biblioteca de documentos de cada proyecto, las corridas, la carga del
  resultado en el editor y su revision. Ver "El enriquecimiento" mas abajo.

## Donde vive la ontologia que se esta editando

El gateway Java la tiene en memoria; el `.owl` del repositorio git es la copia
durable. Editar cambia la memoria y nada mas.

El volcado de la memoria al archivo ocurre en dos momentos:

- **Al guardar**, que ademas cierra un commit con todo lo acumulado.
- **Antes de liberar una ontologia por inactividad**, para que media hora sin
  tocarla no se lleve el trabajo. Lo hace el propio gateway.

No se vuelca en cada edicion. Serializar RDF/XML es todo o nada y no se puede
ampliar de a poco: sobre una ontologia de 112 MB cada volcado son ~5,7 segundos,
y pagarlos por clic hacia inusable el editor.

Como consecuencia, el archivo puede estar atrasado respecto de la memoria, asi
que **"hay cambios sin guardar" no se deduce mirando el arbol de trabajo**. Sale
de dos fuentes combinadas: el gateway, que compara su revision actual contra la
que escribio por ultima vez, y el arbol de trabajo, que cubre lo que el gateway
no puede ver (un archivo tocado por fuera, o cambios de una sesion anterior).

Por lo mismo, descartar el trabajo sin guardar tiene que soltar la copia en
memoria y no solo resetear el archivo (`ontoitera.owl_gateway.forget_project`).

### Si el proceso Java se queda sin memoria

Todos los proyectos comparten una sola JVM. Si algo llena el heap, el proceso
termina y **se pierde lo que cada proyecto tenia sin guardar, no solo lo del
proyecto que provoco la caida**. Se comprobo en desarrollo, con `-Xmx4g`: importar
un `.owl` de 481 MB tiro el gateway a mitad de la carga, y otra persona que tenia
`go-basic` abierta perdio sus cambios. En el registro quedo
`Terminating due to java.lang.OutOfMemoryError: Java heap space`. Con los 8 GB
del VPS ese archivo no se probo.

Despues de la caida:

- **Se pierde** lo editado en memoria desde el ultimo guardado o volcado, sin
  copia: `refs/ontoitera/discarded` solo guarda lo que ya estaba en el archivo.
- **Se conserva** lo commiteado y lo volcado al liberar por inactividad. El `.owl`
  no queda a medio escribir, porque se reemplaza de una sola vez.
- **La importacion que fallo no deja nada**: `upload_ontology` borra el temporal y
  la ontologia seleccionada no cambia, asi que el gateway no vuelve a tropezar con
  ese archivo al arrancar. Si alguien la reintenta, cae de nuevo.
- **Nadie recibe aviso de lo perdido.** Mientras el gateway esta caido todas las
  pantallas lo dicen, pero al volver no hay ningun mensaje. El modo edicion sigue
  tomado y la pantalla de quien editaba no se recarga sola: puede seguir mostrando
  cambios que ya no existen.

Lo que puede llenar el heap:

- **Una ontologia grande.** El peso del archivo orienta poco, porque la memoria
  depende del contenido. Medido con `ProjectOntology.load`:

  | Archivo | Tamano | Heap retenido | Relacion |
  | --- | --- | --- | --- |
  | `go-basic.owl` | 112 MB | 232 MB | 2 veces |
  | Generado con 650.000 clases minimas, el peor caso | 53 MB | 582 MB | 11 veces |

  Durante la carga se usa mas: los picos fueron de 1,2 y 1,5 GB. Incluyen basura
  sin recolectar, asi que son un techo y no lo minimo necesario.
- **Sus imports.** Un archivo de 100 MB puede traer mucho mas. `SafeImportFetcher`
  topa la web en 256 MB por documento y 512 MB por carga, y lo que sale de la
  carpeta del proyecto no tiene tope.
- **La suma de los proyectos.** Cada ontologia abierta ocupa el mismo heap hasta
  la liberacion por inactividad: cada una entra sola y todas juntas pueden no
  entrar. Una que entra justa puede tirar el gateway cada vez que se abre.
- **Lo que corre sobre ellas**: el razonador, y comparar versiones en la
  auditoria, que carga dos copias (`DiffJson`).

No se resuelve atrapando el error. Con `-XX:+ExitOnOutOfMemoryError` la JVM termina
sin pasar por el `catch (OutOfMemoryError)` de `ProjectOntology.load`, y sacar la
opcion seria peor: seguiria funcionando con el estado a medio armar. Tampoco se
encontro en la OWL API una forma de cancelar una carga empezada. Por eso hay que
decidir **antes** de cargar.

### Pendiente: control de memoria

En orden de importancia:

1. **Control antes de cada carga.** Estimar lo que va a ocupar, compararlo con el
   heap libre despues de una recoleccion y rechazar lo que no entre, sin tocar
   nada. `ProjectOntology.load` cubre importar, cambiar de ontologia, recargar y
   comparar versiones; agregar un import y convertir de formato cargan por otro
   lado.
   - Los imports se cuentan uno por uno: todos pasan por
     `SafeIriMapper.getDocumentIRI`, con el archivo en disco y antes de parsearlo.
     Falta decidir si pasarse deja ese import como faltante o rechaza toda la carga.
   - El factor es la decision dificil, y hay solo las dos mediciones de arriba.
     Uno de 11 cubre el peor caso, pero rechaza antes de tiempo ontologias como
     `go-basic`, que ocupan cinco veces menos. Hay que medir mas ontologias con
     `bench_gateway` antes de fijarlo.
   - Dos cargas simultaneas tienen que reservar su parte, o las dos ven el mismo
     heap libre.
2. **Aviso para todos por el pulso**, cuando el heap despues de recolectar pase de
   cierto nivel: "La memoria del servidor esta llegando al limite, se recomienda
   guardar cualquier trabajo pendiente." Solo no alcanza: entre el uso normal y la
   caida puede pasar muy poco, y guardar una ontologia grande tambien tarda.
3. **Bajar `client_max_body_size`** de 512 a 200 MB. `go-basic`, la mas grande con
   la que se trabaja, pesa 112 MB.
4. **Avisar a quien perdio trabajo** cuando el gateway vuelve.

Ninguno de estos cubre el resto de las caidas, como un razonador sin memoria o un
corte de luz. Para eso esta el volcado periodico.

### Pendiente: volcado periodico

Los dos momentos de arriba cubren el uso normal, pero **si el proceso Java muere
de golpe se pierde lo editado desde el ultimo de ellos**. Falta un hilo que
vuelque cada pocos minutos para acotar esa ventana; tiene que tomar el candado
del proyecto para no pisar un guardado en curso.

## El pulso del proyecto

Que hace esta en el README de la raiz ("Actualizacion en vivo"). Aca, de que
esta hecho y que no se puede romper.

| Pieza | Que tiene |
| --- | --- |
| `projects.views.project_pulse` | El pulso de un proyecto: la foto, con ETag y `no-cache` |
| `projects.views.account_pulse` | El de la cuenta: la huella de la lista de proyectos (`_projects_fingerprint`) y la campana |
| `ontoitera.owl_gateway.peek_revision` y `peek_reasoner_stamp` | Lo que se le pregunta al gateway |
| `ProjectOntology.revisionToken` y `reasonerStamp` | Del lado de Java: `<epoch>:<revision>` y cuantas veces se recalculo un razonador |
| `frontend/src/hooks/polling.ts` | El bucle que comparten los dos: sin superponer pedidos, en pausa con la pestania oculta |
| `frontend/src/projects/hooks/useProjectPulse.ts` y `useAccountPulse.ts` | Quien consulta cada uno, y como se suscriben las pantallas |

**La huella de la cuenta cubre lo mismo que la lista.** `_projects_fingerprint`
lee los campos que muestra `list_projects_member` (proyecto, miembros, roles).
Si la lista empieza a mostrar algo mas, hay que sumarlo a la huella; si no, ese
cambio no le llega a nadie hasta recargar.

**El pulso nunca espera el candado del proyecto.** Se consulta cada 2,5 s desde
cada pestania abierta, y guardar o sincronizar el razonador tienen el candado
durante segundos o minutos: un pulso que esperara retendria un worker de
gunicorn por cada pestania, y con 8 se congela todo. Por eso `revision` es
`volatile`, se escribe con el candado y se lee sin el, y lo mismo el contador
del razonador. Nada que se agregue al pulso puede llamar a un metodo
`synchronized` del gateway.

**Tampoco carga la ontologia ni cuenta como uso.** `peekRevision` no pasa por
`forProject`: no crea un `ProjectOntology` vacio para cada proyecto consultado
ni le renueva el `touch`, asi que una pestania abierta no impide la liberacion
por inactividad. Sin nada cargado el token viene vacio, y el cliente lo ignora:
vacio quiere decir "no esta en memoria", no "cambio".

**El `epoch` distingue una recarga de una edicion.** Descartar, restaurar o
reiniciar la JVM crean una instancia nueva cuya revision vuelve a empezar; sin
el `epoch`, la revision 3 de antes y la de despues se confundirian.

## El grafo de la ontologia

Las vistas de `editor/` que cuelgan de `graph/` no arman el grafo: se lo piden al
gateway, que es el unico que tiene la ontologia en memoria. El armado vive en
`java-gateway/src/main/java/com/prgrado/gateway/GraphJson.java`.

Todo lo que se devuelve esta acotado, porque el tamano de una ontologia real no
lo esta:

| Tope | Cuanto | Que corta |
| --- | --- | --- |
| `GRAPH_LIMIT` | 150 nodos | el vecindario que se dibuja |
| `SEED_SHARE` | 40% del tope | cuantas clases raiz se siembran |
| `MAX_EDGES_PER_NODE` | 40 aristas | el abanico de un solo nodo |
| `GRAPH_NEIGHBOR_PAGE` | 40 vecinos | el menu de "elegir cuales" |
| `MAX_CLOSURE_NODES` | 2000 nodos | el cierre de aristas entre lo dibujado |
| `MAX_TREE_CHILDREN` | 200 clases | un nivel del arbol |
| `GRAPH_SEARCH_LIMIT` | 20 resultados | el buscador |

El tope de semillas existe porque una ontologia puede tener miles de clases sin
superclase —un borrador plano, un import que no resolvio—: sembrarlas todas
devolvia el grafo entero por mas que el tope de nodos dijera otra cosa. Se
reserva el resto del cupo para lo que cuelga de ellas, o el lienzo abriria con
150 circulos sueltos y ninguna arista.

El gateway mantiene tres indices cacheados por numero de revision, que se
invalidan solos cuando Django llama a `bumpRevision()` desde el decorador
`ontology_mutation`:

- **entidades**: IRI, nombre visible y las dos formas en minusculas, para que el
  buscador no tenga que bajar decenas de miles de strings en cada tecleo;
- **jerarquia del arbol** (`toldHierarchy`): hijas por padre, primer nivel, y
  que ramas salen de una equivalencia. No es la de los axiomas `SubClassOf`:
  suma la herencia que vive adentro de una equivalencia, que es la misma que
  arma el editor, para que la jerarquia no se lea distinta segun la pantalla.
  La usan el arbol —una vez por cada nivel que se abre— y el lienzo, que
  siembra ese primer nivel cuando se abre sin pedir un nodo. Armarla recorre
  todos los axiomas de subclase y de equivalencia, y resuelve el nombre de
  cada clase una vez para ordenar por el;
- **restricciones**, por sujeto y por relleno: el relleno de `p some B` vive
  adentro de una expresion anonima y la OWL API no lo indexa, asi que saber que
  clases apuntan a B exigiria recorrer todos los axiomas en cada pedido.

## El enriquecimiento

Que hace y como se usa esta en el README de la raiz ("Enriquecimiento con la API
onto-pipeline"). Aca, donde esta cada cosa y como se engancha con el resto.

| Archivo | Que tiene |
| --- | --- |
| `enrichment/client.py` | Lo unico que le habla a la API. Solo biblioteca estandar. Separa los pedidos a la API (con `X-Auth-Key`) de los del almacen de archivos (URLs firmadas, sin clave, solo `http`/`https`) |
| `enrichment/services.py` | Todo el recorrido: biblioteca, lanzar, seguir, cargar, revisar, atribuir al guardar y que archivos se conservan. El docstring del modulo lo resume en cinco pasos |
| `enrichment/views.py` | La API HTTP; su docstring lista los endpoints |
| `enrichment/models.py` | `EnrichmentRun` (con el ciclo de estados y fases en su docstring), `EnrichmentSession` y `CorpusDocument` |
| `enrichment/apps.py` | Dos senales: al borrar un proyecto se borra su carpeta, y despues de cada commit de una ontologia se limpian los resultados que ya no se pueden cargar |
| `enrichment/dev/mock_pipeline.py` | La API simulada de `start-mock-api.bat`. Solo para desarrollo; es lo unico que usa `rdflib` |
| `enrichment/management/commands/clean_enrichment_files.py` | Aplica la regla de que se conserva a todo lo que hay en disco y borra temporales abandonados |

Cada `EnrichmentRun` puede guardar el modelo y los parametros declarados a mano
al iniciar la corrida (`model_name` y `model_parameters` en el POST y en las
respuestas). Son opcionales y sirven para trazabilidad: no se envian a la API de
onto-pipeline ni modifican su configuracion. Las corridas anteriores quedan con
ambos campos vacios.

**Las conversiones de formato las hace el gateway** (`editor.utils.convert_ontology_file`,
que llama a `OWLGateway.convertOntology`). Django no lee ni escribe RDF: un archivo
convertido por otro lado se escribe distinto que uno guardado por el editor, y
compararlos daria diferencias que nadie hizo.

**Lo que tarda corre en un hilo** (`services._in_background`) con un latido cada
15 segundos (`_Heartbeat`, que actualiza `phase_since`). La fase dice que se esta
haciendo: `dispatching` (preparar y subir), `finishing` (bajar y convertir) o
`loading` (cargar en el editor). `refresh_run`, que corre en cada consulta de la
pantalla, es quien nota un latido cortado y decide: falla, retoma o avisa.
Lo que tiene que hacerlo un solo hilo se reclama con un `UPDATE` condicional
sobre la fase, que es atomico: dos pantallas consultando a la vez no bajan dos
veces el resultado, y dos clics no cargan dos veces.

**Con el editor se cruza en dos puntos.** Cargar exige el modo edicion
(`versioning.editing.require_holder`) al empezar y otra vez justo antes de
reemplazar la ontologia, dentro de `projects.utils.project_lock`, el mismo
candado que toman `acquire` y `release`. Y guardar con una corrida cargada pasa
por `editor.views._save_with_enrichment`, que compara contra el ultimo commit en
vez de usar el diario del gateway —cargar deja el diario en cero, asi que el
diario no tiene lo que agrego la API— y marca cada cambio con
`services.attribute_changes`.

**Tests.** `enrichment/tests.py` reemplaza la API y el gateway por dobles, asi que
no necesita ninguno de los dos levantado. En la suite el segundo plano esta
apagado (`ENRICHMENT_BACKGROUND`, ver `settings.py`): un hilo usa otra conexion a
la base y no veria los datos del test, que viven en una transaccion sin
commitear. Lo que cuesta de verdad —parsear axiomas canonicos, aplanar un TriG,
comparar archivos— se prueba del lado de Java (`CanonicalAxiomsTest`,
`TrigFlattenerTest`, `DiffJsonTest`).

## Base de datos

Se usa PostgreSQL, tambien en desarrollo. La configuracion esta en `ontoitera/settings.py` y
lee las credenciales del entorno:

```python
DATABASES = {
    'default': {
        'ENGINE': 'django.db.backends.postgresql',
        'NAME': os.environ.get('DB_NAME', 'ontoitera'),
        'USER': os.environ.get('DB_USER', 'postgres'),
        'PASSWORD': os.environ.get('DB_PASSWORD', ''),
        'HOST': os.environ.get('DB_HOST', 'localhost'),
        'PORT': os.environ.get('DB_PORT', '5432'),
    }
}
```

Esas variables salen de `django-app/.env`, que no se versiona. Hay que crearlo copiando
`.env.example` y completando la contrasena:

```bash
copy .env.example .env
```

El servicio de PostgreSQL tiene que estar corriendo antes de levantar Django; si no, el
backend falla con un error de conexion varios segundos despues de arrancar.

Las tablas de usuarios, grupos, permisos y sesiones vienen de Django:

- `auth_user`
- `auth_group`
- `auth_permission`
- `django_session`

Ademas de la base, cada proyecto tiene su propio repositorio git en
`owl_files/projects/<project_id>/`, donde viven los `.owl` importados. Ese arbol no se
versiona en el repositorio principal. Al lado, en `owl_files/enrichment/`, van los
documentos y resultados del enriquecimiento, tampoco versionados.

## Instalacion

```bash
install-deps.bat
```

Crea el entorno virtual `.venv` si no existe e instala `requirements.txt` dentro. Es
idempotente: se puede volver a correr cada vez que cambian las dependencias.

El equivalente a mano, si se prefiere:

```bash
python -m venv .venv
.venv\Scripts\activate
pip install -r requirements.txt
```

En Linux/macOS, activar el entorno con:

```bash
source .venv/bin/activate
```

## Migraciones

Este paso crea las tablas en la base PostgreSQL configurada en `.env`. La base tiene que
existir previamente (o crearla con `reset_db`, ver mas abajo):

```bash
python manage.py migrate
```

## Tests

```bash
run-tests.bat                       corre todo
run-tests.bat versioning            corre una app
run-tests.bat --verbosity 2         pasa flags al test runner
```

Django crea una base aparte (`test_<DB_NAME>`) y la borra al terminar. Ademas, la suite corre
contra un arbol de ontologias temporal y con el gateway Java fuera de alcance, asi que no toca
los datos de desarrollo ni depende de si el gateway esta levantado. **No hace falta tener el
gateway corriendo para correr los tests.**

Los modulos que auditan y miden lo hacen en modo "mejor esfuerzo": si fallan, lo registran y
siguen. Varios tests recorren esos caminos a proposito, y sus tracebacks se silencian para que
la salida quede legible. Cuando haga falta verlos:

```bash
set ONTOITERA_TEST_LOGS=1
run-tests.bat
```

## Medir el rendimiento del gateway

Las decisiones de rendimiento del editor se tomaron midiendo y no estimando, asi
que el banco de mediciones quedo en el repositorio para poder repetir los
numeros cuando alguien dude de si un cambio mejoro o empeoro algo:

```bash
python manage.py bench_gateway ruta/a/la/ontologia.owl
```

Necesita el gateway levantado. Cronometra la carga, cada seccion de la
estructura, el detalle de una clase (en frio y en caliente), el volcado a disco
y las metricas de calidad; ademas informa la forma del arbol —cuantas raices,
cuantas obsoletas quedaron fuera, cuantas clases tienen etiqueta— y el heap
realmente retenido.

No toca la base ni los repositorios de los proyectos: usa un id de proyecto
propio dentro del gateway, escribe el volcado a un temporal y libera la
ontologia al terminar.

`--sin-volcado` saltea la medicion mas lenta cuando solo interesa la lectura.

## Base de prueba

Desde la raiz del repositorio:

- `reset-db.bat`: borra la base, los repositorios git de ontologias y la carpeta del
  enriquecimiento, y los vuelve a crear vacios. Envuelve al comando
  `python manage.py reset_db`.
- `seed-test-data.bat`: carga los datos de prueba en la base actual sin borrar nada.

## Limpiar lo que dejo el enriquecimiento

```bash
python manage.py clean_enrichment_files
```

Borra los archivos de las corridas que ya no se van a usar (la misma regla que
se aplica sola al guardar, descartar o commitear) y los temporales de mas de un
dia que dejo un proceso que murio. No toca la biblioteca de documentos. Sirve
para lo que quedo en disco de antes de esa regla.

## Servidor de desarrollo

```bash
python manage.py runserver
```

Disponible en `http://127.0.0.1:8000/`.

## API de autenticacion

Base URL: `http://127.0.0.1:8000/api/auth/`

### Obtener CSRF

```http
GET /api/auth/csrf/
```

Devuelve un token CSRF y prepara la cookie necesaria para POST desde el frontend.

### Consultar sesion

```http
GET /api/auth/session/
```

Devuelve si hay usuario autenticado y datos basicos del usuario.

### Registro

```http
POST /api/auth/register/
Content-Type: application/json
X-CSRFToken: <token>
```

Body:

```json
{
  "username": "usuario",
  "password": "contrasena_segura",
  "password_confirm": "contrasena_segura",
  "email": "usuario@email.com",
  "full_name": "Nombre Usuario",
  "language": "es"
}
```

Valida la contrasena con las reglas de Django, crea el usuario inactivo y le
manda un codigo de seis digitos en el idioma indicado. No inicia sesion: responde
202 y falta verificar el email.

### Verificar el email

```http
POST /api/auth/verify-email/
Content-Type: application/json
X-CSRFToken: <token>
```

Body:

```json
{
  "username": "usuario",
  "code": "123456"
}
```

Activa la cuenta e inicia sesion. `POST /api/auth/verify-email/resend/`, con
`username`, manda otro codigo.

### Login

```http
POST /api/auth/login/
Content-Type: application/json
X-CSRFToken: <token>
```

Body:

```json
{
  "username": "usuario",
  "password": "contrasena_segura"
}
```

Responde 403 con `code: "email_not_verified"` si falta verificar el email.

### Logout

```http
POST /api/auth/logout/
Content-Type: application/json
X-CSRFToken: <token>
```

### Cambio de email

```http
POST /api/auth/email-change/
POST /api/auth/email-change/confirm/
DELETE /api/auth/email-change/
```

El primero, con `email` y `current_password`, manda un codigo a la direccion
nueva; el segundo, con `code`, la confirma, y el tercero cancela el cambio. Hasta
confirmarlo sigue valiendo el email anterior; el nuevo viaja en `pending_email`.

## Admin

Crear un superusuario:

```bash
python manage.py createsuperuser
```

Luego entrar a `http://127.0.0.1:8000/admin/`.

Desde ahi se pueden ver y administrar usuarios, grupos y permisos.

El superusuario entra solo al panel: `POST /api/auth/login/` lo rechaza con 403
y, aunque tenga el panel abierto, la API lo trata como sin sesion
(`accounts/middleware.py`). Tampoco se lo puede sumar a un proyecto.

### Dar de baja o eliminar una cuenta

Se hace solo desde el panel, en la lista de usuarios: nadie puede darse de baja
a si mismo. El "Eliminar" de Django no se ofrece, porque casi cualquier cuenta
tiene algo que la protege. En su lugar hay dos acciones, y las dos muestran antes
que proyectos se borran y quien los pierde, y si alguien los esta editando:

- **Dar de baja**, para una cuenta real cuyo trabajo importa. Se borran sus
  proyectos propios, con sus participantes. La cuenta queda sin acceso y su
  usuario pasa a ser `eliminado-<id>`, pero conserva su nombre y su email: lo que
  hizo en proyectos ajenos se sigue viendo como suyo, "Ana Lopez (Usuario
  eliminado)", y nadie puede registrarse con ese email. Nadie puede elegir un
  usuario que empiece con `eliminado-`.
- **Eliminar por completo**, para una cuenta que no importa. Se borran todos los
  proyectos donde dejo algun rastro, aunque no sean suyos y aunque ya no
  participe, y despues la cuenta con su auditoria, como si no hubiera existido.

Las dos son irreversibles. A quienes pierden un proyecto les llega una
notificacion que no nombra a la cuenta, y en la auditoria queda una entrada a
nombre del administrador. Ninguna se puede aplicar a la propia cuenta ni a un
superusuario. Para cortar el acceso por un tiempo alcanza con destildar
"Activo". La logica esta en `accounts/removal.py`.
