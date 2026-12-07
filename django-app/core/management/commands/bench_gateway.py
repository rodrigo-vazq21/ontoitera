"""
Cronometra las operaciones del gateway sobre una ontología real.

Existe porque las decisiones de rendimiento del editor y de la vista de grafo se
tomaron midiendo y no estimando, y conviene poder repetir los números cuando
alguien dude de si un cambio mejoró o empeoró algo.

No toca la base ni los repositorios de los proyectos: carga el archivo en un id
de proyecto propio dentro del gateway, escribe el volcado a un temporal y libera
la ontología al terminar.
"""
import json
import os
import tempfile
import time

from django.core.management.base import BaseCommand, CommandError

from ontoitera.owl_gateway import get_gateway, get_owl, get_registry, is_gateway_running

# Id de proyecto para las mediciones. Alto a propósito: el gateway guarda una
# ontología por proyecto, y usar el id de uno real le pisaría lo que tenga
# cargado a quien esté editando.
BENCH_PROJECT_ID = 999_001

# Cómo nombrar en las mediciones: por rdfs:label en cualquier idioma. Es el caso
# caro —hay que leer las anotaciones de cada entidad—; el nombre corto sale de
# la IRI y no mide nada interesante.
BENCH_RENDERING = json.dumps({
    'mode': 'annotation',
    'annotations': [
        {'iri': 'http://www.w3.org/2000/01/rdf-schema#label', 'languages': []},
    ],
})


class Command(BaseCommand):
    """Mide cuanto tarda el gateway en cada operacion de una ontologia.

    Sirve para decidir con datos y no por intuicion: que se puede pedir en
    caliente, que conviene dejar detras de un boton, y cuanta memoria cuesta.
    Corre contra un proyecto de prueba dedicado, asi que no toca datos reales.
    """

    help = 'Mide cuánto tarda el gateway en cada operación sobre una ontología.'

    def add_arguments(self, parser):
        """Declara las opciones de linea de comandos.

        Args:
            parser: el parser que arma Django.
        """
        parser.add_argument('archivo', help='Ruta al .owl a medir.')
        parser.add_argument(
            '--repeticiones',
            type=int,
            default=3,
            help='Cuántas veces se pide el detalle de una clase (default: 3).',
        )
        parser.add_argument(
            '--sin-volcado',
            action='store_true',
            help='Saltea la medición del volcado, que es la más lenta.',
        )

    def handle(self, *args, **options):
        """Carga la ontologia del archivo dado y cronometra cada operacion.

        Suelta la ontologia al terminar, pase lo que pase: una grande son
        cientos de MB de heap que no tienen por que quedar tomados.

        Args:
            *args: sin uso.
            **options: las opciones declaradas en `add_arguments`.

        Raises:
            CommandError: si el gateway no esta levantado o no puede cargar el
                archivo.
        """
        ontology_path = os.path.abspath(options['archivo'])

        if not os.path.exists(ontology_path):
            raise CommandError(f'No existe el archivo: {ontology_path}')

        if not is_gateway_running():
            raise CommandError(
                'El gateway Java no responde. Levantalo con start-all.bat.'
            )

        owl = get_owl(BENCH_PROJECT_ID)
        size_mb = os.path.getsize(ontology_path) / 1024 / 1024

        self.stdout.write(self.style.MIGRATE_HEADING(
            f'\n{os.path.basename(ontology_path)}  ({size_mb:,.1f} MB)'
        ))
        self.stdout.write(f'{"operación":<32}{"tiempo":>12}{"respuesta":>13}')
        self.stdout.write('-' * 57)

        try:
            self._measure_all(owl, ontology_path, options)
        finally:
            # Liberar siempre: una ontología grande son cientos de MB de heap
            # que no tienen por qué quedar tomados después de medir.
            get_registry().unload(BENCH_PROJECT_ID)

    # ------------------------------------------------------------------
    # Mediciones
    # ------------------------------------------------------------------

    def _measure_all(self, owl, ontology_path, options):
        """Corre todas las mediciones en el orden en que las vive el usuario.

        Args:
            owl: la ontologia del proyecto de prueba dentro del gateway.
            ontology_path: ruta del .owl a medir.
            options: las opciones del comando.

        Raises:
            CommandError: si la carga falla.
        """
        # Con su carpeta como la del proyecto, que es como carga un proyecto
        # real: sin ella no se resuelve ningún import del disco y se mediría
        # menos de lo que hay.
        result, _ = self._timed(
            'cargar (parseo)',
            lambda: owl.loadOntology(ontology_path, os.path.dirname(ontology_path)))
        if str(result).startswith('ERROR:'):
            raise CommandError(f'El gateway no pudo cargarla: {result}')

        # Las tres nombran entidades, y resolver el nombre es parte de lo que
        # cuesta armarlas: se miden por etiqueta (ver `BENCH_RENDERING`).
        core, _ = self._timed('sección núcleo', lambda: owl.getCoreJson(BENCH_RENDERING))
        self._timed('sección individuos', lambda: owl.getIndividualsJson(BENCH_RENDERING))
        self._timed('sección propiedades', lambda: owl.getPropertiesJson(BENCH_RENDERING))
        self._timed(
            'sección anotaciones (1 pág.)', lambda: owl.getAnnotationsJson('', 200, 0)
        )

        data = json.loads(core)
        self._tree_summary(data)
        self._class_detail(owl, data, options['repeticiones'])
        self._graph(owl)

        if not options['sin_volcado']:
            self._flush(owl)

        self._timed('métricas de calidad', lambda: str(owl.getQualityBaseMetrics()))
        self._memory()

    def _class_detail(self, owl, data, repetitions):
        """El panel de la derecha: lo que cuesta cada clic sobre una clase.

        Args:
            owl: la ontologia cargada.
            data: la seccion nucleo ya parseada, de donde salen las clases.
            repetitions: cuantas veces medir, para ver si hay cache de por
                medio.
        """
        classes = data.get('classes') or []
        if not classes:
            return

        # La primera raíz, que es la que suele tener más subclases, y por eso el
        # peor caso razonable de un clic.
        roots = self._roots(data)
        target = roots[0] if roots else classes[0]
        name = (data.get('class_labels') or {}).get(target, target)

        self.stdout.write(f'\n  detalle de "{name}", {repetitions} veces:')
        for attempt in range(repetitions):
            self._timed(
                f'    intento {attempt + 1}', lambda: owl.getClassDetailsJson(target)
            )

    def _graph(self, owl):
        """La pantalla de grafo: abrir, expandir, buscar y bajar por el árbol.

        Las tres primeras operaciones se miden dos veces a propósito. El gateway
        arma índices por revisión —entidades, clases raíz, restricciones—, así
        que el primer pedido paga el armado y los siguientes lo reusan. La
        diferencia entre esos dos números es la que decide si la pantalla es
        usable, porque el usuario paga el segundo en cada clic y cada tecleo.
        
    Args:
        owl: la ontologia cargada en el gateway.
    """
        self.stdout.write('\n  vista de grafo:')

        graph, _ = self._timed(
            '    abrir (1ª vez)', lambda: owl.getGraphJson('', 150, BENCH_RENDERING)
        )
        self._timed(
            '    abrir (índices ya armados)', lambda: owl.getGraphJson('', 150, BENCH_RENDERING)
        )

        nodes = (json.loads(graph) or {}).get('nodes') or []
        if not nodes:
            return

        # El nodo más conectado del vecindario inicial: es el peor caso de cada
        # expansión, y el que hace caro contar vecinos.
        target = max(nodes, key=lambda node: node.get('neighbor_count', 0))
        iri = target['id']
        neighbors = target.get('neighbor_count', 0)
        self.stdout.write(f'    sobre "{target.get("label", iri)}" ({neighbors:,} vecinos):')

        self._timed(
            '      expandir', lambda: owl.getGraphNeighborsJson(iri, 60, 0, BENCH_RENDERING)
        )
        self._timed(
            '      menú de vecinos',
            lambda: owl.getGraphNeighborListJson(iri, 40, 0, BENCH_RENDERING),
        )
        self._timed(
            '      un nivel del árbol', lambda: owl.getClassTreeJson(iri, BENCH_RENDERING)
        )

        # El buscador corre en cada tecleo, así que lo que importa es el segundo
        # número. Se busca por una letra suelta para forzar el peor caso: mucha
        # coincidencia por contenido y ninguna por prefijo.
        self._timed(
            '    buscar (1ª vez)', lambda: owl.searchEntitiesJson('ti', 20, BENCH_RENDERING)
        )
        self._timed(
            '    buscar (índice ya armado)',
            lambda: owl.searchEntitiesJson('ci', 20, BENCH_RENDERING),
        )

        # El cierre se pide cada vez que entran nodos al lienzo, con todo lo
        # dibujado: es el pedido que más crece a medida que uno explora.
        ids = [node['id'] for node in nodes]
        self._timed(
            f'    cerrar {len(ids)} nodos', lambda: owl.getGraphClosureJson(ids, BENCH_RENDERING)
        )

    def _flush(self, owl):
        """Lo que cuesta escribir la ontología entera al disco.

        Es el número que decidió que no se vuelque en cada edición. Se escribe a
        un temporal para no tocar el archivo de origen.
        
    Args:
        owl: la ontologia cargada en el gateway.
    """
        output_path = os.path.join(tempfile.gettempdir(), 'ontoitera-bench-salida.owl')
        try:
            self._timed('volcado a disco', lambda: owl.saveOntology(output_path))
        finally:
            if os.path.exists(output_path):
                os.remove(output_path)

    def _memory(self):
        """Heap realmente retenido, que es distinto de lo que ocupa el proceso.

        Sin pedir la recolección primero, lo que se ve es basura sin recolectar:
        medido sobre go-basic, el proceso ocupaba 2,2 GB con 240 MB vivos.
        """
        jvm = get_gateway().jvm
        jvm.System.gc()
        time.sleep(2)

        runtime = jvm.java.lang.Runtime.getRuntime()
        live_mb = (runtime.totalMemory() - runtime.freeMemory()) / 1024 / 1024
        max_mb = runtime.maxMemory() / 1024 / 1024
        self.stdout.write(f'\n  heap vivo tras recolectar: {live_mb:,.0f} MB (techo {max_mb:,.0f} MB)')

    # ------------------------------------------------------------------
    # Auxiliares
    # ------------------------------------------------------------------

    def _timed(self, label, function):
        """Corre algo, informa cuanto tardo y devuelve las dos cosas.

        Args:
            label: nombre de la operacion, para la tabla.
            function: lo que se mide, sin argumentos.

        Returns:
            La tupla `(resultado, segundos)`.
        """
        start = time.perf_counter()
        result = function()
        seconds = time.perf_counter() - start

        size_mb = ''
        if isinstance(result, str) and len(result) > 1024:
            size_mb = f'{len(result) / 1024 / 1024:,.2f} MB'

        self.stdout.write(f'{label:<32}{seconds * 1000:>9,.1f} ms{size_mb:>13}')
        return result, seconds

    def _roots(self, data):
        """Las clases sin superclase, que son las raices del arbol.

        Args:
            data: la seccion nucleo ya parseada.

        Returns:
            Lista de IRIs de las clases raiz.
        """
        with_parent = {relation['sub'] for relation in data.get('subclass_relations') or []}
        return [iri for iri in (data.get('classes') or []) if iri not in with_parent]

    def _tree_summary(self, data):
        """Imprime la forma del arbol de clases, junto a las mediciones.

        Diez segundos son mucho o poco segun cuantas clases haya, asi que el
        resumen va al lado de los tiempos. Ademas es donde se ve si las clases
        obsoletas quedaron afuera del arbol.

        Args:
            data: la seccion nucleo ya parseada.
        """
        labels = data.get('class_labels') or {}
        roots = self._roots(data)

        self.stdout.write('')
        self.stdout.write(f'  clases visibles     : {len(data.get("classes") or []):,}')
        self.stdout.write(f'  obsoletas ocultas   : {data.get("deprecated_classes", 0):,}')
        self.stdout.write(f'  con etiqueta        : {len(labels):,}')
        self.stdout.write(f'  raíces bajo owl:Thing: {len(roots):,}')

        for iri in roots[:5]:
            self.stdout.write(f'      {labels.get(iri, iri)}')
        if len(roots) > 5:
            self.stdout.write(f'      … y {len(roots) - 5:,} más')
