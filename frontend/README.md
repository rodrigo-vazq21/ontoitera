# frontend

Frontend React/Vite del proyecto.

Incluye:

- Pantalla inicial con logo y acciones.
- Login.
- Registro.
- Consulta de sesion activa.
- Logout.
- Vista estatica de proyectos disponible despues de iniciar sesion.

## Instalacion

```bash
npm install
```

## Configuracion

En desarrollo local, por defecto el frontend usa rutas relativas (`/api/...`) y el proxy de Vite hacia Django.
No hace falta definir `VITE_API_URL` para correr local.

Si se necesita otra URL (por ejemplo entorno remoto), crear `frontend/.env`:

```env
VITE_API_URL=http://127.0.0.1:8000
```

Para evitar errores de CSRF, mantener el mismo host en frontend y backend dentro de la misma sesion (por ejemplo usar siempre `127.0.0.1`, o siempre `localhost`).

## Desarrollo

```bash
npm run dev
```

Disponible en `http://127.0.0.1:5173/`.

## Build

```bash
npm run build
```

## Flujo de autenticacion

El frontend usa cookies de sesion de Django, por eso las llamadas `fetch` se hacen con:

```ts
credentials: "include"
```

Para operaciones `POST`, primero pide un token en:

```text
GET /api/auth/csrf/
```

Luego envia el token en el header:

```text
X-CSRFToken
```

Esto permite reutilizar la proteccion CSRF de Django sin inventar un sistema propio de tokens.

## Vista de proyectos

La vista post-login esta en:

```text
src/projects/components/ProjectDashboard.tsx
```

Por ahora usa datos mock locales:

```ts
function getMockProjects() {
  return initialProjects;
}
```

Mas adelante esa funcion se reemplaza por datos del backend.

Forma recomendada del JSON que deberia devolver Django:

```json
[
  {
    "id": 1,
    "title": "Ontologia sobre Liceos",
    "favorite": true,
    "private": true,
    "description": "Descripcion del proyecto",
    "members": [
      {
        "username": "prueba1",
        "name": "Romina Busiello",
        "initials": "RB",
        "roles": ["Administrador del proyecto", "Cientifico de datos"],
        "versionsApprover": true
      },
      {
        "username": "prueba2",
        "name": "Usuario Dos",
        "initials": "UD",
        "roles": ["Ingeniero en ontologias"],
        "versionsApprover": false
      }
    ]
  }
]
```

Endpoints sugeridos para backend:

```text
GET    /api/projects/
POST   /api/projects/
PATCH  /api/projects/<id>/favorite/
```

La vista actual ya maneja en frontend:

- `home`: muestra todos los proyectos.
- `favorites`: muestra solo los proyectos con `favorite: true`.
- Boton favorito por tarjeta: alterna `favorite` entre `true` y `false`.
- Flechas laterales: paginan el listado visible de proyectos.
- Menu de usuario: abre opciones de configuracion/contactos desde el avatar.
- Datos mock de participantes, usernames y roles por proyecto.

Importante: esta pantalla no toca backend todavia. Se asume que mas adelante una funcion/API traera los proyectos con sus participantes y roles.

Conexion en frontend:

1. Crear `src/projects/api/projectsApi.ts`.
2. Agregar una funcion `getProjects()` que haga `fetch("/api/projects/")` con `credentials: "include"`.
3. En `ProjectDashboard.tsx`, reemplazar `getMockProjects()` por la llamada real.
4. Cargar los proyectos en `useEffect`.
5. Para el chip de favorito, llamar a `PATCH /api/projects/<id>/favorite/` y actualizar el estado local.
6. Para imagen de perfil, hacer que `/api/auth/session/` devuelva `profile_image_url`; el avatar ya esta preparado para mostrarla si existe.

Ejemplo base:

```ts
const API_BASE_URL = import.meta.env.VITE_API_URL || "";

export async function getProjects() {
  const response = await fetch(`${API_BASE_URL}/api/projects/`, {
    credentials: "include",
  });

  if (!response.ok) {
    throw new Error("No se pudieron cargar los proyectos");
  }

  return response.json();
}
```

En Django conviene crear una app `projects` con un modelo `Project` relacionado al usuario creador y, si se necesitan colaboradores, una relacion `ManyToManyField` con `User`.

## Vista de grafo de la ontologia

Se llega desde el sidebar de un proyecto abierto: **Vista de grafo**. Dibuja la
ontologia como grafo de nodos y relaciones, al estilo de GraphDB.

Archivos:

```text
src/ontology/api/ontologyGraphApi.ts           contrato con el backend + tipos
src/ontology/graph/graphStyles.ts              paleta, etiquetas y tamano de nodos
src/ontology/graph/forceGraph.ts               motor de dibujo D3 (imperativo)
src/ontology/components/OntologyGraphView.tsx  pantalla: toolbar, filtros, estados
src/ontology/components/NodeDetailsPanel.tsx   panel del nodo seleccionado
src/ontology/components/ClassNavigator.tsx     arbol de clases, para ubicarse
```

Los estilos estan en `src/App.css`, en la seccion con prefijo `og-`.

Dependencias: `d3-selection`, `d3-force`, `d3-zoom` y `d3-drag` (modulos sueltos
de D3, no el paquete `d3` completo). React maneja la UI y el estado; D3 maneja el
SVG. Esa separacion es a proposito: si React redibujara cada nodo en cada tick de
la simulacion, el grafo se arrastraria con pocas decenas de nodos.

### El grafo nunca llega entero

Es la decision que ordena todo lo demas. Una ontologia real tiene decenas de
miles de clases —go-basic tiene 38.092— y un layout de fuerzas no las sostiene:
cada paso de la simulacion recalcula la geometria de todas las aristas.

El backend devuelve vecindarios acotados y la pantalla se arma pidiendo de a
pedazos:

- La carga inicial trae las clases principales y sus hijas directas, con tope de
  nodos.
- Cada nodo viaja con `neighbor_count`: cuantos vecinos tiene **en la
  ontologia**. Cuantos faltan por dibujar lo calcula la vista restando los que ya
  estan en el lienzo (`pendingByNode`), porque el backend responde por subgrafos
  y no sabe que hay en pantalla.
- Expandir un nodo trae un tramo de sus vecinos; `next_offset` dice desde donde
  sigue el siguiente. Lo lleva el backend, que es el que corta: contar los nodos
  nuevos de la respuesta se queda corto cuando dos aristas llegan al mismo
  vecino.
- "Elegir cuales" lista los vecinos uno por uno, cada uno con su nodo y sus
  aristas ya armados, para traer solo el que se quiera sin otro pedido.
- Como el lienzo termina siendo una union de subgrafos, las aristas *entre* esos
  subgrafos no vienen en ninguna respuesta: las completa `fetchGraphClosure`
  cada vez que cambia el conjunto de nodos dibujados.

### Endpoints

Todos requieren sesion y pertenecer al proyecto.

```text
GET  /api/editor/<id>/graph/?root=<iri>                    vecindario inicial
GET  /api/editor/<id>/graph/neighbors/?node=&offset=       un tramo de vecinos
GET  /api/editor/<id>/graph/neighbors/list/?node=&offset=  el menu de vecinos
POST /api/editor/<id>/graph/closure/                       aristas entre lo dibujado
GET  /api/editor/<id>/graph/axioms/?node=                  axiomas de una entidad
POST /api/editor/<id>/graph/nodes/                         lo dibujado, con los nombres de ahora
GET  /api/editor/<id>/rendering/options/                   que ofrece "Mostrar como"
GET  /api/editor/<id>/graph/search/?q=                     buscador de entidades
GET  /api/editor/<id>/graph/classes/?parent=               un nivel del arbol
```

Forma del vecindario:

```json
{
  "has_ontology": true,
  "ontology_iri": "http://ejemplo.org/mi-ontologia",
  "ontology_name": "mi-ontologia",
  "nodes": [
    {
      "id": "http://ejemplo.org/mi-ontologia#Persona",
      "iri": "http://ejemplo.org/mi-ontologia#Persona",
      "label": "Persona",
      "kind": "class",
      "comment": "rdfs:comment, opcional",
      "neighbor_count": 12
    }
  ],
  "edges": [
    {
      "id": "clave-unica-de-la-arista",
      "source": "id del nodo origen",
      "target": "id del nodo destino",
      "label": "subClassOf",
      "kind": "subclass_of"
    }
  ],
  "truncated": false
}
```

- `kind` de nodo: `class`, `individual`, `literal`. (`datatype` existe en la
  paleta pero el backend todavia no lo emite.)
- `kind` de arista: `subclass_of`, `instance_of`, `object_property`,
  `data_property`, `equivalent_class`, `disjoint_with`.
- Los literales no son recursos, asi que no tienen `iri`; su `id` lo arma el
  backend con el sujeto, la propiedad y el valor.
- Cada arista necesita `id` propio porque entre dos nodos puede haber varias.
- `truncated` avisa que quedaron nodos o aristas afuera de lo devuelto.

El arbol de clases responde `{ parent, classes, total, truncated }`: el nivel
viene acotado y el total va aparte, porque una jerarquia plana puede tener miles
de hijas colgando del mismo padre.

Muestra la **misma jerarquia que el arbol del editor**, que no es la de los
axiomas `SubClassOf`: suma la herencia que vive adentro de una equivalencia. Sin
eso, una clase definida como `PizzaItaliana EquivalentTo Pizza and (...)`
aparecia como raiz en el grafo y colgando de `Pizza` en el editor, siendo la
misma ontologia. Cada fila trae `derived` cuando cuelga de su padre por esa
definicion, y el arbol la marca con las barras de equivalencia adentro del
circulo, igual que el editor (`ClassDot`, compartido por las dos pantallas).

Cada fila trae su nombre en el "Mostrar como" de quien mira —el mismo que el
lienzo— y el nivel viene ordenado por ese nombre. Al cambiar el modo se vuelven
a pedir los niveles abiertos, sin cerrar ninguna rama.

El arbol y el buscador saltean las clases marcadas con `owl:deprecated` en todos
los niveles: son historia que no se navega, y en GO son casi 14.000. Siguen
apareciendo en el lienzo si se expande el padre.

Expandir un nodo trae hasta `NEIGHBOR_PAGE_SIZE` vecinos, no todos los que
falten: el backend corta el abanico de un solo nodo. Por eso el boton dice
"Expandir 40 de 200" y no "Expandir 200".

### Que relaciones se dibujan

Ademas de la herencia, los individuos y las aserciones, se dibujan las
**restricciones** con los dos extremos nombrados: `A subClassOf p some B` es una
arista `object_property` de A a B, etiquetada en Manchester abreviado
(`part_of some`, `hasTopping only`, `hasBase min 1`). Entran las que estan en
`SubClassOf` y en `EquivalentTo`, incluidas las que viajan adentro de una
interseccion, que es como se define una clase en la mayoria de las ontologias de
dominio.

No se entra en uniones ni negaciones: una arista por `not (p some B)` afirmaria
justo lo contrario de lo que el axioma dice.

Los operandos de esa interseccion que son clases nombradas se dibujan como
herencia normal: en `InterestingPizza EquivalentTo Pizza and (hasTopping min 3)`
no hay ningun `SubClassOf`, y sin leerlo la clase quedaba sin una sola conexion.
No es una inferencia —el razonador estructural de la OWL API, que no razona nada,
reporta lo mismo; uno de verdad encontraria bastante mas— y va sin distinguir
porque es la misma relacion, que es como la dibuja Protege.

Lo que se distingue es la clase. Las que tienen condiciones suficientes
(`EquivalentTo`) llegan con `defined` y llevan una marca en el nodo, igual que el
icono propio que Protege les da: es ahi donde esta la diferencia, y no en cada
una de las aristas que salen de esa definicion.

Todas las aristas van en linea llena y se distinguen por color. Antes tres tipos
iban punteados con tres patrones distintos, sin nada en comun: el trazo no
significaba nada y solo agregaba ruido.

Las disyunciones arrancan ocultas desde la leyenda: se declaran de a pares, y en
pizza son 796 de 885 aristas —tapan la herencia, que es lo que uno viene a ver.

### Con que texto se nombra cada nodo

Con el "Mostrar como" de quien mira, el mismo del editor: las opciones de
Protege, descritas en el README de la raiz. Va en la barra y no en el panel de
filtros porque no esconde ni muestra nada: cambia como se lee todo el lienzo.

Los nombres los resuelve el gateway, nodos y aristas de propiedad por igual. Al
cambiar el modo, la pantalla le pide los mismos nodos (`graph/nodes/`) y cambia
solo los textos: los ids no dependen del nombre, asi que nada se mueve de lugar
ni se dibuja dos veces. El arbol, el buscador y el panel del nodo se vuelven a
pedir.

### Si el backend no responde

Se propaga el error y la pantalla lo muestra. Un 503 significa que el gateway
Java no esta levantado.

No hay una ontologia de ejemplo a la que caer. Mientras el endpoint no existia
habia una, y se quito: mostrarle datos inventados a alguien que vino a mirar su
propia ontologia es peor que mostrarle el error.

## Restaurar un estado anterior

En el detalle de un guardado de la ontologia —no en la lista del historial:
es una accion sobre ese punto y conviene decidirla mirando que hizo— aparece
`Restaurar este estado` para quien tenga el permiso `REVERT_ONTOLOGY`.

El dialogo (`RestoreDialog`) no calcula el diff solo: cargar la otra ontologia
entera son casi diez segundos sobre go-basic, asi que hay un boton
`Ver que cambia` para quien quiera verlo. Restaurar no lo necesita —el backend
lo calcula igual—, asi que quien ya sabe a donde va no espera de gusto. Lo que
si se resuelve al abrir es que archivos entran, que no toca el gateway.

No hay selector de alcance: cada guardado toca exactamente un archivo, porque
importar y guardar commitean uno solo y el estado local del editor esta
ignorado. El backend igual acepta un alcance, por si algun dia un guardado mueve
varios.

El dialogo avisa lo que mas sorprende de la operacion: restaurar la v0.3 no
devuelve a la v0.3, crea un guardado nuevo con su contenido. Nada del historial
se borra.
