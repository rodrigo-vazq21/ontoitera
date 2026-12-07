package com.prgrado.gateway;

import java.util.LinkedHashSet;
import java.util.Set;

import org.semanticweb.owlapi.model.OWLOntology;
import org.semanticweb.owlapi.reasoner.OWLReasoner;

/**
 * Un razonador corriendo sobre la ontologia de un proyecto, compartido por
 * quienes lo prendieron.
 *
 * Por proyecto hay a lo sumo una por tipo (HermiT, ELK): dos personas que
 * eligen el mismo razonador obtienen las mismas respuestas, asi que no vale
 * la pena tener dos instancias que ocupan lo mismo en memoria. Cada una prende
 * y apaga la suya: apagarla es irse de la corrida, y la instancia se libera
 * cuando no queda nadie.
 *
 * Una edicion no la apaga: queda vieja. La instancia se crea en modo buffer,
 * asi que sigue respondiendo sobre la foto en que se calculo hasta que alguien
 * la sincroniza, como el "Synchronize reasoner" de Protege. Lo que dice puede
 * mostrarse marcado como viejo; materializar o explicar exige sincronizar.
 *
 * Sin candado propio: todo acceso pasa por los metodos sincronizados de
 * ProjectOntology.
 */
final class ReasonerRun {

	private final ReasonerType type;

	/** La instancia, o null si se perdio (se cargo otra ontologia) hasta sincronizar. */
	private OWLReasoner reasoner;

	private boolean consistent = true;

	/** La revision de la ontologia sobre la que se calculo. */
	private long revision = -1;

	/** Quienes la tienen prendida, por el identificador que manda Django. */
	private final Set<String> users = new LinkedHashSet<>();

	ReasonerRun(ReasonerType type) {
		this.type = type;
	}

	ReasonerType type() {
		return type;
	}

	/**
	 * Crea la instancia sobre la ontologia y corre la comprobacion de
	 * consistencia, que es todo lo que cuesta prenderlo.
	 *
	 * Reemplaza a la anterior si la habia. Si falla, no queda una a medio
	 * construir y la excepcion sigue de largo.
	 *
	 * La comprobacion tambien obliga a ELK a leer la ontologia ahora: lo hace
	 * en la primera consulta, y si esa llega despues de una edicion leeria la
	 * ontologia ya cambiada, con el cambio ademas pendiente en su buffer.
	 */
	void start(OWLOntology ontology, long currentRevision) {
		dispose();
		OWLReasoner created = type.create(ontology);
		try {
			consistent = created.isConsistent();
		} catch (RuntimeException | Error failure) {
			created.dispose();
			throw failure;
		}
		reasoner = created;
		revision = currentRevision;
	}

	/** Libera la instancia; la corrida y sus usuarios siguen. */
	void dispose() {
		if (reasoner != null) {
			reasoner.dispose();
		}
		reasoner = null;
		consistent = true;
	}

	/** La instancia, o null si no hay resultados hasta sincronizar. */
	OWLReasoner reasoner() {
		return reasoner;
	}

	/** Si hay resultados: puede ser de una revision anterior. */
	boolean hasResults() {
		return reasoner != null;
	}

	/** Si hay resultados y la ontologia resulto consistente en esa foto. */
	boolean usable() {
		return reasoner != null && consistent;
	}

	/** Si la ontologia es inconsistente en la foto calculada. */
	boolean inconsistent() {
		return reasoner != null && !consistent;
	}

	/** Si lo calculado no es de la revision actual (o no hay nada calculado). */
	boolean stale(long currentRevision) {
		return reasoner == null || revision != currentRevision;
	}

	/** La revision de la ontologia sobre la que se calculo. Sin sentido sin resultados. */
	long revision() {
		return revision;
	}

	Set<String> users() {
		return users;
	}
}
