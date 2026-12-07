"""Vocabulario OWL compartido: qué clase de artefacto es cada cosa.

Vive en `core` y no en la app que lo persiste porque describe el dominio, no
una funcionalidad: nombrar "esto es una ObjectProperty" le sirve igual a quien
audita una edición, a quien dibuja el grafo y a quien mide calidad. Tenerlo en
`audit` obligaba al editor a importar el módulo de auditoría para nombrar
axiomas, que es al revés de como se lee la dependencia.

Archivo aparte de `core.entity_types` a propósito: son dos catálogos distintos
y parecidos, y juntarlos invita a usar el equivocado. Ver la nota en la clase.
"""

from django.db import models


class OntologyEntityType(models.TextChoices):
    """Qué clase de artefacto tocó un cambio.

    Distinto de `core.entity_types.EntityType`, que es el catálogo de destinos
    navegables del frontend (proyecto, usuario). Este describe axiomas OWL.
    """

    ONTOLOGY_CLASS  = 'OntologyClass',  'Clase'
    OBJECT_PROPERTY = 'ObjectProperty', 'Propiedad de objeto'
    DATA_PROPERTY   = 'DataProperty',   'Propiedad de datos'
    ANNOTATION_PROPERTY = 'AnnotationProperty', 'Propiedad de anotación'
    DATATYPE        = 'Datatype',       'Tipo de dato'
    INDIVIDUAL      = 'Individual',     'Individuo'

    # ------------------------------------------------------------------
    # Axiomas de clases
    # ------------------------------------------------------------------
    SUBCLASS_OF        = 'SubClassOf',        'Relación de herencia'
    EQUIVALENT_CLASSES = 'EquivalentClasses', 'Clases equivalentes'
    DISJOINT_CLASSES   = 'DisjointClasses',   'Clases disjuntas'
    DISJOINT_UNION     = 'DisjointUnion',     'Unión disjunta'

    # ------------------------------------------------------------------
    # Axiomas de propiedades de objeto
    # ------------------------------------------------------------------
    SUB_OBJECT_PROPERTY         = 'SubObjectPropertyOf',        'Subpropiedad de objeto'
    EQUIVALENT_OBJECT_PROPERTIES = 'EquivalentObjectProperties', 'Propiedades de objeto equivalentes'
    DISJOINT_OBJECT_PROPERTIES  = 'DisjointObjectProperties',   'Propiedades de objeto disjuntas'
    INVERSE_OBJECT_PROPERTIES   = 'InverseObjectProperties',    'Propiedades de objeto inversas'
    OBJECT_PROPERTY_DOMAIN      = 'ObjectPropertyDomain',       'Dominio de propiedad de objeto'
    OBJECT_PROPERTY_RANGE       = 'ObjectPropertyRange',        'Rango de propiedad de objeto'

    FUNCTIONAL_OBJECT_PROPERTY         = 'FunctionalObjectProperty',        'Propiedad de objeto funcional'
    INVERSE_FUNCTIONAL_OBJECT_PROPERTY = 'InverseFunctionalObjectProperty', 'Propiedad de objeto funcional inversa'
    TRANSITIVE_OBJECT_PROPERTY         = 'TransitiveObjectProperty',        'Propiedad de objeto transitiva'
    SYMMETRIC_OBJECT_PROPERTY          = 'SymmetricObjectProperty',         'Propiedad de objeto simétrica'
    ASYMMETRIC_OBJECT_PROPERTY         = 'AsymmetricObjectProperty',        'Propiedad de objeto asimétrica'
    REFLEXIVE_OBJECT_PROPERTY          = 'ReflexiveObjectProperty',         'Propiedad de objeto reflexiva'
    IRREFLEXIVE_OBJECT_PROPERTY        = 'IrreflexiveObjectProperty',       'Propiedad de objeto irreflexiva'

    # ------------------------------------------------------------------
    # Axiomas de propiedades de datos
    # ------------------------------------------------------------------
    SUB_DATA_PROPERTY          = 'SubDataPropertyOf',        'Subpropiedad de datos'
    EQUIVALENT_DATA_PROPERTIES = 'EquivalentDataProperties', 'Propiedades de datos equivalentes'
    DISJOINT_DATA_PROPERTIES   = 'DisjointDataProperties',   'Propiedades de datos disjuntas'
    DATA_PROPERTY_DOMAIN       = 'DataPropertyDomain',       'Dominio de propiedad de datos'
    DATA_PROPERTY_RANGE        = 'DataPropertyRange',        'Rango de propiedad de datos'
    FUNCTIONAL_DATA_PROPERTY   = 'FunctionalDataProperty',   'Propiedad de datos funcional'

    # ------------------------------------------------------------------
    # Axiomas de propiedades de anotación
    # ------------------------------------------------------------------
    SUB_ANNOTATION_PROPERTY    = 'SubAnnotationPropertyOf',  'Subpropiedad de anotación'
    ANNOTATION_PROPERTY_DOMAIN = 'AnnotationPropertyDomain', 'Dominio de propiedad de anotación'
    ANNOTATION_PROPERTY_RANGE  = 'AnnotationPropertyRange',  'Rango de propiedad de anotación'

    # Un tipo de dato propio definido como rango: `edadAdulta = integer[>= 18]`.
    DATATYPE_DEFINITION = 'DatatypeDefinition', 'Definición de tipo de dato'

    # ------------------------------------------------------------------
    # Aserciones sobre individuos
    # ------------------------------------------------------------------
    CLASS_ASSERTION                    = 'ClassAssertion',                   'Pertenencia a clase'
    OBJECT_PROPERTY_ASSERTION          = 'ObjectPropertyAssertion',          'Aserción de objeto'
    NEGATIVE_OBJECT_PROPERTY_ASSERTION = 'NegativeObjectPropertyAssertion',  'Aserción de objeto negativa'
    DATA_PROPERTY_ASSERTION            = 'DataPropertyAssertion',            'Aserción de datos'
    NEGATIVE_DATA_PROPERTY_ASSERTION   = 'NegativeDataPropertyAssertion',    'Aserción de datos negativa'
    ANNOTATION_ASSERTION               = 'AnnotationAssertion',              'Anotación'
    SAME_INDIVIDUAL                    = 'SameIndividual',                   'Individuos iguales'
    DIFFERENT_INDIVIDUALS              = 'DifferentIndividuals',             'Individuos distintos'
    HAS_KEY                            = 'HasKey',                           'Clave de clase'

    # ------------------------------------------------------------------
    # Genéricos de los endpoints viejos, que no nombran un tipo de axioma OWL
    # sino la operación que los produjo.
    # ------------------------------------------------------------------
    PROPERTY_CHARACTERISTIC = 'PropertyCharacteristic', 'Característica de propiedad'
    PROPERTY_CHAIN          = 'PropertyChain',          'Cadena de propiedades'
    PROPERTY_DOMAIN_RANGE   = 'PropertyDomainRange',    'Dominio o rango'
    INDIVIDUAL_IDENTITY     = 'IndividualIdentity',     'Identidad entre individuos'

    # Un renombre cuyo tipo no se pudo saber: una propiedad de anotación o un
    # tipo de dato, que no tienen valor propio acá. Lo normal es que el gateway
    # mande el tipo y se use ese.
    ENTITY        = 'Entity',       'Entidad'
    ONTOLOGY_FILE = 'OntologyFile', 'Archivo de ontología'
    # La cabecera del documento: su IRI, la de versión y sus anotaciones.
    ONTOLOGY_HEADER = 'OntologyHeader', 'Ontología'

    # Red de contención: un tipo de axioma que exista en el editor pero todavía
    # no acá cae en este valor en vez de guardar basura. No debería usarse nunca
    # —`AxiomVocabularyTests` falla si falta alguno— pero que el hueco se note en
    # los tests es mejor que romper una edición en producción.
    AXIOM = 'Axiom', 'Axioma'
