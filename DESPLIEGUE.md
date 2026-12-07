# Despliegue en el VPS

Pasos realizados para desplegar OntoItera en la VPS Ubuntu 24.04 usando nginx
como servidor web y con HTTPS.

## Que se levanta

El despliegue consta de cuatro procesos corriendo simultaneamente.
Solo nginx queda expuesto a Internet.
Los otros tres se comunican por loopback.

| Proceso | Puerto Escucha | Quien le habla |
----------------------------------------------
| nginx | 80 y 443 | internet |
| gunicorn (Django) | 127.0.0.1:8000 | nginx |
| java-gateway (py4j) | 127.0.0.1:25333 | Django |
| PostgreSQL | 127.0.0.1:5432 | Django |

Hacia afuera, Django es el unico que sale a Internet: le habla a la API de
enriquecimiento (onto-pipeline, `ONTO_PIPELINE_URL`) y al almacen de archivos
cuyas URLs firmadas devuelve esa API. No se abre ningun puerto para eso; alcanza
con la politica de `ufw` del paso 2, que permite toda conexion saliente.

## Particularidades del VPS de Antel

Tres cosas condicionan el orden de los pasos:

1. **No hay firewall de red delante configurado.** Antel no filtra nada antes de la maquina:
   todo puerto que un proceso abra queda visible desde internet en ese instante.
   Por eso se configura `ufw` dentro de las primeras cosas.
2. **Es un contenedor OpenVZ**, no una maquina virtual (`systemd-detect-virt`
   dice `openvz`, el disco es `/dev/ploopNNNN`). Comparte kernel con el host, y
   los nucleos y la memoria son cuota compartida con otros contenedores. Es lo
   que descarta Docker y deja systemd nativo como opcion.
3. **La imagen viene minima, con algunas cosas preinstaladas**: 
	Sin `curl`, con Apache escuchando en `*:80`, en locale `POSIX` y con 
	`/etc/localtime` apuntando a un archivo `Host` que no tiene forma `Area/Zona`.

## Por que systemd nativo y no contenedores

El despliegue podria haberse empaquetado con Docker Compose. Se descarto por dos
motivos independientes: una incompatibilidad tecnica con el entorno de ejecucion
y un criterio metodologico del trabajo.


**OpenVZ** es una tecnologia de virtualizacion a nivel de sistema operativo. Un
unico kernel, el del anfitrion, ejecuta simultaneamente varias instancias
aisladas entre si. El aislamiento se construye con espacios de nombres
(*namespaces*) y grupos de control (*cgroups*) del kernel, administrados por el
anfitrion. La instancia resultante presenta la apariencia de un servidor
completo, pero **no posee el kernel**: no puede cargar modulos ni modificar
subsistemas que el anfitrion no le haya delegado explicitamente.

**Docker** es un motor de contenedores que emplea esas mismas primitivas del
kernel —namespaces, cgroups, sistemas de archivos de union y netfilter— pero
desde el espacio de usuario y bajo demanda: cada contenedor que levanta
implica crear espacios de nombres nuevos, una jerarquia de cgroups nueva, un
sistema de archivos superpuesto y reglas de filtrado y traduccion de direcciones.


Ambas tecnologias son virtualizacion a nivel de sistema operativo y compiten por
las mismas primitivas. La diferencia esta en el rol: OpenVZ ya las utilizo
para construir el contenedor en el que se ejecuta el despliegue, mientras que
Docker necesita volver a utilizarlas para construir contenedores propios
adentro de aquel. El escenario es de anidamiento, y su viabilidad depende de que
el anfitrion delegue el control de cuatro subsistemas:

1. **Jerarquia de cgroups.** Docker crea subjerarquias para limitar memoria y
   CPU de cada contenedor. Requiere un subarbol de control escribible, que el
   anfitrion debe delegar de forma expresa.
2. **Sistema de archivos por capas.** El controlador habitual, `overlay2`,
   requiere montar overlayfs dentro del contenedor, operacion que el anfitrion
   puede no permitir de forma anidada. El controlador alternativo, `vfs`, no
   comparte capas: **copia el arbol de archivos completo por cada una**, con un
   costo de espacio y tiempo lineal en la cantidad de capas.
3. **Modulos de kernel.** Docker depende de `overlay`, `br_netfilter` e
   `ip_tables`. Un contenedor no puede ejecutar `modprobe`: si el anfitrion no
   cargo esos modulos, no existe alternativa desde adentro.
4. **Reglas de netfilter.** La red puente y la traduccion de direcciones de los
   puertos publicados exigen capacidades de administracion de red sobre un
   espacio de nombres propio, que el anfitrion puede retener.


Por otro lado, el despliegue mediante systemd permite realizar una configuracion
explicita, inspeccionable y justificable, con buena documentación.
Son archivos breves donde cada parametro corresponde a una decision con fundamento
—la cantidad de workers, el tiempo maximo de una peticion, el locale del proceso, 
la interfaz a la que se ata cada servicio— y su estado efectivo se verifica con 
`systemctl cat`, `journalctl` y `ss -ltnp`.

En un despliegue basado en imagenes, parte de esa configuracion queda distribuida
entre el `Dockerfile`, la imagen base y los valores por defecto del motor, con lo
que el fundamento de cada decision resulta menos accesible. El diagnostico
tambien es mas directo sin la capa intermedia: los cuatro procesos registran en
un unico destino y la topologia de puertos se observa sin redes virtuales
interpuestas.

---

## Criterios del despliegue

El procedimiento que sigue no es una secuencia de instalacion generica: tanto el
orden de los pasos como varias de las decisiones responden a lo observado en el
relevamiento inicial del servidor y a cuatro criterios fijados de antemano.

### Relevamiento previo

Antes de modificar nada se inspecciono el servidor entregado, con el fin de
determinar sobre que entorno se estaba trabajando. Se relevaron cinco aspectos:

| Aspecto | Herramienta | Por que interesa |
| --- | --- | --- |
| Tipo de virtualizacion | `systemd-detect-virt`, `df -h` | Determina que tecnologias de despliegue son viables y si los recursos informados son propios o compartidos |
| Recursos disponibles | `nproc`, `free -h`, `df -h`, `df -i` | Permiten dimensionar la memoria de la JVM y la cantidad de procesos del servidor de aplicaciones |
| Estado de la red | `ss -ltnp`, `ufw status` | Establece que servicios ya escuchan, en que interfaz, y si existe algun filtro previo |
| Software preinstalado | `lsb_release`, `python3 --version` | Determina que versiones sirven y que componentes hay que reemplazar |
| Configuracion regional | `locale`, `/etc/localtime` | Condiciona la codificacion de los nombres de archivo y la interpretacion de fechas |

### Criterios adoptados

**Seguridad.** Exposicion minima: cada servicio se ata a la interfaz mas
restrictiva que su funcion permita, el acceso administrativo se realiza con
cuentas nominadas y autenticacion por clave publica, y la aplicacion se ejecuta
bajo una cuenta sin privilegios ni interprete de comandos. Las medidas de red se
aplican **antes** de levantar servicios, no despues, dado que no existe filtrado
previo a la maquina.

**Estabilidad.** Los procesos se administran con systemd, lo que aporta reinicio
automatico ante fallo, orden de arranque declarado y estado observable. Las
versiones de las dependencias quedan fijadas: Java 21 por requerimiento del
`pom.xml`, Node 22 por requerimiento de Vite, y los paquetes de Python y de
JavaScript instalados a partir de archivos de bloqueo.

**Rendimiento.** Los parametros que dependen de la carga real se dimensionan a
partir del relevamiento y no de sus valores por defecto: memoria maxima de la
JVM, cantidad de procesos de trabajo, tiempo maximo de una peticion y tamano
maximo de subida. En los cuatro casos el valor de fabrica resulta inadecuado
para ontologias de tamano realista, y en tres de ellos produce fallos que no son
faciles de atribuir a su causa.

**Entendimiento de bajo nivel.** Cada componente se instala y configura de forma
explicita, y toda decision queda justificada y verificable mediante una orden
concreta. Se prefiere una configuracion inspeccionable y explicable a una que
funcione sin que se conozca el motivo.

### Orden del procedimiento

Del cruce entre el relevamiento y los criterios surge la secuencia:

| Pasos | Etapa | Motivo del orden |
| --- | --- | --- |
| 0 | Relevamiento | Establece el punto de partida y sirve de referencia para la verificacion final |
| 1-2 | Acceso y red | Se resuelven primero porque la maquina esta expuesta desde su entrega |
| 3-4 | Base del sistema | Paquetes, configuracion regional, cuenta de servicio y base de datos |
| 5-6 | Aplicacion | Codigo, entorno de ejecucion, configuracion y esquema de la base |
| 7-12 | Exposicion publica | Nombre de dominio, servicios, servidor web y cifrado |
| 13-17 | Verificacion y operacion | Comprobacion punta a punta y procedimientos de mantenimiento |

## 0. Reconocimiento del sistema

Se comienza realizando una insepccion del estado actual de la VPS:

```bash
lsb_release -a ("Muestra toda la información disponible del sistema");
uname -r ("Muestra la versión exacta del kernel"); 
systemd-detect-virt ("Para detectar si corre en un entorno virtualizado");
nproc ("nucleos disponibles");
free -h ("memoria RAM disponible"); 
df -h /; df -i / ("tamaño de disco disponible e inodos");
locale ("variables de entorno que controlan el idioma, los formatos de fecha y números de tu sistema.");
python3 --version ("version de python");
sudo ss -ltnp ("información de los sockets"); 
sudo ufw status verbose ("estado de firewall básico");
```

De `ss -ltnp` sale la lista de lo que ya escucha y en que interfaz. Al terminar
el despliegue se corre otra vez y se compara: solo nginx debe quedar en una
interfaz publica.

Resultado en esta maquina: 8 nucleos, 16 GB de RAM, 471 GB libres, Python
3.12.3, `apache2` en `*:80`, y locale `POSIX`.

## 1. Usuario nominado, clave SSH y cerrar root

Se modifica el mecanismo de acceso usando root mediante la consola de VPS.

Se crea una cuenta personal de acceso con permiso `sudo` y otra para el servicio:

- **La personal**: con `sudo`, entra por SSH con clave. "Nominada"
  quiere decir que el log dice quien hizo cada cosa.
- **La de servicio** (`ontoitera`): sin contrasena y sin shell. Bajo ella corren
  gunicorn y la JVM. No entra por SSH ni puede usar `sudo`.

En la maquina local se genera el par de claves (`ssh-keygen -t ed25519 -f~/.ssh/id_ed25519_vps`).

```bash
adduser user
usermod -aG sudo user

mkdir -p /home/user/.ssh
chmod 700 /home/user/.ssh
echo 'ssh-ed25519 AAAA... clave pública' > /home/user/.ssh/authorized_keys
chmod 600 /home/user/.ssh/authorized_keys
chown -R user:user /home/user/.ssh
```

Los permisos de esos dos comandos hacen falta y `sshd` los verifica. El `700` del
directorio y el `600` del archivo dejan lectura y escritura solo para el dueño.

`authorized_keys` es la lista de claves habilitadas para entrar
como ese usuario. Si otra cuenta pudiera escribir en el archivo, le bastaria
agregar la suya para entrar en su lugar. Por eso `sshd` verifica los permisos
antes de leerlo y, si detecta que alguien mas puede modificarlo, ignora el
archivo entero en vez de confiar en el. Ese control se llama `StrictModes` y
viene activado por defecto.


**Probar desde maquina propia** `ssh user@<IP>`, despues `whoami` devuelve user y `sudo whoami` root.

### Configuracion del servidor SSH

`sshd` lee su configuracion de `/etc/ssh/sshd_config` y, mediante una directiva
`Include` ubicada al comienzo de ese archivo, tambien de todos los archivos con
extension `.conf` del directorio `/etc/ssh/sshd_config.d/`.

Las modificaciones se aplican en un archivo propio dentro de ese directorio, y no
editando `sshd_config`. El motivo es que `sshd_config` es un archivo de
configuracion administrado por el gestor de paquetes: modificarlo hace que cada
actualizacion de `openssh-server` solicite resolver un conflicto entre la version
del paquete y la local. Un archivo separado no presenta ese conflicto y ademas
agrupa los cambios propios, lo que permite revisarlos o revertirlos sin analizar
un archivo de mas de cien lineas.

```bash
# Las cuatro directivas siguientes hacen que el servidor acepte unicamente
# autenticacion por clave publica y que root deje de ser un destino valido.
#
#   PermitRootLogin no              root deja de poder autenticarse por SSH. La
#                                   cuenta sigue existiendo y es alcanzable por
#                                   `sudo` y por la consola de Antel.
#   PasswordAuthentication no       se rechaza toda autenticacion por contrasena.
#   KbdInteractiveAuthentication no cierra la via interactiva de PAM, que es el
#                                   otro camino por el que puede llegar una
#                                   contrasena; desactivar solo la anterior deja
#                                   esta disponible.
#   PubkeyAuthentication yes        queda habilitada la autenticacion por clave.
sudo tee /etc/ssh/sshd_config.d/00-endurecimiento.conf > /dev/null <<'EOF'
PermitRootLogin no
PasswordAuthentication no
KbdInteractiveAuthentication no
PubkeyAuthentication yes
EOF
```

El nombre del archivo comienza con `00-` por la regla de precedencia de OpenSSH:
para cada directiva se conserva el primer valor encontrado, y los archivos
del directorio se procesan en orden alfabetico. La imagen provista incluye
`PermitRootLogin yes` al final de `sshd_config`, pero la directiva `Include`
figura en la linea 12, de modo que lo definido en el directorio se lee antes y
prevalece.

```bash
# El directorio de separacion de privilegios: sshd forkea un proceso sin
# privilegios que procesa el protocolo antes de autenticar, y lo confina ahi.
# `sshd -T` valida ese entorno, no solo la sintaxis, y falla si no existe.
sudo mkdir -p /run/sshd

# Verificacion de sintaxis, sin afectar al servicio en ejecucion.
sudo sshd -t && echo "sintaxis valida"

# Para comprobar.
sudo sshd -T | grep -E "^(permitrootlogin|passwordauthentication|pubkeyauthentication)"

sudo systemctl restart ssh
```

`sshd -T` muestra lo que servidor interpreto.

## 2. Filtrado de red

`ufw` (*Uncomplicated Firewall*) es una interfaz de administracion sobre
`netfilter` que es el subsistema de filtrado de paquetes del kernel de Linux.

Este paso se ejecuta antes de instalar servicios porque el relevamiento
determino que no existe filtrado previo a la maquina. En esas condiciones, todo
puerto que un proceso abra queda accesible desde Internet en el mismo momento en
que el proceso arranca.

```bash
# ufw filtra IPv4 e IPv6 por separado. Si la maquina tuviera direccion IPv6
# publica y esta opcion estuviera desactivada, el filtrado seria parcial.
grep IPV6 /etc/default/ufw

# Politica por defecto: se deniega toda conexion entrante y se permite toda saliente.
sudo ufw default deny incoming
sudo ufw default allow outgoing

# Regla para SSH. `limit` permite la conexion pero descarta a una direccion que
# abra mas de seis conexiones en treinta segundos.
sudo ufw limit OpenSSH

sudo ufw enable
sudo ufw status verbose
```

La politica `deny incoming` no afecta a las descargas de paquetes ni a las
dependencias que resuelve Maven. `netfilter` mantiene una tabla de conexiones
(*conntrack*), de modo que las respuestas a una conexion iniciada por el propio
servidor se clasifican como *established* y no como conexion entrante nueva.

**La regla de SSH debe existir antes de `enable`.** Habilitar el filtrado con la
politica por defecto y sin esa regla interrumpe la sesion en curso.

Los puertos 80 y 443 se habilitan en el paso 11, una vez que exista un servicio
que los atienda.

## 3. Paquetes del sistema

### Liberacion del puerto 80

```bash
# La imagen provista incluye Apache en ejecucion sobre todas las interfaces.
# Se detiene y se deshabilita el arranque automatico antes de instalar nginx:
# con el puerto ocupado, nginx no puede iniciarse.
sudo systemctl disable --now apache2

# Comprobacion.
sudo ss -ltnp | grep ':80'
```

### Actualizacion

`apt` es el gestor de paquetes de alto nivel de Debian y Ubuntu: resuelve
dependencias y descarga los paquetes. `dpkg` es la capa inferior, que los
instala y ejecuta sus scripts de configuracion.

```bash
# Actualiza el indice de paquetes disponibles.
sudo apt update

# Instala las versiones nuevas. NEEDRESTART_MODE=a hace que los servicios
# afectados se reinicien automaticamente, en lugar de abrir un dialogo que
# interrumpe la ejecucion.
sudo NEEDRESTART_MODE=a apt upgrade -y
```

### Fallo de `tzdata`

En esta imagen, `apt upgrade` interrumpe la configuracion de dieciocho paquetes.
Los mensajes de `dpkg` informan un unico fallo, en `tzdata`, y diecisiete casos de
`dependency problems - leaving unconfigured`, que son paquetes que dependen de
el (`libpython3.12-stdlib`, `postgresql-16`, `python3`, `ufw`, entre otros).

```bash
# Reintenta configurar todo lo que quedo pendiente y muestra el error original.
sudo dpkg --configure -a

# Origen del fallo: el enlace apunta a un archivo sin forma "Area/Zona".
ls -la /etc/localtime
```

`/usr/share/zoneinfo/Host` es un archivo que introduce Virtuozzo para que el
contenedor herede la hora del anfitrion. El script de post-instalacion de
`tzdata` descompone el destino del enlace en area y zona para consultar la
configuracion registrada en `debconf`; `Host` no contiene separador, la consulta
se realiza sobre una plantilla inexistente y el script termina con error.

```bash
# Se restituye un enlace con forma valida. Etc/UTC coincide con lo que ya
# declaran /etc/timezone y debconf, de modo que el sistema queda consistente.
sudo ln -sfn /usr/share/zoneinfo/Etc/UTC /etc/localtime
sudo dpkg --configure -a
```

Los dieciocho paquetes se configuran en cascada.

### Configuracion regional

El *locale* define, entre otras cosas, la codificacion con que los programas
interpretan cadenas de bytes. La imagen viene configurada en `POSIX`, equivalente
a `C`, que no contempla UTF-8.

Esto tiene consecuencias directas sobre el sistema desplegado. La maquina virtual
de Java toma de esa variable la codificacion de los nombres de archivo
(`sun.jnu.encoding`), y `git`, que se invoca como subproceso desde `GitPython`,
hereda el mismo entorno. Un archivo `.owl` cuyo nombre contenga caracteres no
ASCII podria resultar inaccesible.

```bash
# C.UTF-8 en lugar de es_UY.UTF-8: esta incorporado en la biblioteca estandar,
# no requiere generacion previa, y ordena por valor de byte, lo que hace que el
# ordenamiento sea determinista. La traduccion de la interfaz la resuelve Django.
sudo localectl set-locale LANG=C.UTF-8

# La zona horaria del sistema alinea las marcas de tiempo de journalctl con las
# que muestra el historial de auditoria de la aplicacion, cuya configuracion
# TIME_ZONE ya es America/Montevideo.
sudo timedatectl set-timezone America/Montevideo
```

El locale se establece al iniciar sesion, de modo que es necesario cerrar la
sesion SSH y abrir una nueva para que tome efecto.

### Instalacion

```bash
sudo apt install -y curl python3-venv python3-dev build-essential \
                    postgresql postgresql-contrib libpq-dev \
                    openjdk-21-jdk-headless maven git nginx
```

| Paquete | Funcion |
| --- | --- |
| `curl` | Cliente HTTP de linea de comandos. No viene en la imagen y se requiere para el resto del procedimiento |
| `python3-venv` | Modulo de entornos virtuales, distribuido por separado del interprete en Debian y Ubuntu |
| `python3-dev`, `build-essential` | Encabezados de C y compilador, necesarios si alguna dependencia debe compilarse |
| `postgresql`, `postgresql-contrib` | Motor de base de datos y modulos adicionales |
| `libpq-dev` | Biblioteca cliente de PostgreSQL, requerida por `psycopg` |
| `openjdk-21-jdk-headless` | Entorno de desarrollo de Java sin bibliotecas graficas. La version 21 la fija `maven.compiler.release` en el `pom.xml`; se instala el JDK y no el JRE porque el gateway se compila en el servidor |
| `maven` | Resolucion de dependencias y compilacion del gateway |
| `git` | Cumple dos funciones: obtiene el codigo del repositorio y es el motor del versionado de ontologias, que `GitPython` invoca como binario del sistema |
| `nginx` | Servidor web y proxy inverso |

Node.js se instala desde el repositorio del proyecto y no desde el de la
distribucion: Ubuntu 24.04 provee la version 18 y Vite 8 requiere 20.19 o
superior.

```bash
# Se descarga el script de configuracion del repositorio y se revisa antes de
# ejecutarlo con privilegios: lo unico que hace es agregar la clave GPG del
# proveedor y un archivo en /etc/apt/sources.list.d/.
curl -fsSL https://deb.nodesource.com/setup_22.x -o /tmp/nodesource_setup.sh
head -40 /tmp/nodesource_setup.sh

# -E preserva las variables de entorno, que el script usa para detectar la
# distribucion.
sudo -E bash /tmp/nodesource_setup.sh
sudo apt install -y nodejs
```

```bash
# Verificacion. `mvn -version` debe informar el JDK 21 recien instalado.
java -version; node --version; mvn -version; psql --version

# zoneinfo es el modulo de Python que depende de tzdata: si importa, la cadena
# de paquetes que habia quedado sin configurar esta sana.
python3 -c "import zoneinfo; print('ok')"
```

## 4. Cuenta de servicio, rutas y base de datos

### Cuenta de servicio

```bash
# --system    cuenta de sistema: identificador menor a 1000, sin contrasena y
#             sin vencimiento. Es la convencion para cuentas que no son de una
#             persona.
# --group     crea un grupo homonimo, al que puede sumarse una cuenta personal
#             para obtener lectura sobre los archivos del servicio.
# --shell     /usr/sbin/nologin: no existe interprete de comandos que obtener,
#             aun si alguien lograra autenticarse como esta cuenta.
sudo adduser --system --group --home /opt/ontoitera --shell /usr/sbin/nologin ontoitera
```

Bajo esta cuenta se ejecutan el servidor de aplicaciones y la maquina virtual de
Java. No dispone de acceso remoto ni de privilegios de administracion, de modo
que una vulnerabilidad en la aplicacion no otorga control sobre el sistema.

### Rutas

```bash
sudo mkdir -p /var/lib/ontoitera/owl_files/projects /var/lib/ontoitera/static /var/lib/ontoitera/cache /var/lib/ontoitera/media
sudo chown -R ontoitera:ontoitera /var/lib/ontoitera
```


- **`/opt/ontoitera`** contiene el codigo, se obtiene del repositorio.
- **`/var/lib/ontoitera`** Los repositorios git de cada proyecto con todas las
	versiones de cada archivo `.owl`.

`ONTOLOGY_REPOS_ROOT` se configura por variable de entorno.

- **`/var/lib/ontoitera/cache`** guarda por unos minutos el calculo de la
  vista previa de una restauracion, para paginarlo sin recalcularlo. Se
  configura con `DIFF_CACHE_DIR`. No va en `/tmp` porque Django lee esos
  archivos con `pickle`, y la carpeta tiene que ser solo de la cuenta de
  servicio. No hace falta respaldarla.
- **`/var/lib/ontoitera/owl_files/enrichment`** guarda los documentos que
  cada proyecto sube para enriquecer y lo que devuelve la API en cada corrida.
  No se crea a mano: Django la crea al usarla, al lado de la de repositorios
  (`ENRICHMENT_STORAGE_ROOT` la mueve a otro lado). No puede ir adentro de
  `projects/`, porque cada proyecto ahi es un repositorio git y un archivo
  suelto contaria como cambio sin guardar. Los documentos se respaldan; los
  resultados de cada corrida se borran solos cuando dejan de usarse.

### Base de datos

```bash
# Estado del servicio e interfaz en la que escucha. Debe ser 127.0.0.1 y [::1];
# nunca 0.0.0.0, que expondria la base a la red.
systemctl status postgresql --no-pager
sudo ss -ltnp | grep 5432

# Codificacion de las bases existentes. Interesa la columna Encoding.
sudo -u postgres psql -l
```

```bash
# Contrasena de 32 caracteres alfanumericos. Se excluyen los simbolos porque el
# valor se escribe tanto en un archivo .env como en una sentencia SQL, con
# reglas de escape distintas.
tr -dc 'A-Za-z0-9' </dev/urandom | head -c 32; echo
```

```bash
sudo -u postgres psql -c "CREATE USER ontoitera WITH PASSWORD 'LA_GENERADA';"

# TEMPLATE template0 con codificacion explicita: una base nueva se copia por
# defecto de template1 y hereda su codificacion, sea cual sea. Partir de la
# plantilla sin configuracion regional y declarar los tres parametros hace que
# el resultado no dependa del locale del sistema.
sudo -u postgres psql -c "CREATE DATABASE ontoitera OWNER ontoitera ENCODING 'UTF8' TEMPLATE template0 LC_COLLATE 'C.UTF-8' LC_CTYPE 'C.UTF-8';"
```

## 5. Codigo, entorno de ejecucion y configuracion

### Obtencion del codigo

El repositorio es privado, por lo que el servidor necesita credenciales para
clonarlo. Se emplea una **clave de despliegue**: un par de claves SSH asociado a
un unico repositorio, con permiso de solo lectura. Es preferible a un token
personal, que otorga acceso a la totalidad de la cuenta y ademas caduca.

```bash
sudo -u ontoitera -H mkdir -p /opt/ontoitera/.ssh
sudo -u ontoitera -H chmod 700 /opt/ontoitera/.ssh

# -N "" genera la clave sin frase de paso. Es necesario porque las
# actualizaciones se ejecutan de forma desatendida y no hay quien la escriba.
sudo -u ontoitera -H ssh-keygen -t ed25519 -f /opt/ontoitera/.ssh/id_ed25519 -N "" -C "deploy-ontoitera-vps"
sudo cat /opt/ontoitera/.ssh/id_ed25519.pub
```

La clave publica se registra en **Settings -> Deploy keys del repositorio**, no
en las claves de la cuenta, y **sin habilitar acceso de escritura**: el servidor
consume codigo y no lo produce.

```bash
# La respuesta saluda con "usuario/repositorio" y no solo con el usuario, lo que
# confirma que se trata de una clave de despliegue con alcance limitado.
sudo -u ontoitera -H ssh -T git@github.com

sudo -u ontoitera -H git clone -b master git@github.com:rodrigo-vazq21/prgrado_owl.git /opt/ontoitera/app
```

Todas las ordenes se ejecutan con `sudo -u ontoitera`, de modo que los archivos
creados pertenezcan a la cuenta de servicio. `-H` establece la variable `HOME` en
el directorio de esa cuenta, necesario para que `git` y `ssh` localicen su
configuracion.

### Entorno virtual de Python

Un entorno virtual es un arbol de directorios con un interprete y un conjunto de
paquetes propios, independiente de los del sistema. Evita que las dependencias de
la aplicacion interfieran con las que el sistema operativo instala para sus
propias herramientas.

```bash
sudo -u ontoitera -H python3 -m venv /opt/ontoitera/venv
sudo -u ontoitera -H /opt/ontoitera/venv/bin/pip install --upgrade pip
sudo -u ontoitera -H /opt/ontoitera/venv/bin/pip install -r /opt/ontoitera/app/django-app/requirements.txt
```

El entorno se ubica fuera del arbol del repositorio, de modo que ninguna
operacion de `git` lo alcance y el codigo desplegado sea exactamente el que
declara el repositorio.

Se invoca a `pip` y a `python` por su ruta completa en lugar de activar el
entorno. La activacion es una comodidad del interprete de comandos interactivo;
en ordenes sueltas y en las unidades de systemd la ruta explicita elimina toda
ambiguedad sobre que interprete se ejecuto.

```bash
# Permite a la cuenta personal leer el arbol del servicio sin sudo. El directorio
# es 0750, de modo que el acceso proviene de la pertenencia al grupo. Requiere
# cerrar y reabrir la sesion, porque los grupos se resuelven al iniciarla.
sudo usermod -aG ontoitera rodrigo
```

### Archivo de configuracion

La aplicacion obtiene su configuracion sensible y dependiente del entorno de un
archivo `.env` que no se versiona. Los valores por defecto de `settings.py`
corresponden al entorno de desarrollo, de modo que las variables que siguen son
las que lo convierten en un despliegue de produccion.

```bash
# Clave de firma de sesiones y tokens CSRF. Debe ser distinta de la de
# desarrollo, que esta publicada en el repositorio.
sudo -u ontoitera -H /opt/ontoitera/venv/bin/python -c \
  "from django.core.management.utils import get_random_secret_key as k; print(k())"
```

```bash
sudo tee /opt/ontoitera/app/django-app/.env > /dev/null <<'EOF'
DB_NAME=ontoitera
DB_USER=ontoitera
DB_PASSWORD=LA_DEL_PASO_4
DB_HOST=localhost
DB_PORT=5432

SECRET_KEY=LA_GENERADA_RECIEN
DEBUG=False
ALLOWED_HOSTS=ontoitera.duckdns.org,localhost,127.0.0.1
CSRF_TRUSTED_ORIGINS=https://ontoitera.duckdns.org
STATIC_ROOT=/var/lib/ontoitera/static
MEDIA_ROOT=/var/lib/ontoitera/media
ONTOLOGY_REPOS_ROOT=/var/lib/ontoitera/owl_files/projects
DIFF_CACHE_DIR=/var/lib/ontoitera/cache/diffs
SECURE_HSTS_SECONDS=0

ONTO_PIPELINE_URL=LA_URL_DE_LA_API
ONTO_PIPELINE_KEY=LA_CLAVE_DE_LA_API

# Correo transaccional. Completar en el servidor con los valores de Gmail y
# una contrasena de aplicacion, nunca con la contrasena normal.
SMTP_HOST=
SMTP_PORT=
SMTP_USE_TLS=
SMTP_USERNAME=
SMTP_PASSWORD=
SMTP_FROM_EMAIL=
SMTP_FROM_NAME=
APP_DISPLAY_NAME=
EOF

# El archivo contiene la contrasena de la base y la clave de firma. `sudo tee`
# lo crea con propietario root, por lo que ambas ordenes acompanan siempre a la
# escritura.
sudo chown ontoitera:ontoitera /opt/ontoitera/app/django-app/.env
sudo chmod 600 /opt/ontoitera/app/django-app/.env
```

Tres de esas variables requieren aclaracion adicional.

- **`ALLOWED_HOSTS`** enumera los nombres por los que Django acepta ser
  invocado. Con `DEBUG=False` y esta lista vacia, el framework rechaza toda
  peticion. Se incluyen `localhost` y `127.0.0.1` para permitir el diagnostico
  local con `curl`.
- **`CSRF_TRUSTED_ORIGINS`** incluye el esquema completo, dado que `http://` y
  `https://` constituyen origenes distintos.
- **`SECURE_HSTS_SECONDS=0`** deshabilita HSTS en principio. La directiva es
  irrevocable durante el plazo que declara, por lo que se activa recien en el
  paso 12 y con un valor reducido.

Las dos ultimas son las de la API de enriquecimiento. **`ONTO_PIPELINE_KEY`**
es una sola para todo el despliegue de la API y la provee quien la administra;
es lo segundo mas sensible del archivo despues de la contrasena de la base, y
nunca llega al navegador. **`ONTO_PIPELINE_URL`** es la raiz de la API, con su
puerto y sin barra al final (`http://servidor:8000`), y la provee la misma
persona. Con
`http`, la clave y las respuestas viajan sin cifrar entre el VPS y la API: si la
API ofrece `https`, conviene usarlo. Sin estas dos variables la aplicacion
funciona igual, y la pestania de enriquecimiento avisa que la API no esta
configurada.

### Correo de verificacion de cuentas

El registro crea la cuenta inactiva, genera un codigo de seis digitos y lo
envia por correo. El codigo se guarda solamente como hash, vence a los diez
minutos, permite hasta cinco intentos y puede reenviarse luego de un minuto. La
cuenta puede iniciar sesion recien despues de ingresar el codigo correcto. Si no
se verifica antes de que venza el codigo, otro registro con el mismo usuario o el
mismo email la reemplaza.

Para que el envio sea real en produccion se debe preparar la cuenta de Google:

1. Activar la verificacion en dos pasos de `ontoiterasoporte@gmail.com`.
2. Crear una **contrasena de aplicacion** exclusiva para OntoItera desde la
   configuracion de seguridad de Google.
3. Guardarla solo como `SMTP_PASSWORD` en el `.env` del servidor y
   conservar los permisos `600` del archivo. No usar la contrasena normal de la
   cuenta ni agregar el secreto al repositorio.
4. Reiniciar Gunicorn para que Django relea las variables:

```bash
sudo systemctl restart ontoitera-web
```

Dos variables mas son opcionales. `SMTP_TIMEOUT_SECONDS` es cuanto se espera al
servidor de correo en cada paso, diez segundos si no esta. `EMAIL_BACKGROUND=0`
hace que las notificaciones y la recuperacion de contrasena salgan dentro del
pedido en vez de en un hilo aparte; sirve solo para diagnosticar. Lo que ese hilo
tenga pendiente al reiniciar Gunicorn puede no llegar a enviarse.

Si falta alguna de las variables `SMTP_*` del archivo, salvo `SMTP_USE_TLS`, la
aplicacion usa `LogEmailSender`: en desarrollo muestra el correo en la consola en
vez de abrir una conexion, y con `DEBUG=False` lo descarta, para que los codigos
no queden en los registros. En ningun caso entrega mensajes. En produccion se
comprueba la configuracion con un envio controlado a traves de la misma interfaz:

```bash
sudo -u ontoitera -H /opt/ontoitera/venv/bin/python \
  /opt/ontoitera/app/django-app/manage.py shell -c \
  "from accounts.email_sender import get_email_sender; get_email_sender().send('DESTINATARIO_DE_PRUEBA', 'Prueba SMTP de OntoItera', '<p>Configuracion correcta.</p>', 'Configuracion correcta.'); print('enviado')"
```

El comando debe imprimir `enviado` y el mensaje debe llegar al destinatario. Despues
se prueba el recorrido completo registrando una direccion nueva, verificando
que no pueda iniciar sesion antes del codigo y confirmando que si pueda hacerlo
despues. Si una credencial fue compartida por chat o por otro canal, se revoca y
se genera otra antes de configurar el servidor.

Apagar `DEBUG` produce dos efectos adicionales: se reactivan los cuatro
validadores de contrasena de Django, y las cookies se marcan `Secure`, con lo que
la aplicacion deja de funcionar sobre HTTP sin cifrar.

```bash
# Comprobacion de conectividad sin efectos secundarios: se conecta a PostgreSQL
# leyendo el .env y lista el estado de las migraciones, sin aplicarlas.
sudo -u ontoitera -H /opt/ontoitera/venv/bin/python /opt/ontoitera/app/django-app/manage.py showmigrations
```

## 6. Esquema de la base, archivos estaticos y cuenta administradora

```bash
# Crea las tablas de Django y de las aplicaciones del proyecto.
sudo -u ontoitera -H /opt/ontoitera/venv/bin/python /opt/ontoitera/app/django-app/manage.py migrate

# Copia a STATIC_ROOT los archivos estaticos de las aplicaciones instaladas,
# para que los sirva nginx.
sudo -u ontoitera -H /opt/ontoitera/venv/bin/python /opt/ontoitera/app/django-app/manage.py collectstatic --noinput

# Cuenta con acceso al panel de administracion. Sirve solo para el panel: la
# aplicacion la rechaza, asi que para usarla hay que registrar otra cuenta.
sudo -u ontoitera -H /opt/ontoitera/venv/bin/python /opt/ontoitera/app/django-app/manage.py createsuperuser

# Verificacion de esa siembra automatica.
sudo -u postgres psql -d ontoitera -c "select code, name from roles order by code;"
```


`collectstatic` solo es necesario con `DEBUG=False`. Con `DEBUG=True`, Django
localiza y sirve esos archivos por si mismo; con la depuracion desactivada se
niega a hacerlo, por diseno, dado que servir archivos corresponde al servidor
web. El resultado son unos 200 archivos, todos bajo `admin/`, que es la unica
aplicacion instalada con estaticos propios. **El frontend no participa de este
mecanismo**: Vite lo compila a `frontend/dist/` y nginx lo sirve directamente.
Omitir este paso hace que el panel de administracion cargue sin hojas de estilo.

## 7. Nombre de dominio

Una autoridad certificadora emite certificados para **nombres de dominio**, no
para direcciones IP, por lo que se requiere un nombre antes de poder habilitar
HTTPS. Se utiliza DuckDNS, un servicio gratuito de DNS dinamico que asocia un
subdominio a la direccion que se le indique.

En el sitio del proveedor se registra el subdominio y se sustituye la direccion
propuesta —que corresponde al equipo desde el que se navega— por la del servidor.
El servicio entrega un token, que es la credencial que autoriza a modificar ese
registro.

DuckDNS da de baja los registros que no se actualizan durante 30 dias, de
modo que la actualizacion periodica no es opcional. Se implementa con una unidad
de systemd de tipo `oneshot` y un temporizador.

```bash
# El token se almacena en un archivo separado con permisos restringidos, y no
# dentro de la unidad: el contenido de una unidad es legible por cualquier
# cuenta mediante `systemctl cat`.
sudo tee /etc/duckdns.env > /dev/null <<'EOF'
DUCKDNS_DOMAIN=ontoitera
DUCKDNS_TOKEN=el-token
EOF
sudo chmod 600 /etc/duckdns.env
```

`DUCKDNS_DOMAIN` contiene solo la etiqueta, sin el sufijo `.duckdns.org`. El
formato que interpreta systemd es literal: no admite comillas ni espacios
alrededor del signo igual.

```bash
sudo tee /etc/systemd/system/duckdns.service > /dev/null <<'EOF'
[Unit]
Description=Actualizar el registro DNS de DuckDNS
After=network-online.target
Wants=network-online.target

[Service]
Type=oneshot
EnvironmentFile=/etc/duckdns.env
ExecStart=/usr/bin/curl -fsS --retry 3 "https://www.duckdns.org/update?domains=${DUCKDNS_DOMAIN}&token=${DUCKDNS_TOKEN}&ip="
EOF

sudo tee /etc/systemd/system/duckdns.timer > /dev/null <<'EOF'
[Unit]
Description=Actualizar DuckDNS cada seis horas

[Timer]
OnBootSec=2min
OnUnitActiveSec=6h
Persistent=true

[Install]
WantedBy=timers.target
EOF

sudo systemctl daemon-reload
sudo systemctl enable --now duckdns.timer
sudo systemctl start duckdns.service
```

`Type=oneshot` declara un proceso que ejecuta una tarea y finaliza, en lugar de
uno que permanece en ejecucion. `Persistent=true` hace que, si el equipo estuvo
apagado en el momento programado, la ejecucion se realice al arrancar.

El parametro `ip=` se envia vacio de forma deliberada: indica al servicio que
utilice la direccion de origen de la peticion, con lo que el actualizador no
necesita conocer la propia.

```bash
# La respuesta del servicio debe ser OK. KO indica token o subdominio erroneos,
# sin precisar cual de los dos.
sudo systemctl status duckdns.service --no-pager

# Resolucion del nombre. Se usa getent y no dig porque este ultimo pertenece a
# un paquete que la imagen no incluye.
getent hosts ontoitera.duckdns.org
```

## 8. Gateway Java

El gateway es un proceso Java que expone las operaciones de la OWL API a Django
mediante Py4J, un puente que permite invocar objetos Java desde Python sobre un
socket TCP. Mantiene una ontologia por proyecto en memoria, lo que condiciona
tanto su dimensionamiento como el tratamiento de sus reinicios.

### Compilacion

```bash
# Compila las clases del gateway. La primera ejecucion descarga la OWL API y sus
# dependencias, unos 200 MB, al repositorio local de Maven en /opt/ontoitera/.m2.
sudo -u ontoitera -H sh -c 'cd /opt/ontoitera/app/java-gateway && mvn -q clean compile'

# Escribe en classpath.txt la lista de archivos .jar de los que depende el
# gateway, separados por dos puntos.
sudo -u ontoitera -H sh -c 'cd /opt/ontoitera/app/java-gateway && mvn -q dependency:build-classpath -Dmdep.outputFile=classpath.txt'
```

Se emplea el `mvn` del sistema y no el envoltorio `mvnw` incluido en el
repositorio, porque este ultimo puede llegar del clonado sin permiso de
ejecucion: git en Windows no siempre preserva ese atributo.

El archivo `classpath.txt` permite iniciar el proceso directamente con `java`, en
lugar de mantener a Maven en ejecucion como supervisor, que es el esquema que usa
`start-all.bat` en el entorno de desarrollo mediante `exec:java`.

### Script de arranque

La orden de arranque se coloca en un script y no dentro de la unidad de systemd.
El motivo es que systemd realiza su propia sustitucion de variables sobre el
valor de `ExecStart`, lo que obliga a escapar la sustitucion de ordenes que lee
el classpath. Un script resuelve el problema y ademas permite modificar los
parametros de la JVM sin recargar la configuracion de systemd.

```bash
sudo -u ontoitera tee /opt/ontoitera/gateway-start.sh > /dev/null <<'EOF'
#!/bin/sh
# Arranca el gateway py4j con el classpath generado por Maven.
#
# -Xmx8g                    Limite superior de memoria de la JVM, no reserva: se
#                           solicita solo si la ontologia cargada lo requiere.
#                           Dimensionado sobre los 16 GB relevados en el paso 0.
# -XX:+ExitOnOutOfMemoryError  Termina el proceso ante agotamiento de memoria en
#                           lugar de continuar en estado inconsistente. systemd
#                           lo reinicia.
# -XX:G1PeriodicGCInterval, MinHeapFreeRatio, MaxHeapFreeRatio
#                           Hacen que el recolector devuelva memoria al sistema
#                           operativo en lugar de retener el maximo historico.
set -e
cd /opt/ontoitera/app/java-gateway
exec /usr/bin/java \
	-Xmx8g \
	-XX:+ExitOnOutOfMemoryError \
	-XX:G1PeriodicGCInterval=300000 \
	-XX:MinHeapFreeRatio=10 \
	-XX:MaxHeapFreeRatio=30 \
	-cp "target/classes:$(cat classpath.txt)" \
	com.prgrado.gateway.OWLGateway
EOF
sudo chmod 755 /opt/ontoitera/gateway-start.sh
```

### Unidad de systemd

```bash
sudo tee /etc/systemd/system/ontoitera-gateway.service > /dev/null <<'EOF'
[Unit]
Description=OntoItera - gateway Java (OWL API + py4j)
After=network.target

[Service]
Type=simple
User=ontoitera
Group=ontoitera
Environment=LANG=C.UTF-8
Environment=LC_ALL=C.UTF-8
ExecStart=/opt/ontoitera/gateway-start.sh
Restart=on-failure
RestartSec=5

# Aislamiento: ver "Aislamiento del gateway" mas abajo.
NoNewPrivileges=true
ProtectSystem=strict
ProtectHome=true
ReadWritePaths=/var/lib/ontoitera/owl_files /tmp
IPAddressDeny=10.0.0.0/8 172.16.0.0/12 192.168.0.0/16 169.254.0.0/16 100.64.0.0/10 fc00::/7 fe80::/10
PrivateDevices=true

[Install]
WantedBy=multi-user.target
EOF

sudo systemctl daemon-reload
sudo systemctl enable --now ontoitera-gateway
```

Las directivas de la unidad cumplen las siguientes funciones.

- **`User` y `Group`** hacen que el proceso se ejecute bajo la cuenta de servicio
  y no como root.
- **`Environment=LANG` y `LC_ALL`** son necesarias porque **los servicios de
  systemd no heredan la configuracion regional de una sesion de usuario**: se
  inician con el entorno minimo del proceso 1. Sin ellas, la JVM interpretaria
  los nombres de archivo en ASCII, con las consecuencias descritas en el paso 3.
- **`Restart=on-failure`** reinicia el proceso si termina con error, pero no si
  se detuvo deliberadamente.
- **`WantedBy=multi-user.target`** hace que la unidad se inicie durante el
  arranque del sistema.

```bash
# Debe informar 127.0.0.1:25333. Puede aparecer como [::ffff:127.0.0.1], que es
# la representacion IPv4-mapeada de un socket de doble pila y sigue siendo
# loopback. Nunca 0.0.0.0.
sudo ss -ltnp | grep 25333
```

Reiniciar el gateway descarta las modificaciones no guardadas, dado que
residen en memoria de la JVM y no en el archivo.

### Aislamiento del gateway

El gateway procesa archivos de origen no controlado: los `.owl` que suben los
usuarios y los `owl:imports` que se descargan de la web. Esos archivos se
analizan sintacticamente y nunca se ejecutan, y el codigo aplica sus propias
defensas: descarga solo por `http` y `https`, rechaza direcciones internas,
impone topes de tamano y de tiempo, y no persiste lo descargado (clases
`SafeImportFetcher` y `OntologyLoading`). Las directivas de aislamiento de la
unidad cubren el caso que el codigo no puede prever: una falla desconocida en
alguna biblioteca que permitiera ejecutar codigo. En ese escenario, el alcance
de un atacante se limita a lo que el proceso tiene permitido.

- **`ProtectSystem=strict`** monta todo el sistema de archivos como solo
  lectura para el proceso, excepto las rutas de **`ReadWritePaths`**: los
  repositorios de los proyectos, que el gateway escribe al guardar, y `/tmp`.
- **`/tmp` se comparte deliberadamente** (no se usa `PrivateTmp`): Django deja
  alli el estado anterior de una restauracion y la copia de una exportacion, y
  le pasa la ruta al gateway. Con un `/tmp` privado el gateway no encontraria
  esos archivos.
- **`ProtectHome`** oculta `/home` y `/root`, donde residen las claves SSH. La
  cuenta de servicio tiene su directorio en `/opt/ontoitera`, que no se ve
  afectado.
- **`NoNewPrivileges`** impide que el proceso adquiera privilegios, por ejemplo
  ejecutando un binario con setuid.
- **`PrivateDevices`** restringe los dispositivos visibles a los basicos.
- **`IPAddressDeny`** bloquea la salida hacia las redes privadas, hacia la red
  de metadatos de la nube (`169.254.0.0/16`) y hacia las redes locales de IPv6.
  Es una segunda barrera sobre lo que `SafeImportFetcher` ya rechaza, y cubre el
  caso de un nombre que, entre la comprobacion y la conexion, pase a resolver a
  una direccion interna. El loopback queda permitido porque Django se comunica
  con el gateway por `127.0.0.1:25333`.

`IPAddressDeny` tambien afectaria a la resolucion de nombres si el servidor DNS
configurado estuviera en una red privada. En Ubuntu 24.04 la consulta pasa por
`systemd-resolved`, que escucha en loopback y es otro proceso, por lo que no se
ve afectado:

```bash
# Debe mostrar nameserver 127.0.0.53.
grep nameserver /etc/resolv.conf

# Puntaje de exposicion de la unidad: cuanto mas bajo, mas aislada.
sudo systemd-analyze security ontoitera-gateway
```

El gateway conserva permiso de escritura sobre los repositorios de los
proyectos, de modo que el respaldo constituye la ultima barrera. Por eso, segun
el paso 17, **los respaldos deben transferirse fuera del servidor**: un respaldo
almacenado en la misma maquina se pierde junto con ella.

Los topes del gateway tienen valores por defecto adecuados y pueden ajustarse
agregando propiedades `-D` en `gateway-start.sh`:

| Propiedad | Por defecto | Efecto |
|---|---|---|
| `ontoitera.reasoner.timeoutMillis` | 120000 | Tiempo maximo de una ejecucion del razonador. |
| `ontoitera.reasoner.explanationMillis` | 300000 | Tiempo maximo de la busqueda de la explicacion de una inconsistencia. |
| `ontoitera.imports.maxDocumentMb` | 256 | Tamano maximo de un import descargado. |
| `ontoitera.imports.maxTotalMb` | 512 | Tamano maximo del conjunto de imports de una carga. |
| `ontoitera.imports.maxDocuments` | 64 | Cantidad maxima de imports descargados en una carga. |
| `ontoitera.imports.connectSeconds` | 5 | Espera maxima para conectar con el servidor de un import. |
| `ontoitera.imports.totalSeconds` | 120 | Tiempo maximo de descarga de los imports de una carga. |


## 9. Servidor de aplicaciones

Django implementa la interfaz WSGI, una especificacion que define como un
servidor web entrega peticiones a una aplicacion Python. `gunicorn` es la
implementacion de servidor WSGI que se utiliza: administra un conjunto de
procesos de trabajo y les distribuye las peticiones.

El servidor incorporado en `manage.py runserver` no se emplea en este entorno:
esta pensado para desarrollo, atiende de a una peticion por vez y no esta
preparado para exposicion publica.

```bash
sudo tee /etc/systemd/system/ontoitera-web.service > /dev/null <<'EOF'
[Unit]
Description=OntoItera - backend Django
After=network.target postgresql.service ontoitera-gateway.service
Wants=postgresql.service

[Service]
Type=notify
User=ontoitera
Group=ontoitera
WorkingDirectory=/opt/ontoitera/app/django-app
Environment=LANG=C.UTF-8
Environment=LC_ALL=C.UTF-8
ExecStart=/opt/ontoitera/venv/bin/gunicorn \
	--workers 8 \
	--timeout 600 \
	--graceful-timeout 60 \
	--bind 127.0.0.1:8000 \
	--access-logfile - \
	--error-logfile - \
	ontoitera.wsgi:application
Restart=on-failure
RestartSec=5

[Install]
WantedBy=multi-user.target
EOF

sudo systemctl daemon-reload
sudo systemctl enable --now ontoitera-web
```

**`--workers 8`**, uno por nucleo disponible, en lugar de los diecisiete que
resultarian de la formula habitual `2n+1`. Esa formula supone que el recurso
limitante es el procesador. En esta aplicacion los procesos de Django realizan
poco calculo: permanecen bloqueados esperando al gateway o a la base de datos.
Ocho procesos aportan concurrencia suficiente para que dos operaciones
prolongadas no bloqueen al resto de los usuarios, ocupan algo mas de 1 GB en
conjunto y no compiten por procesador con la JVM, que si lo requiere.

**`--timeout 600`.** El valor por defecto es de 30 segundos, transcurridos los
cuales gunicorn **termina** el proceso de trabajo. La serializacion de una
ontologia de gran tamano supera ese plazo, de modo que con el valor de fabrica
toda importacion voluminosa concluiria con un proceso interrumpido y un error
cuya causa no resulta evidente.

**`--bind 127.0.0.1:8000`** en lugar de un socket de dominio Unix. El socket
seria marginalmente mas eficiente, pero requiere que nginx —que se ejecuta como
`www-data`— disponga de permiso de escritura sobre el archivo del socket, cuya
combinacion de propietario, grupo y modo depende de la mascara de creacion de
gunicorn. Un error en esa configuracion produce respuestas 502 cuya causa queda
registrada de forma poco visible. Un puerto de loopback no presenta esa
dificultad, resulta igualmente inalcanzable desde la red y **permite comprobar
Django directamente con `curl`**, sin nginx como intermediario.

**`Type=notify`** hace que gunicorn informe a systemd cuando sus procesos de
trabajo estan aceptando conexiones, de modo que `systemctl start` no retorne
antes de que el servicio este disponible.

**Los procesos de trabajo no son del todo sin estado.** El enriquecimiento corre
lo que tarda minutos —convertir y subir la ontologia, bajar y convertir el
resultado, cargarlo en el editor— en un hilo dentro del proceso que recibio el
pedido, y no dentro del pedido, que el `--timeout` cortaria. Reiniciar el
servicio corta esos hilos. Cada uno late cada 15 segundos en la base, y la
proxima consulta de la pantalla nota el corte: un envio a medio preparar se da
por fallido, un resultado a medio bajar se retoma solo, y una carga en el editor
se avisa como interrumpida, sin haber reemplazado nada. Lo que hace la API no se
ve afectado. Por lo mismo conviene no agregar `--max-requests`: reciclar
procesos cada tantas peticiones cortaria esos hilos sin que nadie lo pida.

```bash
# Comprobacion de la cadena completa sin nginx: gunicorn inicio Django, Django
# leyo el .env, acepto el encabezado Host y consulto PostgreSQL.
curl -sS -H "Host: ontoitera.duckdns.org" http://127.0.0.1:8000/api/auth/csrf/
```

La respuesta es un objeto JSON con un `csrfToken`.

## 10. Compilacion del frontend

El frontend es una aplicacion React escrita en TypeScript. El navegador no
interpreta TypeScript ni JSX, de modo que ambos se traducen a JavaScript en una
etapa previa de compilacion. Vite realiza esa traduccion y produce un conjunto
reducido de archivos estaticos en `frontend/dist/`.

En el entorno de desarrollo, Vite ejecuta ademas un servidor que realiza esa
traduccion por modulo y bajo demanda. En el servidor ese componente no existe:
solo se ejecuta la compilacion, y los archivos resultantes los entrega nginx.

```bash
# npm ci instala exactamente las versiones declaradas en package-lock.json, sin
# resolver rangos de version. A diferencia de npm install, el resultado es
# reproducible.
sudo -u ontoitera -H sh -c 'cd /opt/ontoitera/app/frontend && npm ci'

sudo -u ontoitera -H sh -c 'cd /opt/ontoitera/app/frontend && npm run build'
```

No se define `VITE_API_URL`: nginx entrega el frontend y la API bajo el mismo
dominio, de modo que el codigo del cliente invoca rutas relativas `/api/...` y
no interviene el mecanismo de intercambio de recursos entre origenes (CORS).

```bash
# nginx se ejecuta como www-data y el directorio del servicio es 0750. Se
# incorpora esa cuenta al grupo del servicio, lo que otorga lectura unicamente a
# nginx y no a cualquier cuenta del sistema. El archivo .env permanece protegido
# por su modo 0600.
sudo usermod -aG ontoitera www-data
```

Los grupos suplementarios de los procesos de trabajo de nginx se establecen al
iniciarse, de modo que este cambio requiere `restart` y no `reload`.

## 11. Servidor web y proxy inverso

nginx cumple dos funciones simultaneas. Como **servidor de archivos estaticos**
entrega el frontend compilado y los estaticos del panel de administracion. Como
**proxy inverso** recibe las peticiones dirigidas a la API y las reenvia a
gunicorn, devolviendo la respuesta al cliente.

```bash
sudo tee /etc/nginx/sites-available/ontoitera > /dev/null <<'EOF'
# Bloque predeterminado. Toda peticion cuyo encabezado Host no corresponda al
# dominio propio se descarta sin respuesta. Sin este bloque, nginx trataria al
# unico servidor definido como predeterminado y responderia a cualquier nombre,
# incluida la direccion IP. El codigo 444 es propio de nginx: cierra la conexion
# sin emitir respuesta alguna.
server {
	listen 80 default_server;
	listen [::]:80 default_server;
	server_name _;
	return 444;
}

# Limite de intentos de inicio de sesion y de registro, por direccion IP. La
# clave sale de un `map` sobre la ruta: en cualquier otra ruta queda vacia, y
# nginx no cuenta las peticiones con clave vacia. Asi el limite se declara una
# sola vez en la location de la API y solo frena a estas rutas. Los dos accesos
# comparten el contador: probar contrasenas en uno gasta los intentos del otro.
map $uri $ontoitera_login_ip {
	/api/auth/login/ $binary_remote_addr;
	/admin/login/ $binary_remote_addr;
	default "";
}
map $uri $ontoitera_register_ip {
	/api/auth/register/ $binary_remote_addr;
	default "";
}
limit_req_zone $ontoitera_login_ip zone=ontoitera_login:10m rate=10r/m;
limit_req_zone $ontoitera_register_ip zone=ontoitera_register:10m rate=3r/m;

server {
	listen 80;
	server_name ontoitera.duckdns.org;

	# Tamano maximo del cuerpo de una peticion. El valor por defecto es 1 MB, con
	# el que la importacion de una ontologia se rechazaria con un codigo 413
	# antes de que Django llegue a procesarla.
	client_max_body_size 512m;

	root /opt/ontoitera/app/frontend/dist;
	index index.html;

	# Cualquier ruta que no corresponda a un archivo existente devuelve el
	# documento principal, para que el enrutamiento lo resuelva el cliente.
	location / {
		try_files $uri $uri/ /index.html;
	}

	location /static/ {
		alias /var/lib/ontoitera/static/;
		access_log off;
		expires 30d;
	}

	# Fotos de perfil cargadas por usuarios. No forman parte del build y deben
	# conservarse entre despliegues y respaldarse junto con los datos.
	location /media/ {
		alias /var/lib/ontoitera/media/;
		access_log off;
		expires 7d;
	}

	location ~ ^/(api|admin)/ {
		# `burst` deja pasar de golpe a un grupo que entra a la vez (una clase
		# detras de la misma IP); pasado eso, una peticion cada 6 s para el
		# login y cada 20 s para el registro. El exceso recibe 429 en JSON, que
		# es lo que el frontend sabe mostrar.
		limit_req zone=ontoitera_login burst=20 nodelay;
		limit_req zone=ontoitera_register burst=10 nodelay;
		limit_req_status 429;
		error_page 429 = @demasiados_intentos;

		proxy_pass http://127.0.0.1:8000;

		# Transmite a Django el nombre solicitado por el cliente. Sin este
		# encabezado, Django recibiria 127.0.0.1 en todas las peticiones y
		# ALLOWED_HOSTS no cumpliria funcion alguna.
		proxy_set_header Host $host;

		proxy_set_header X-Real-IP $remote_addr;
		proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;

		# Informa a Django que la peticion original llego cifrada, aunque nginx
		# se comunique con gunicorn por HTTP sobre loopback. Se corresponde con
		# SECURE_PROXY_SSL_HEADER en settings.py. Sin este encabezado, Django
		# considera insegura la conexion y produce una redireccion ciclica.
		proxy_set_header X-Forwarded-Proto $scheme;

		# Del mismo orden que el limite de gunicorn, por el mismo motivo.
		proxy_read_timeout 600s;
		proxy_send_timeout 600s;

		# Django ya comprime mediante GZipMiddleware.
		gzip off;
	}

	# Respuesta del limite de intentos. Sin ella nginx devuelve una pagina HTML,
	# y el frontend, que espera JSON con `error`, mostraria un mensaje generico.
	location @demasiados_intentos {
		default_type application/json;
		return 429 '{"error": "Demasiados intentos seguidos. Espera un minuto y volve a probar."}';
	}
}
EOF

# Activacion del sitio y eliminacion del predeterminado de la distribucion.
sudo ln -sf /etc/nginx/sites-available/ontoitera /etc/nginx/sites-enabled/
sudo rm -f /etc/nginx/sites-enabled/default

# Validacion de sintaxis antes de aplicar.
sudo nginx -t
sudo systemctl restart nginx
```

El bloque predeterminado constituye la contraparte en nginx de `ALLOWED_HOSTS`:
ambos mitigan el mismo riesgo —la manipulacion del encabezado `Host`— en capas
distintas, y reducen ademas el volumen de registro generado por exploraciones
automatizadas dirigidas a direcciones IP.

### Limite de intentos

Sin un limite, cualquiera puede probar contrasenas contra una cuenta sin fin, o
crear cuentas en masa. El limite se aplica en nginx y no en Django: no agrega
dependencias, y nginx lleva una sola cuenta por IP aunque gunicorn reparta las
peticiones entre varios procesos.

Los valores buscan frenar a un programa sin molestar a una persona:

| Ruta | Sostenido | Rafaga | Que frena |
|---|---|---|---|
| `/api/auth/login/` y `/admin/login/` | 10 por minuto, entre las dos | 20 | Probar contrasenas: de miles por minuto a 10 |
| `/api/auth/register/` | 3 por minuto | 10 | Crear cuentas en masa: a lo sumo 180 por hora |

El panel entra en el limite porque es por donde acceden los superusuarios, las
cuentas con mas permisos del sistema. Ahi cuentan tanto abrir el formulario como
enviarlo, y al superar el limite el navegador muestra el mensaje en JSON como
texto, sin la pantalla del panel.

La rafaga cubre el caso de varias personas que entran a la vez desde la misma
IP, como un aula detras de un mismo router. Quien supera el limite recibe un 429
con un mensaje en JSON y puede volver a intentar al minuto; nadie queda
bloqueado de forma permanente.

En un servidor ya desplegado se agregan los dos `map`, los dos `limit_req_zone`,
las cuatro lineas `limit_req`/`error_page` y la `location @demasiados_intentos`
al archivo `/etc/nginx/sites-available/ontoitera`, y se aplica con:

```bash
sudo nginx -t
sudo systemctl reload nginx
```

Para verificarlo, desde otra maquina, 25 intentos seguidos:

```bash
for i in $(seq 1 25); do
	curl -s -o /dev/null -w "%{http_code}\n" -X POST \
		-H "Content-Type: application/json" -d '{"username":"x","password":"x"}' \
		https://ontoitera.duckdns.org/api/auth/login/
done
```

Los primeros 20 responden 403 (falta el token CSRF) o 401, y los siguientes 429.

Para el panel alcanza con abrir el formulario, que cuenta igual. Hay que esperar
un par de minutos desde la prueba anterior, porque el contador es el mismo:

```bash
for i in $(seq 1 25); do
	curl -s -o /dev/null -w "%{http_code}\n" https://ontoitera.duckdns.org/admin/login/
done
```

Los primeros 20 responden 200, y los siguientes 429.

```bash
# Habilitacion de los puertos 80 y 443. Hasta este punto el sitio no era
# alcanzable desde Internet, lo que era el comportamiento buscado.
sudo ufw allow 'Nginx Full'
```

## 12. Cifrado del transporte

HTTPS resuelve dos problemas: la **confidencialidad** del trafico y la
**identidad** del servidor. El segundo es el que requiere un certificado: cifrar
sin verificar con quien se esta hablando permitiria que un intermediario se
interponga y cifre la comunicacion consigo mismo.

Un certificado asocia una clave publica a un nombre de dominio, y esa asociacion
esta firmada por una autoridad certificadora en la que los navegadores confian de
antemano. Let's Encrypt es una de esas autoridades y emite certificados sin
costo mediante el protocolo ACME, que automatiza la validacion.

Certbot es una herramienta gratuita de código abierto desarrollada por la Electronic 
Frontier Foundation que automatiza la obtención e instalación de certificados SSL/TLS 
de Let's Encrypt en servidores web.

```bash
sudo apt install -y certbot python3-certbot-nginx

# Solicita el certificado y modifica la configuracion de nginx: agrega el bloque
# con listen 443 ssl, las rutas de los archivos del certificado y la redireccion
# desde el puerto 80.
sudo certbot --nginx -d ontoitera.duckdns.org
```

El procedimiento de validacion, denominado HTTP-01, consiste en que certbot
genere un par de claves, solicite el certificado y reciba un valor que debe
publicar en `http://<dominio>/.well-known/acme-challenge/`. La autoridad recupera
ese recurso **desde Internet**, resolviendo el nombre por DNS. De ahi que el
registro DNS deba estar propagado y el puerto 80 abierto antes de este paso: la
validacion se realiza sobre HTTP sin cifrar, dado que aun no existe certificado.

La clave privada se genera en el servidor y no se transmite en ningun momento.

```bash
# Ensayo completo de renovacion, sin emitir un certificado.
sudo certbot renew --dry-run

# El temporizador que ejecuta la renovacion automatica.
sudo systemctl list-timers 'certbot*' --no-pager
```

Los certificados tienen una validez de 90 dias y el temporizador los renueva
cuando restan menos de 30, lo que obliga a que el mecanismo este automatizado y
limita el impacto de una clave comprometida.

### HSTS

*HTTP Strict Transport Security* es un encabezado mediante el cual el servidor
instruye al navegador a no volver a comunicarse con ese dominio sobre HTTP
durante un plazo determinado. Su funcion es proteger la **primera peticion**, que
de otro modo viajaria sin cifrar hasta que la redireccion la eleve a HTTPS.

Se configura en nginx y no en Django. Django solo puede incorporar el encabezado
a las respuestas que genera —las rutas `/api/` y `/admin/`—, mientras que el
documento inicial del frontend lo entrega nginx directamente, y es precisamente
esa la peticion que interesa proteger.

En el bloque `server` que certbot dejo con `listen 443 ssl`, bajo `server_name`:

```nginx
	# `always` es necesario: sin ese modificador, add_header omite el encabezado
	# en buena parte de los codigos de respuesta.
	add_header Strict-Transport-Security "max-age=300" always;
```

Se mantiene `SECURE_HSTS_SECONDS=0` en el `.env` para no emitir el encabezado
por duplicado, dejando un unico punto de configuracion.

El valor se incrementa por etapas, dado que la instruccion es irrevocable
durante el plazo declarado: ante un fallo del certificado, los clientes que ya
visitaron el sitio no pueden acceder ni siquiera para diagnosticarlo, y el
navegador no ofrece la posibilidad de continuar.

| Etapa | `max-age` |
| --- | --- |
| Activacion de prueba | `300` (5 minutos) |
| Configuracion consolidada | `31536000` (1 anio) |


```bash
# El encabezado debe estar presente en ambas rutas y una sola vez en cada una.
curl -sI https://ontoitera.duckdns.org/ | grep -i strict
curl -sI https://ontoitera.duckdns.org/api/auth/csrf/ | grep -i strict
```

### Politica de seguridad de contenido (CSP)

*Content-Security-Policy* es un encabezado que le indica al navegador que puede
hacer la pagina: desde donde cargar scripts, estilos e imagenes, si otro sitio
puede mostrarla dentro de un iframe, a donde pueden enviarse los formularios.
Es una segunda linea de defensa: si algun dia se colara codigo en la pagina, el
navegador se negaria a ejecutar lo que la politica no permite.

Una politica demasiado estricta rompe la aplicacion, por lo que se aplica en
dos partes. La primera se **aplica** y solo contiene directivas que no tocan
scripts, estilos ni imagenes, por lo que no puede romper nada: impide que otro
sitio muestre la aplicacion en un iframe para enganiar al usuario
(*clickjacking*), que se cambie la base de los enlaces, que los formularios se
envien a otro servidor y que se carguen plugins. La segunda es la politica
completa en modo **solo reportar**: no bloquea nada, y el navegador anota en la
consola cada cosa que bloquearia. Cuando la consola quede limpia recorriendo
todas las pantallas, puede pasarse a aplicada.

Django agrega la primera en `/api/` y `/admin/` (`SECURE_CSP` en settings.py);
la pagina de React la entrega nginx, por eso va tambien aca. En el mismo bloque
`server` con `listen 443 ssl`, debajo de HSTS:

```nginx
	add_header Content-Security-Policy "frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'" always;
	add_header Content-Security-Policy-Report-Only "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'" always;
```

```bash
sudo nginx -t
sudo systemctl reload nginx

# La pagina trae las dos.
curl -sI https://ontoitera.duckdns.org/ | grep -i content-security
```

Despues, con la aplicacion abierta, la consola del navegador (F12) muestra un
aviso `[Report Only]` por cada recurso que la politica completa bloquearia.

```bash
# Estado de los cuatro servicios.
systemctl status ontoitera-gateway ontoitera-web nginx postgresql --no-pager

# Topologia de puertos. Se compara con el relevamiento del paso 0: solo nginx
# debe figurar en una interfaz publica; el gateway, gunicorn y PostgreSQL en
# loopback.
sudo ss -ltnp

curl -sI https://ontoitera.duckdns.org/
```

La verificacion funcional recorre las cuatro piezas del sistema:

1. Registrar un usuario e iniciar sesion. Ejercita Django, PostgreSQL y las
   cookies marcadas `Secure`.
2. Crear un proyecto. Requiere el catalogo de roles sembrado por `post_migrate`.
3. Importar un archivo `.owl` de tamano reducido. Involucra simultaneamente al
   gateway Java, al repositorio git en `/var/lib` y a la base de datos.
4. Abrir la vista de grafo. Ejercita el intercambio de estructuras de datos
   voluminosas entre el gateway y el navegador.
5. Acceder a `/admin/` y comprobar que presenta hojas de estilo. Su ausencia
   indicaria un error en la directiva `alias` de `/static/`.

```bash
# Registros de cada componente, para diagnostico.
sudo journalctl -u ontoitera-web -f
sudo journalctl -u ontoitera-gateway -f
sudo tail -f /var/log/nginx/error.log
```

## 14. Desinstalacion de Apache

Verificado el reemplazo, se elimina el servidor web preinstalado.

```bash
sudo apt purge -y apache2 apache2-utils apache2-bin apache2-data
sudo apt autoremove --purge -y

# `autoremove` puede eliminar dependencias no previstas; la validacion previa
# permite detectarlo antes de reiniciar el servicio.
sudo nginx -t && sudo systemctl restart nginx

# Solo nginx debe figurar en los puertos 80 y 443.
sudo ss -ltnp | grep -E ':80|:443'
```

## 15. Procedimiento de actualizacion

El script reside en `/opt/ontoitera/deploy.sh`.

```bash
sudo tee /opt/ontoitera/deploy.sh > /dev/null <<'EOF'
#!/bin/bash
# Actualiza el despliegue desde master.
#
# Solo se rehace aquello cuyo origen cambio: la compilacion del frontend insume
# varios minutos y el reinicio del gateway descarta el trabajo no guardado.
#
# Uso:  deploy.sh            actualiza
#       deploy.sh --force    reinicia el gateway aunque haya sesiones de edicion
set -euo pipefail

# Constantes
APP=/opt/ontoitera/app
VENV=/opt/ontoitera/venv
AS="sudo -u ontoitera -H"
FORCE=${1:-}

# git rev-parse HEAD imprime el identificador completo del commit actual
BEFORE=$($AS git -C "$APP" rev-parse HEAD)

# --ff-only: si el arbol del servidor divergio del remoto, la operacion falla en
# lugar de generar una fusion no solicitada.
$AS git -C "$APP" pull --ff-only
AFTER=$($AS git -C "$APP" rev-parse HEAD)

if [ "$BEFORE" = "$AFTER" ]; then
	echo "Sin cambios nuevos. Nada que hacer."
	exit 0
fi

# git diff --name-only entre dos commits lista únicamente las rutas de los archivos que difieren
CHANGED=$($AS git -C "$APP" diff --name-only "$BEFORE" "$AFTER")
echo "$CHANGED" | sed 's/^/  /'

changed_in() { echo "$CHANGED" | grep -q "^$1"; }

if changed_in "django-app/requirements.txt"; then
	echo "==> dependencias de Python"
	$AS "$VENV/bin/pip" install -r "$APP/django-app/requirements.txt"
fi

echo "==> migraciones y estaticos"
$AS "$VENV/bin/python" "$APP/django-app/manage.py" migrate
$AS "$VENV/bin/python" "$APP/django-app/manage.py" collectstatic --noinput

if changed_in "frontend/"; then
	echo "==> frontend"
	$AS sh -c "cd $APP/frontend && npm ci && npm run build"
fi

echo "==> reiniciando Django"
systemctl restart ontoitera-web

if changed_in "java-gateway/"; then
	# Se consulta la tabla de bloqueos de edicion antes de reiniciar el gateway.
	LOCKS=$(sudo -u postgres psql -tAd ontoitera -c "select count(*) from project_editing_locks;")
	if [ "$LOCKS" != "0" ] && [ "$FORCE" != "--force" ]; then
		echo
		echo "ATENCION: hay $LOCKS proyecto(s) en modo edicion."
		echo "Reiniciar el gateway descarta lo que tengan sin guardar."
		echo "El gateway NO se reinicio: el codigo Java anterior sigue en ejecucion."
		echo "Cuando no haya sesiones de edicion:  deploy.sh --force"
		exit 0
	fi
	echo "==> recompilando gateway Java"
	$AS sh -c "cd $APP/java-gateway && mvn -q clean compile && mvn -q dependency:build-classpath -Dmdep.outputFile=classpath.txt"
	systemctl restart ontoitera-gateway
fi

systemctl reload nginx
echo
echo "Listo: $BEFORE -> $AFTER"
EOF

sudo chmod 700 /opt/ontoitera/deploy.sh
sudo /opt/ontoitera/deploy.sh
```

**Recompilar el frontend unicamente si cambio.** La operacion insume varios
minutos y no aporta nada si la modificacion afecto solo al backend.

**Reiniciar el gateway unicamente si cambio el codigo Java, y previa
comprobacion.** Su reinicio descarta el trabajo no guardado de quien este
editando, dado que reside en memoria de la JVM. El script consulta la tabla
`project_editing_locks` y, ante la existencia de sesiones de edicion activas,
omite el reinicio e informa la situacion: Django queda actualizado y el gateway
continua ejecutando la version anterior hasta que se invoque con `--force`.

Lo que evita el error `dubious ownership` es ejecutar las ordenes de git como la
cuenta propietaria del repositorio, mediante `sudo -u ontoitera`. La opcion
`git -C <ruta>` cumple una funcion distinta: indica sobre que repositorio operar
sin necesidad de cambiar de directorio.

El script **no realiza un respaldo previo**. Ante una actualizacion que incluya
migraciones de esquema con perdida potencial, corresponde ejecutar el respaldo
del paso 17 de forma manual.

**La migracion `accounts.0011` exige que no haya emails repetidos.** Antes de la
actualizacion que la incluye se consulta si los hay, sin distinguir mayusculas:

```bash
sudo -u postgres psql -d ontoitera -c "select lower(email), string_agg(username, ', ') from auth_user where email <> '' group by 1 having count(*) > 1;"
```

Si la consulta devuelve filas, se cambia o se vacia desde `/admin/` el email de
las cuentas que sobren. De lo contrario la migracion se detiene y los lista, con
el codigo nuevo ya descargado: una segunda ejecucion del script informa que no
hay cambios, y los pasos restantes se ejecutan a mano.

**El reinicio de Django corta el trabajo local del enriquecimiento** (ver el
paso 9). No se pierde nada que no se pueda rehacer, pero quien estaba cargando
un resultado en el editor tendra que volver a cargarlo. Para ver si hay algo en
curso antes de actualizar (una tabla vacia significa que no hay nada):

```bash
sudo -u postgres psql -d ontoitera -c "select r.id, p.name, r.phase, r.phase_since from enrichment_enrichmentrun r join projects p on p.id = r.project_id where r.phase <> '';"
```

## 16. Reinicializacion de proyectos

Durante el desarrollo resulta necesario descartar la totalidad de los proyectos
sin obligar a los usuarios a registrarse nuevamente. Para eso se dispone del
comando de gestion `clear_projects`.

```bash
sudo -u ontoitera -H /opt/ontoitera/venv/bin/python \
	/opt/ontoitera/app/django-app/manage.py clear_projects
```

Solicita confirmacion escrita, informando previamente sobre que base de datos
operara y que proyectos se eliminaran. La opcion `--yes` la omite.

Elimina los proyectos y, por propagacion de las restricciones de clave foranea,
sus miembros, el bloqueo de edicion, las versiones, los commits, las evaluaciones
de calidad y el historial de auditoria. Elimina ademas las notificaciones y el
registro `audit_log`, que no mantienen clave foranea hacia proyecto —la
notificacion referencia entidades mediante los campos `entity_type` e
`entity_id`— y por lo tanto no son alcanzados por la propagacion. Finalmente
elimina el arbol de repositorios git indicado por `ONTOLOGY_REPOS_ROOT` y la
carpeta del enriquecimiento, con los documentos y resultados de cada proyecto.

**Conserva** las cuentas de usuario, sus contrasenas, las sesiones activas y el
catalogo de roles y permisos.

El comando contempla ademas dos aspectos en su implementacion.

- **Notifica al gateway antes de eliminar**, invocando `forget_project` para cada
  proyecto. El trabajo no guardado reside en la JVM, y el gateway determina que
  tiene cargado comparando rutas; sin esa notificacion continuaria sirviendo la
  ontologia de un proyecto cuyo repositorio ya no existe.
- **No reinicia las secuencias de identificadores.** Que continuen creciendo evita
  el riesgo que documenta `settings.py`: si reiniciaran en 1, un proyecto nuevo
  podria adoptar el repositorio o la ontologia en memoria de uno anterior.

Se diferencia de `reset_db` en que **no recrea la base de datos**, y por eso
tampoco exige `DEBUG=True`: esta previsto para el entorno desplegado, donde la
proteccion es la confirmacion escrita.

En Windows, `clear-projects.bat` invoca el mismo comando.

## 17. Respaldos

El estado del sistema reside en la base de datos, los repositorios git con las
ontologias y los medios cargados por usuarios; se deben respaldar las tres partes:

- **PostgreSQL**: usuarios, proyectos, miembros y roles, historial de auditoria,
  metricas y los metadatos de cada guardado, **incluido el identificador del
  commit correspondiente**.
- **`/var/lib/ontoitera/owl_files/projects/`**: un repositorio git por proyecto,
  con el archivo `.owl` y la totalidad de sus versiones.
- **`/var/lib/ontoitera/owl_files/enrichment/`**: los documentos que cada
  proyecto subio para enriquecer, y los resultados de la API que todavia se
  pueden cargar. Queda dentro de `owl_files` y el script lo incluye sin cambios;
  si se lo movio con `ENRICHMENT_STORAGE_ROOT`, hay que sumarlo al `tar`.
- **`/var/lib/ontoitera/media/`**: fotos de perfil y otros medios cargados.

Restaurar una sola de las dos mitades produce un estado inconsistente: con la
base de datos unicamente quedan registros que referencian commits inexistentes;
con los repositorios unicamente quedan ontologias sin proyectos, sin usuarios y
sin trazabilidad.

El codigo no se respalda: se obtiene del repositorio remoto.

```bash
sudo tee /opt/ontoitera/backup.sh > /dev/null <<'EOF'
#!/bin/sh
set -e

DEST=/var/backups/ontoitera
STAMP=$(date +%F-%H%M)
KEEP_DAYS=14

mkdir -p "$DEST"
# El volcado contiene los hashes de las contrasenas, por lo que no puede quedar
# legible para cualquier cuenta del sistema.
chown root:rodrigo "$DEST"
chmod 750 "$DEST"

# --clean --if-exists hace que el volcado comience eliminando los objetos
# existentes, de modo que la restauracion sobre una base poblada no produzca
# errores de duplicacion.
sudo -u postgres pg_dump --clean --if-exists ontoitera | gzip > "$DEST/base-$STAMP.sql.gz"
tar czf "$DEST/files-$STAMP.tar.gz" -C /var/lib/ontoitera owl_files media

find "$DEST" -type f -name '*.gz' -mtime +$KEEP_DAYS -delete
EOF
sudo chmod 700 /opt/ontoitera/backup.sh
```

```bash
sudo tee /etc/systemd/system/ontoitera-backup.service > /dev/null <<'EOF'
[Unit]
Description=Respaldo de OntoItera (base + ontologias + medios)

[Service]
Type=oneshot
ExecStart=/opt/ontoitera/backup.sh
EOF

sudo tee /etc/systemd/system/ontoitera-backup.timer > /dev/null <<'EOF'
[Unit]
Description=Respaldo diario de OntoItera

[Timer]
OnCalendar=*-*-* 03:30:00
Persistent=true

[Install]
WantedBy=timers.target
EOF

sudo systemctl daemon-reload
sudo systemctl enable --now ontoitera-backup.timer
```

El horario elegido corresponde a un periodo sin actividad, de modo que ambas
mitades esten en reposo: un guardado en curso durante el respaldo dejaria la base
de datos y el repositorio en estados que no se corresponden.

**El respaldo debe transferirse fuera del servidor.** Un archivo en
`/var/backups` del propio VPS no protege frente a la perdida del VPS.

```powershell
scp vps:/var/backups/ontoitera/*.gz C:\Users\Usuario\respaldos-ontoitera\
```

Procedimiento de restauracion, con los servicios detenidos para evitar
escrituras concurrentes:

```bash
sudo systemctl stop ontoitera-web ontoitera-gateway
gunzip -c base-AAAA-MM-DD-HHMM.sql.gz | sudo -u postgres psql -d ontoitera
sudo rm -rf /var/lib/ontoitera/owl_files /var/lib/ontoitera/media
sudo tar xzf files-AAAA-MM-DD-HHMM.tar.gz -C /var/lib/ontoitera
sudo chown -R ontoitera:ontoitera /var/lib/ontoitera/owl_files /var/lib/ontoitera/media
sudo systemctl start ontoitera-gateway ontoitera-web
```

El gateway se incluye en la detencion porque mantiene en memoria ontologias
correspondientes al estado anterior a la restauracion.
