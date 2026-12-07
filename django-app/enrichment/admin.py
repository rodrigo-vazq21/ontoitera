from django.contrib import admin

from .models import CorpusDocument, EnrichmentRun, EnrichmentSession


@admin.register(EnrichmentRun)
class EnrichmentRunAdmin(admin.ModelAdmin):
    list_display = ('id', 'project', 'ontology_file', 'status', 'started_by', 'created_at')
    list_filter = ('status',)
    readonly_fields = ('created_at', 'updated_at', 'finished_at', 'applied_at')


@admin.register(EnrichmentSession)
class EnrichmentSessionAdmin(admin.ModelAdmin):
    list_display = ('id', 'project', 'ontology_file', 'status', 'created_by', 'created_at')
    list_filter = ('status',)
    readonly_fields = ('created_at', 'updated_at')

@admin.register(CorpusDocument)
class CorpusDocumentAdmin(admin.ModelAdmin):
    list_display = ('id', 'project', 'name', 'size', 'uploaded_by', 'uploaded_at')
    search_fields = ('name',)
    readonly_fields = ('sha256', 'uploaded_at')
