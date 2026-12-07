# java-gateway con Maven

## Configurar JAVA_HOME en la sesion actual

En PowerShell, si necesitas forzar el JDK para esta consola, usa:

```powershell
$env:JAVA_HOME = "C:\Program Files\Java\jdk-21"
$env:Path = "$env:JAVA_HOME\bin;" + $env:Path
```

Si `JAVA_HOME` ya apunta al JDK correcto, puedes omitir este paso.

## Verificar Java y Maven

```powershell
java -version
mvn -version            # maven instalado
./mvnw.cmd -version     # maven wrapper
```

Si quieres usar siempre la version de Maven definida por el proyecto, usa Maven Wrapper:

```powershell
./mvnw.cmd -version
```

## Compilar el gateway

Desde la carpeta `java-gateway`:

```powershell
./mvnw.cmd clean compile
```

## Ejecutar OWLGateway con Maven

```powershell
./mvnw.cmd exec:java
```

El `pom.xml` ya define `com.prgrado.gateway.OWLGateway` como `mainClass`, por lo que no hace falta pasarla por linea de comandos.

## Flujo rapido en una sola sesion

```powershell
$env:JAVA_HOME = "C:\Program Files\Java\jdk-21"
$env:Path = "$env:JAVA_HOME\bin;" + $env:Path
java -version
./mvnw.cmd clean compile
./mvnw.cmd exec:java
```

Al iniciar correctamente, el proceso dejara el gateway Py4J escuchando en el puerto `25333`.

## Estructura Java actual

- Clase principal: `src/main/java/com/prgrado/gateway/OWLGateway.java`
- Main class en Maven: `com.prgrado.gateway.OWLGateway`

## Lo que usa el enriquecimiento

El enriquecimiento (ver el README de la raiz) apoya en el gateway todo lo que
toca RDF: Django no lee ni escribe ontologias por su cuenta.

- **`OWLGateway.convertOntology`**: la unica conversion de formatos de la
  aplicacion. Pasa la ontologia del proyecto a Turtle para mandarla a la API, y el
  resultado de la API a RDF/XML para cargarlo en el editor. Tambien la usa el
  import de un `.ttl`. No pasa por ningun proyecto ni frena a quien edite.
- **`TrigFlattener`**: la API devuelve TriG, con un grafo por documento. Se lo
  aplana a Turtle, juntando los grafos, antes de leerlo. No se usa el parser TriG
  de la OWL API (el de rdf4j) porque ante un `[ ... ] .` suelto —la forma en que
  la OWL API escribe las anotaciones de axioma— agrega un triple que no esta en
  el archivo, y en una ontologia con muchas anotaciones eso son miles de
  sugerencias falsas.
- **`CanonicalAxioms`**: rechazar o volver a aceptar una sugerencia es encontrar
  un axioma por su forma canonica (sintaxis funcional en una linea) y sacarlo o
  ponerlo. Contempla los literales con saltos de linea, que la forma canonica
  aplasta, y los nodos en blanco, cuyos ids cambian en cada carga. Lo que se saca
  se guarda, y volver a aceptarlo pone ese mismo objeto.
- **`DiffJson`**: las sugerencias son el diff entre la ontologia y el resultado.
  Una declaracion cuenta si la entidad no existe del otro lado (una clase nueva
  figura como tal), y los axiomas con nodos en blanco se comparan sin los ids.

**`jaxb-api` en el `pom.xml`.** rdf4j, que llega con la OWL API, lo necesita y el
JDK ya no lo trae. Sin el compila y arranca igual, y cualquier lectura que pase
por un parser de rdf4j cae con `NoClassDefFoundError`. Si una conversion falla con
`HexBinaryAdapter` en el mensaje, el gateway se compilo sin esa dependencia.

## Tests

```powershell
./mvnw.cmd test                           # todo
./mvnw.cmd test "-Dtest=DiffJsonTest"     # una clase
```

Si muchos tests fallan a la vez con "Unresolved compilation problem", no es el
codigo: son clases que el editor (la extension de Java de VS Code) compilo con
errores dentro de `target/`. `./mvnw.cmd clean test` lo resuelve; con el gateway
corriendo, borrar solo `target/test-classes`, porque `clean` borra tambien las
clases que esta usando.

## Si OWLGateway cambia en el futuro

Si cambias nombre de clase o package, recuerda actualizar estos puntos para mantener la ejecucion:

1. Ruta del archivo en `src/main/java/...` acorde al package Java.
2. Declaracion `package ...;` al inicio del archivo Java.
3. Valor `mainClass` del plugin `exec-maven-plugin` en `pom.xml`.

Despues valida con:

```powershell
./mvnw.cmd clean compile
./mvnw.cmd exec:java
```