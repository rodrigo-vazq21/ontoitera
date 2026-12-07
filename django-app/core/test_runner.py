"""
Runner de tests que aísla la suite de lo que hay montado en la máquina.

Django ya aísla la base (crea `test_<DB_NAME>` y la borra al terminar), pero el
backend tiene dos dependencias más que viven fuera de la base y que la suite
compartía con el entorno de desarrollo: el árbol de repositorios git de las
ontologías y el proceso Java del gateway. Cualquiera de las dos hacía que el
resultado dependiera del estado del disco o de si el gateway estaba levantado.
"""
import logging
import os
import shutil
import tempfile
from pathlib import Path
from unittest import mock

from django.test.runner import DiscoverRunner
from django.test.utils import override_settings
from py4j.protocol import Py4JNetworkError


# Los módulos que auditan y miden en modo "mejor esfuerzo": loguean el fallo con
# traceback y siguen. Varios tests recorren esos caminos a propósito, así que en
# la suite el traceback es ruido que tapa qué test falló de verdad. Lo mismo el
# aviso de gateway caído, que la suite provoca en todo test que no lo mockea.
BEST_EFFORT_LOGGERS = [
    'editor.views', 'versioning.utils', 'versioning.views', 'ontoitera.owl_gateway',
]


def _unavailable():
    """Lo que ve un test que llega al gateway real sin haberlo mockeado.

    Raises:
        Py4JNetworkError: siempre. `is_gateway_running` ya lo atrapa y devuelve
            False, así que el camino de "gateway caído" se prueba igual.
    """
    raise Py4JNetworkError(
        'La suite no usa el gateway Java real: mockeá get_owl o is_gateway_running.'
    )


class IsolatedTestRunner(DiscoverRunner):
    """Corre la suite contra un árbol de ontologías vacío y sin gateway."""

    def setup_test_environment(self, **kwargs):
        """Aísla el disco y el gateway antes de que corra el primer test.

        Args:
            **kwargs: lo que Django le pase al runner.
        """
        super().setup_test_environment(**kwargs)

        # La base de test reinicia los ids en 1, así que un proyecto de test
        # adoptaba el repositorio del proyecto 1 de desarrollo. El árbol va a un
        # temporal que se borra al terminar.
        self._repos_root = Path(tempfile.mkdtemp(prefix='ontoitera-suite-'))
        # Sin caché de diffs: los ids y los hashes de commit se repiten entre
        # tests, y uno vería el diff que calculó otro. El test que prueba la
        # caché le pone una propia.
        self._repos_override = override_settings(
            ONTOLOGY_REPOS_ROOT=self._repos_root,
            CACHES={
                'default': {'BACKEND': 'django.core.cache.backends.locmem.LocMemCache'},
                'diffs': {'BACKEND': 'django.core.cache.backends.dummy.DummyCache'},
            },
        )
        self._repos_override.enable()

        # Si el gateway está levantado, un test sin mockear le habla al proceso
        # real y falla según qué ontología tenga cargada. Cortarlo acá hace que
        # la suite dé lo mismo con el gateway prendido o apagado.
        self._gateway_patch = mock.patch(
            'ontoitera.owl_gateway.get_gateway', side_effect=_unavailable
        )
        self._gateway_patch.start()

        # ONTOITERA_TEST_LOGS=1 los devuelve, que es lo que se quiere cuando un
        # test falla y hace falta ver el traceback que se tragó.
        self._logger_levels = {}
        if not os.environ.get('ONTOITERA_TEST_LOGS'):
            for name in BEST_EFFORT_LOGGERS:
                logger = logging.getLogger(name)
                self._logger_levels[name] = logger.level
                logger.setLevel(logging.ERROR)

    def teardown_test_environment(self, **kwargs):
        """Deshace el aislamiento y borra el árbol temporal.

        Args:
            **kwargs: lo que Django le pase al runner.
        """
        for name, level in self._logger_levels.items():
            logging.getLogger(name).setLevel(level)
        self._gateway_patch.stop()
        self._repos_override.disable()
        shutil.rmtree(self._repos_root, ignore_errors=True)
        super().teardown_test_environment(**kwargs)
