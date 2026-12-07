/**
 * Metadata de UI para los "Axiomas (Lógica)".
 *
 * Este archivo no interpreta OWL ni genera representaciones textuales de los
 * axiomas. Las representaciones lógica y Manchester vienen del backend, que
 * las obtiene directamente de OWLAPI.
 *
 * La metadata estática que queda acá describe exclusivamente cómo renderizar
 * el editor estructurado para los tipos que la interfaz sabe editar campo por
 * campo.
 */

export type AxiomCategory =
  | "class"
  | "objectProperty"
  | "dataProperty"
  | "individual"
  | "other";

/** Con qué formulario se edita un axioma.
 *
 * `structured` es un campo por parte del axioma, que es lo cómodo cuando las
 * partes son entidades sueltas. `manchester` es escribir la expresión entera a
 * mano, y hace falta cuando el axioma tiene una expresión compleja que no entra
 * en campos separados.
 */
export type AxiomEditor = "structured" | "manchester";

/**
 * Tipos de campos disponibles para los formularios estructurados.
 *
 * Los que terminan en "List" permiten seleccionar varias entidades y
 * almacenarlas en el mismo campo textual, separadas por ", ". "propertyList"
 * mezcla las de objeto y las de datos, como las claves de un HasKey.
 */
export type AxiomFieldType =
  | "text"
  | "class"
  | "objectProperty"
  | "dataProperty"
  | "individual"
  | "classList"
  | "propertyList"
  | "objectPropertyList"
  | "dataPropertyList"
  | "individualList";

/** Los tipos de campo que se editan como una lista de entidades. */
export const LIST_FIELD_TYPES: ReadonlySet<string> = new Set<AxiomFieldType>([
  "classList",
  "propertyList",
  "objectPropertyList",
  "dataPropertyList",
  "individualList",
]);

/**
 * Los tipos de axioma que se escriben entre varios miembros, con el par que
 * usa el gateway cuando son solo dos.
 *
 * `DisjointClasses` entre diez clases es un axioma solo: el formulario los
 * muestra como una lista en `members`, y no como "A" y "B", que no alcanzan
 * para representarlo. El gateway manda el par cuando son dos y `members`
 * cuando son más; `mapAxiomEntry` los deja siempre en `members`.
 */
export const NARY_AXIOM_PAIRS: Readonly<Record<string, readonly [string, string]>> = {
  EquivalentClasses: ["classA", "classB"],
  DisjointClasses: ["classA", "classB"],
  EquivalentObjectProperties: ["propA", "propB"],
  DisjointObjectProperties: ["propA", "propB"],
  EquivalentDataProperties: ["propA", "propB"],
  DisjointDataProperties: ["propA", "propB"],
  SameIndividual: ["indA", "indB"],
  DifferentIndividuals: ["indA", "indB"],
};

export interface AxiomFieldTemplateItem {
  key: string;
  label: string;
  fieldType?: AxiomFieldType;
}

export interface AxiomTypeMeta {
  id: string;
  label: string;
  category: AxiomCategory;
  /**
   * Campos que necesita el editor estructurado para este tipo.
   *
   * Esta metadata no determina la semántica del axioma ni su serialización;
   * solamente describe los controles que la UI debe mostrar.
   */
  fields: AxiomFieldTemplateItem[];
}

export interface AxiomExample {
  id: string;
  typeId: string;
  category: AxiomCategory;
  editor: AxiomEditor;

  /**
   * Representación lógica generada por OWLAPI.
   */
  symbolic: string;
  /**
   * La misma notación lógica, con las IRIs enteras entre ángulos.
   *
   * `symbolic` viene con los nombres ya resueltos por el gateway, así que
   * queda congelado con el modo que hubiera en ese momento. Con las IRIs el
   * nombre se resuelve al dibujar y respeta el modo elegido.
   *
   * Vacío si el gateway no lo manda —uno anterior a que existiera—; ahí la
   * pantalla cae a `symbolic`, que es lo que mostraba antes.
   */
  symbolicIris: string;

  /**
   * Representación Manchester generada por OWLAPI.
   */
  manchester: string;

  /**
   * Campos utilizados por el editor estructurado.
   *
   * Para axiomas Manchester puede ser un objeto vacío.
   */
  fields: Record<string, string>;

  /**
   * Puede venir desde el backend para proporcionar información adicional
   * sobre una expresión de clase anidada.
   */
  restrictionTag?: string;

  /**
   * `true` cuando el axioma no viene de la lista asertada sino de
   * `fetchInferredAxioms`: el razonador lo deduce pero todavía no está
   * guardado en la ontología. La UI lo muestra primero y resaltado, igual
   * que la marca "inferido" de la Jerarquía Inferida.
   */
  inferred?: boolean;
}

export const CATEGORY_LABELS: Record<AxiomCategory, string> = {
  class: "Clases",
  objectProperty: "Propiedades de objeto",
  dataProperty: "Propiedades de datos",
  individual: "Individuos",
  other: "Otros",
};

export const CATEGORY_DOT_COLOR: Record<AxiomCategory, string> = {
  class: "#f0a020",
  objectProperty: "#1f9d55",
  dataProperty: "#7c4dff",
  individual: "#0877dc",
  other: "#d6336c",
};

export const CATEGORY_FILTER_OPTIONS: {
  value: AxiomCategory | "all";
  label: string;
}[] = [
  { value: "all", label: "Todas las categorías" },
  { value: "class", label: CATEGORY_LABELS.class },
  {
    value: "objectProperty",
    label: CATEGORY_LABELS.objectProperty,
  },
  {
    value: "dataProperty",
    label: CATEGORY_LABELS.dataProperty,
  },
  {
    value: "individual",
    label: CATEGORY_LABELS.individual,
  },
  {
    value: "other",
    label: CATEGORY_LABELS.other,
  },
];

/**
 * Catálogo de los tipos que actualmente tienen un formulario estructurado.
 *
 * Este catálogo sigue siendo útil porque el frontend necesita saber qué
 * campos mostrar cuando `editor === "structured"`.
 *
 * Los axiomas que el backend marque como `editor === "manchester"` no
 * necesitan aparecer acá para poder ser listados: se muestran usando la
 * información que trae el backend y se editan mediante el texto Manchester.
 */
export const AXIOM_TYPES: AxiomTypeMeta[] = [
  {
    id: "SubClassOf",
    label: "SubClassOf",
    category: "class",
    fields: [
      {
        key: "child",
        label: "Clase hija (subclase)",
        fieldType: "class",
      },
      {
        key: "parent",
        label: "Clase padre (superclase)",
        fieldType: "class",
      },
    ],
  },

  {
    id: "EquivalentClasses",
    label: "EquivalentClasses",
    category: "class",
    fields: [
      {
        key: "members",
        label: "Clases equivalentes",
        fieldType: "classList",
      },
    ],
  },

  {
    id: "DisjointClasses",
    label: "DisjointClasses",
    category: "class",
    fields: [
      {
        key: "members",
        label: "Clases disjuntas",
        fieldType: "classList",
      },
    ],
  },

  {
    id: "DisjointUnion",
    label: "DisjointUnion",
    category: "class",
    fields: [
      {
        key: "parent",
        label: "Clase",
        fieldType: "class",
      },
      {
        key: "members",
        label: "Subclases (unión disjunta)",
        fieldType: "classList",
      },
    ],
  },

  {
    id: "SubObjectPropertyOf",
    label: "SubObjectPropertyOf",
    category: "objectProperty",
    fields: [
      {
        key: "child",
        label: "Propiedad hija",
        fieldType: "objectProperty",
      },
      {
        key: "parent",
        label: "Propiedad padre",
        fieldType: "objectProperty",
      },
    ],
  },

  {
    id: "EquivalentObjectProperties",
    label: "EquivalentObjectProperties",
    category: "objectProperty",
    fields: [
      {
        key: "members",
        label: "Propiedades equivalentes",
        fieldType: "objectPropertyList",
      },
    ],
  },

  {
    id: "DisjointObjectProperties",
    label: "DisjointObjectProperties",
    category: "objectProperty",
    fields: [
      {
        key: "members",
        label: "Propiedades disjuntas",
        fieldType: "objectPropertyList",
      },
    ],
  },

  {
    id: "InverseObjectProperties",
    label: "InverseObjectProperties",
    category: "objectProperty",
    fields: [
      {
        key: "prop",
        label: "Propiedad",
        fieldType: "objectProperty",
      },
      {
        key: "inverse",
        label: "Propiedad inversa",
        fieldType: "objectProperty",
      },
    ],
  },

  {
    id: "ObjectPropertyDomain",
    label: "ObjectPropertyDomain",
    category: "objectProperty",
    fields: [
      {
        key: "prop",
        label: "Propiedad",
        fieldType: "objectProperty",
      },
      {
        key: "domain",
        label: "Dominio (clase)",
        fieldType: "class",
      },
    ],
  },

  {
    id: "ObjectPropertyRange",
    label: "ObjectPropertyRange",
    category: "objectProperty",
    fields: [
      {
        key: "prop",
        label: "Propiedad",
        fieldType: "objectProperty",
      },
      {
        key: "range",
        label: "Rango (clase)",
        fieldType: "class",
      },
    ],
  },

  {
    id: "FunctionalObjectProperty",
    label: "FunctionalObjectProperty",
    category: "objectProperty",
    fields: [
      {
        key: "prop",
        label: "Propiedad",
        fieldType: "objectProperty",
      },
    ],
  },

  {
    id: "InverseFunctionalObjectProperty",
    label: "InverseFunctionalObjectProperty",
    category: "objectProperty",
    fields: [
      {
        key: "prop",
        label: "Propiedad",
        fieldType: "objectProperty",
      },
    ],
  },

  {
    id: "TransitiveObjectProperty",
    label: "TransitiveObjectProperty",
    category: "objectProperty",
    fields: [
      {
        key: "prop",
        label: "Propiedad",
        fieldType: "objectProperty",
      },
    ],
  },

  {
    id: "SymmetricObjectProperty",
    label: "SymmetricObjectProperty",
    category: "objectProperty",
    fields: [
      {
        key: "prop",
        label: "Propiedad",
        fieldType: "objectProperty",
      },
    ],
  },

  {
    id: "AsymmetricObjectProperty",
    label: "AsymmetricObjectProperty",
    category: "objectProperty",
    fields: [
      {
        key: "prop",
        label: "Propiedad",
        fieldType: "objectProperty",
      },
    ],
  },

  {
    id: "ReflexiveObjectProperty",
    label: "ReflexiveObjectProperty",
    category: "objectProperty",
    fields: [
      {
        key: "prop",
        label: "Propiedad",
        fieldType: "objectProperty",
      },
    ],
  },

  {
    id: "IrreflexiveObjectProperty",
    label: "IrreflexiveObjectProperty",
    category: "objectProperty",
    fields: [
      {
        key: "prop",
        label: "Propiedad",
        fieldType: "objectProperty",
      },
    ],
  },

  {
    id: "SubDataPropertyOf",
    label: "SubDataPropertyOf",
    category: "dataProperty",
    fields: [
      {
        key: "child",
        label: "Propiedad hija",
        fieldType: "dataProperty",
      },
      {
        key: "parent",
        label: "Propiedad padre",
        fieldType: "dataProperty",
      },
    ],
  },

  {
    id: "EquivalentDataProperties",
    label: "EquivalentDataProperties",
    category: "dataProperty",
    fields: [
      {
        key: "members",
        label: "Propiedades equivalentes",
        fieldType: "dataPropertyList",
      },
    ],
  },

  {
    id: "DisjointDataProperties",
    label: "DisjointDataProperties",
    category: "dataProperty",
    fields: [
      {
        key: "members",
        label: "Propiedades disjuntas",
        fieldType: "dataPropertyList",
      },
    ],
  },

  {
    id: "DataPropertyDomain",
    label: "DataPropertyDomain",
    category: "dataProperty",
    fields: [
      {
        key: "prop",
        label: "Propiedad",
        fieldType: "dataProperty",
      },
      {
        key: "domain",
        label: "Dominio (clase)",
        fieldType: "class",
      },
    ],
  },

  {
    id: "DataPropertyRange",
    label: "DataPropertyRange",
    category: "dataProperty",
    fields: [
      {
        key: "prop",
        label: "Propiedad",
        fieldType: "dataProperty",
      },
      {
        key: "range",
        label: "Rango (tipo de dato)",
        fieldType: "text",
      },
    ],
  },

  {
    id: "FunctionalDataProperty",
    label: "FunctionalDataProperty",
    category: "dataProperty",
    fields: [
      {
        key: "prop",
        label: "Propiedad",
        fieldType: "dataProperty",
      },
    ],
  },

  {
    id: "ClassAssertion",
    label: "ClassAssertion",
    category: "individual",
    fields: [
      {
        key: "individual",
        label: "Individuo",
        fieldType: "individual",
      },
      {
        key: "cls",
        label: "Clase",
        fieldType: "class",
      },
    ],
  },

  {
    id: "ObjectPropertyAssertion",
    label: "ObjectPropertyAssertion",
    category: "individual",
    fields: [
      {
        key: "subject",
        label: "Individuo origen",
        fieldType: "individual",
      },
      {
        key: "prop",
        label: "Propiedad",
        fieldType: "objectProperty",
      },
      {
        key: "object",
        label: "Individuo destino",
        fieldType: "individual",
      },
    ],
  },

  {
    id: "NegativeObjectPropertyAssertion",
    label: "NegativeObjectPropertyAssertion",
    category: "individual",
    fields: [
      {
        key: "subject",
        label: "Individuo origen",
        fieldType: "individual",
      },
      {
        key: "prop",
        label: "Propiedad",
        fieldType: "objectProperty",
      },
      {
        key: "object",
        label: "Individuo destino (negado)",
        fieldType: "individual",
      },
    ],
  },

  {
    id: "DataPropertyAssertion",
    label: "DataPropertyAssertion",
    category: "individual",
    fields: [
      {
        key: "individual",
        label: "Individuo",
        fieldType: "individual",
      },
      {
        key: "prop",
        label: "Propiedad",
        fieldType: "dataProperty",
      },
      {
        key: "value",
        label: "Valor literal",
        fieldType: "text",
      },
    ],
  },

  {
    id: "NegativeDataPropertyAssertion",
    label: "NegativeDataPropertyAssertion",
    category: "individual",
    fields: [
      {
        key: "individual",
        label: "Individuo",
        fieldType: "individual",
      },
      {
        key: "prop",
        label: "Propiedad",
        fieldType: "dataProperty",
      },
      {
        key: "value",
        label: "Valor literal (negado)",
        fieldType: "text",
      },
    ],
  },

  {
    id: "SameIndividual",
    label: "SameIndividual",
    category: "individual",
    fields: [
      {
        key: "members",
        label: "Individuos iguales",
        fieldType: "individualList",
      },
    ],
  },

  {
    id: "DifferentIndividuals",
    label: "DifferentIndividuals",
    category: "individual",
    fields: [
      {
        key: "members",
        label: "Individuos distintos",
        fieldType: "individualList",
      },
    ],
  },

  {
    id: "HasKey",
    label: "HasKey",
    category: "other",
    fields: [
      {
        key: "cls",
        label: "Clase",
        fieldType: "class",
      },
      {
        key: "keys",
        label: "Propiedades clave",
        fieldType: "propertyList",
      },
    ],
  },
];

export const AXIOM_TYPE_MAP: Record<string, AxiomTypeMeta> =
  Object.fromEntries(
    AXIOM_TYPES.map((meta) => [meta.id, meta]),
  );


/**
 * Convierte una respuesta del backend en el modelo que utiliza la UI.
 *
 * Ya no existe ninguna transformación semántica acá: `logic` y `manchester`
 * son los textos que produjo OWLAPI y se conservan sin reconstruirlos.
 *
 * Para los axiomas estructurados, `fields` viene también directamente desde
 * el backend. Para los axiomas Manchester suele ser `{}`.
 */
/**
 * Los campos de un axioma entre varios miembros, siempre como lista.
 *
 * El gateway manda el par (`classA`/`classB`, …) cuando son dos y `members`
 * cuando son más, pero el formulario los edita como una lista en `members`.
 * Con todo en un campo, el borrador arranca igual al guardado y quitar el
 * axioma de antes manda los mismos miembros que se ven.
 *
 * Args:
 *   typeId: el tipo de axioma.
 *   fields: los campos que mandó el gateway.
 *
 * Returns:
 *   Los mismos campos, con el par pasado a `members` si el tipo es de varios
 *   miembros; sin cambios para cualquier otro tipo.
 */
function withMembers(typeId: string, fields: Record<string, string>): Record<string, string> {
  const pair = NARY_AXIOM_PAIRS[typeId];
  if (!pair || fields.members) return fields;
  const rest = { ...fields };
  const members = pair.map((key) => rest[key]).filter(Boolean);
  for (const key of pair) delete rest[key];
  return { ...rest, members: members.join(", ") };
}

export function mapAxiomEntry(raw: unknown, inferred = false): AxiomExample {
  const entry = (raw ?? {}) as Record<string, unknown>;

  const typeId =
    typeof entry.typeId === "string"
      ? entry.typeId
      : typeof entry.type === "string"
        ? entry.type
        : "";

  const meta = AXIOM_TYPE_MAP[typeId];

  const rawFields =
    entry.fields &&
    typeof entry.fields === "object"
      ? (entry.fields as Record<string, string>)
      : {};
  const fields = withMembers(typeId, rawFields);

  const editor: AxiomEditor =
    entry.editor === "manchester"
      ? "manchester"
      : "structured";

  const symbolic =
    typeof entry.logic === "string"
      ? entry.logic
      : typeof entry.symbolic === "string"
        ? entry.symbolic
        : "";

  const symbolicIris =
    typeof entry.logicIris === "string" ? entry.logicIris : "";

  const manchester =
    typeof entry.manchester === "string"
      ? entry.manchester
      : "";

  return {
    id: String(entry.id ?? ""),
    typeId,
    category:
      (entry.category as AxiomCategory) ??
      meta?.category ??
      "other",
    editor,
    symbolic,
    symbolicIris,
    manchester,
    fields,
    restrictionTag:
      typeof entry.restrictionTag === "string"
        ? entry.restrictionTag
        : undefined,
    inferred,
  };
}


/**
 * Mapea el array `axioms` de una respuesta de `editorApi.fetchAxioms`.
 */
export function mapAxiomsResponse(
  raw: unknown[] | null | undefined,
): AxiomExample[] {
  return (raw ?? []).map((entry) => mapAxiomEntry(entry));
}

/**
 * Mapea el array `axioms` de una respuesta de `editorApi.fetchInferredAxioms`,
 * marcando cada entrada como `inferred: true`.
 *
 * El backend no manda un campo "inferido" por axioma (no hace falta: toda
 * esta respuesta lo es), así que la marca la agrega este mapeo, no el
 * backend.
 */
export function mapInferredAxiomsResponse(
  raw: unknown[] | null | undefined,
): AxiomExample[] {
  return (raw ?? []).map((entry) => mapAxiomEntry(entry, true));
}