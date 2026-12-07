package com.prgrado.gateway;

import static org.junit.jupiter.api.Assertions.assertEquals;

import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.semanticweb.owlapi.apibinding.OWLManager;
import org.semanticweb.owlapi.model.IRI;
import org.semanticweb.owlapi.model.OWLOntology;
import org.semanticweb.owlapi.reasoner.OWLReasoner;

/**
 * El razonador corre con el proyecto tomado, así que no puede tardar sin fin.
 *
 * Armar una ontología que cuelgue a HermiT de forma estable no es práctico en un
 * test: depende de la máquina. Lo que se comprueba es que el tope le llega, que
 * es lo que hace que HermiT corte con `TimeOutException`.
 */
class ReasonerTimeoutTest {

	@AfterEach
	void restoreTimeout() {
		System.clearProperty("ontoitera.reasoner.timeoutMillis");
	}

	@Test
	@DisplayName("HermiT recibe el tope de tiempo, y por defecto son dos minutos")
	void timeoutReachesTheReasoner() throws Exception {
		OWLOntology ontology = OWLManager.createOWLOntologyManager()
				.createOntology(IRI.create("http://example.org/vacia"));

		OWLReasoner byDefault = ReasonerType.HERMIT.createRaw(ontology);
		assertEquals(120_000L, byDefault.getTimeOut());
		byDefault.dispose();

		System.setProperty("ontoitera.reasoner.timeoutMillis", "1234");
		OWLReasoner adjusted = ReasonerType.HERMIT.createRaw(ontology);
		assertEquals(1234L, adjusted.getTimeOut());
		adjusted.dispose();
	}
}
