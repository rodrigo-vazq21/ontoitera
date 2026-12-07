from django.urls import path
from . import views

urlpatterns = [
    # Status / Base Info
    path('<int:project_id>/status/', views.gateway_status, name='status'),
    path('<int:project_id>/upload/', views.upload_ontology, name='upload'),
    path('<int:project_id>/info/', views.ontology_info, name='info'),
    path('<int:project_id>/structure/<str:section>/', views.ontology_structure, name='structure'),
    path('<int:project_id>/revision/', views.ontology_revision, name='revision'),
    path('<int:project_id>/graph/', views.ontology_graph, name='graph'),
    path(
        '<int:project_id>/graph/neighbors/',
        views.ontology_graph_neighbors,
        name='graph-neighbors',
    ),
    path(
        '<int:project_id>/graph/neighbors/list/',
        views.ontology_graph_neighbor_list,
        name='graph-neighbor-list',
    ),
    path(
        '<int:project_id>/rendering/options/',
        views.ontology_rendering_options,
        name='rendering-options',
    ),
    path(
        '<int:project_id>/graph/axioms/',
        views.ontology_graph_axioms,
        name='graph-axioms',
    ),
    path(
        '<int:project_id>/graph/closure/',
        views.ontology_graph_closure,
        name='graph-closure',
    ),
    path(
        '<int:project_id>/graph/nodes/',
        views.ontology_graph_relabel,
        name='graph-relabel',
    ),
    path(
        '<int:project_id>/graph/search/',
        views.ontology_graph_search,
        name='graph-search',
    ),
    path(
        '<int:project_id>/graph/classes/',
        views.ontology_graph_classes,
        name='graph-classes',
    ),
    path(
        '<int:project_id>/ontology-id/',
        views.set_ontology_id,
        name='set-ontology-id',
    ),
    path('<int:project_id>/imports/', views.edit_import, name='edit-import'),
    path('<int:project_id>/prefixes/', views.edit_prefix, name='edit-prefix'),
    path(
        '<int:project_id>/class/refactor/',
        views.preview_class_refactor,
        name='preview-class-refactor',
    ),
    path(
        '<int:project_id>/class/refactor/apply/',
        views.apply_class_refactor,
        name='apply-class-refactor',
    ),
    path('<int:project_id>/namespaces/', views.namespaces, name='namespaces'),
    path('<int:project_id>/namespaces/change/', views.change_namespace, name='change-namespace'),
    path('<int:project_id>/datatype/details/', views.datatype_details, name='datatype-details'),
    path('<int:project_id>/datatype/', views.edit_datatype, name='edit-datatype'),
    path(
        '<int:project_id>/export/',
        views.export_ontology,
        name='export-ontology',
    ),
    path(
        '<int:project_id>/ontology-overview/',
        views.ontology_overview,
        name='ontology-overview',
    ),
    path('<int:project_id>/names/', views.entity_names, name='entity-names'),
    path(
        '<int:project_id>/ontology-annotations/',
        views.ontology_annotations,
        name='ontology-annotations',
    ),
    path(
        '<int:project_id>/ontology-annotation/add/',
        views.add_ontology_annotation,
        name='add-ontology-annotation',
    ),
    path(
        '<int:project_id>/ontology-annotation/edit/',
        views.edit_ontology_annotation,
        name='edit-ontology-annotation',
    ),
    path(
        '<int:project_id>/ontology-annotation/remove/',
        views.remove_ontology_annotation,
        name='remove-ontology-annotation',
    ),
    path(
        '<int:project_id>/annotation-properties/',
        views.annotation_properties,
        name='annotation-properties',
    ),
    path(
        '<int:project_id>/annotation-property/add/',
        views.add_annotation_property,
        name='add-annotation-property',
    ),
    path('<int:project_id>/save/', views.save_ontology, name='save'),
    path('<int:project_id>/ontologies/', views.list_ontologies, name='list-ontologies'),
    path('<int:project_id>/ontologies/select/', views.select_ontology, name='select-ontology'),
    path('<int:project_id>/ontologies/create/', views.create_ontology, name='create-ontology'),
    path(
        '<int:project_id>/ontologies/<int:ontology_id>/rename/',
        views.rename_ontology,
        name='rename-ontology',
    ),
    path(
        '<int:project_id>/ontologies/<int:ontology_id>/delete/',
        views.delete_ontology,
        name='delete-ontology',
    ),

    # Renombrado
    path('<int:project_id>/entity/rename/', views.rename_entity, name='rename-entity'),

    # Axiomas (Logica) — endpoint generico: el tipo de axioma va en el body
    path('<int:project_id>/axioms/', views.list_axioms, name='list-axioms'),
    path('<int:project_id>/axioms/add/', views.add_axiom, name='add-axiom'),
    path('<int:project_id>/axioms/remove/', views.remove_axiom, name='remove-axiom'),
    path('<int:project_id>/axioms/replace/', views.replace_axiom, name='replace-axiom'),

    # Razonador (activacion lazy: ver editor/utils.py)
    path('<int:project_id>/reasoner/available/', views.list_reasoners, name='reasoner-available'),
    path('<int:project_id>/reasoner/activate/', views.activate_reasoner, name='reasoner-activate'),
    path('<int:project_id>/reasoner/deactivate/', views.deactivate_reasoner, name='reasoner-deactivate'),
    path('<int:project_id>/reasoner/sync/', views.sync_reasoner, name='reasoner-sync'),
    path('<int:project_id>/reasoner/status/', views.reasoner_status, name='reasoner-status'),
    path('<int:project_id>/reasoner/inferred-hierarchy/', views.get_inferred_hierarchy, name='reasoner-inferred-hierarchy'),
    path('<int:project_id>/reasoner/unsatisfiable/', views.get_unsatisfiable_classes, name='reasoner-unsatisfiable'),
    path('<int:project_id>/reasoner/inferred-axioms/', views.get_inferred_axioms, name='reasoner-inferred-axioms'),
    path('<int:project_id>/reasoner/materialize/', views.materialize_inferred_axioms, name='reasoner-materialize'),
    path('<int:project_id>/reasoner/explanation/', views.explain_inconsistency, name='reasoner-explanation'),

    # Clases
    path('<int:project_id>/class/add/', views.add_class, name='add-class'),
    path('<int:project_id>/class/remove/', views.remove_class, name='remove-class'),
    path('<int:project_id>/class/descendants/', views.class_descendants, name='class-descendants'),
    path('<int:project_id>/class/subclass/', views.add_subclass, name='add-subclass'),
    path('<int:project_id>/class/subclass/remove/', views.remove_subclass, name='remove-subclass'),
    path('<int:project_id>/class/details/', views.get_class_details, name='class-details'),
    path('<int:project_id>/class/equivalent/', views.manage_equivalent_classes, name='manage-equivalent'),
    path('<int:project_id>/class/disjoint/add/', views.add_disjoint_classes, name='add-disjoint'),
    path('<int:project_id>/class/disjoint_union/add/', views.add_disjoint_union, name='add-disjoint-union'),

    # Object Properties
    path('<int:project_id>/property/add/', views.add_object_property, name='add-property'),
    path('<int:project_id>/property/add/detailed/', views.add_object_property_with_details, name='add-property-detailed'),
    path('<int:project_id>/property/remove/', views.remove_object_property, name='remove-property'),
    path('<int:project_id>/property/subproperty/add/', views.add_subobject_property, name='add-subproperty'),
    path('<int:project_id>/property/characteristic/add/', views.add_property_characteristic, name='add-characteristic'),
    path('<int:project_id>/property/chain/add/', views.add_property_chain, name='add-property-chain'),
    path(
        '<int:project_id>/property/chain/remove/',
        views.remove_property_chain,
        name='remove-property-chain',
    ),
    path(
        '<int:project_id>/annotation-property/remove/',
        views.remove_annotation_property,
        name='remove-annotation-property',
    ),
    path('<int:project_id>/property/details/', views.get_property_details, name='property-details'),
    path('<int:project_id>/entity/usage/', views.get_entity_usage, name='entity-usage'),
    path('<int:project_id>/naming/', views.naming_policy, name='naming-policy'),
    path('<int:project_id>/naming/save/', views.save_naming_policy, name='save-naming-policy'),
    path(
        '<int:project_id>/naming/suggestion/',
        views.naming_suggestion,
        name='naming-suggestion',
    ),
    path('<int:project_id>/naming/next/', views.naming_preview, name='naming-preview'),
    path(
        '<int:project_id>/entity/create-with-id/',
        views.create_entity_with_id,
        name='create-entity-with-id',
    ),
    path('<int:project_id>/axiom/annotations/', views.get_axiom_annotations, name='axiom-annotations'),
    path(
        '<int:project_id>/axiom/annotations/set/',
        views.set_axiom_annotations,
        name='set-axiom-annotations',
    ),

    # Data Properties
    path('<int:project_id>/dataproperty/add/', views.add_data_property, name='add-dataproperty'),
    path('<int:project_id>/dataproperty/remove/', views.remove_data_property, name='remove-dataproperty'),
    path('<int:project_id>/dataproperty/config/', views.config_data_property, name='config-dataproperty'),

    # Individuos y Aserciones
    path('<int:project_id>/individual/add/', views.add_individual, name='add-individual'),
    path('<int:project_id>/individual/remove/', views.remove_individual, name='remove-individual'),
    path('<int:project_id>/individual/details/', views.get_individual_details, name='individual-details'),
    path('<int:project_id>/individual/identity/', views.manage_individual_identity, name='manage-identity'),

    path('<int:project_id>/assertion/class/add/', views.add_class_assertion, name='add-class-assertion'),
    path('<int:project_id>/assertion/class/remove/', views.remove_class_assertion, name='remove-class-assertion'),

    path('<int:project_id>/assertion/object_property/add/', views.add_object_property_assertion, name='add-object-property-assertion'),
    path('<int:project_id>/assertion/object_property/remove/', views.remove_object_property_assertion, name='remove-object-property-assertion'),

    path('<int:project_id>/assertion/annotation/add/', views.add_annotation_assertion, name='add-annotation-assertion'),
    path(
        '<int:project_id>/assertion/annotation/edit/',
        views.edit_annotation_assertion,
        name='edit-annotation-assertion',
    ),
    path('<int:project_id>/assertion/annotation/remove/', views.remove_annotation_assertion, name='remove-annotation-assertion'),

    path('<int:project_id>/assertion/data_property/add/', views.add_data_property_assertion, name='add-dataproperty-assertion'),
    path('<int:project_id>/assertion/data_property/remove/', views.remove_data_property_assertion, name='remove-dataproperty-assertion'),
]
