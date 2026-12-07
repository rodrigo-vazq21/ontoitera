from django.db import migrations, models


def backfill_numbering(apps, schema_editor):
    """Numera las versiones y commits que ya existían.

    Los campos se agregan con default 0, que violaría las restricciones de
    unicidad si un proyecto tuviera más de una versión. Por eso este paso va
    entre el AddField y el AddConstraint.
    
    Args:
        apps: el registro de modelos historico de la migracion.
        schema_editor: sin uso; los datos se mueven con el ORM.
    """
    ProjectVersion = apps.get_model("versioning", "ProjectVersion")
    ProjectCommit = apps.get_model("versioning", "ProjectCommit")

    project_ids = (
        ProjectVersion.objects.values_list("project_id", flat=True).distinct()
    )
    for project_id in project_ids:
        versions = ProjectVersion.objects.filter(project_id=project_id).order_by(
            "start_date", "id"
        )
        for number, version in enumerate(versions):
            version.number = number
            version.save(update_fields=["number"])

    for version in ProjectVersion.objects.all():
        commits = ProjectCommit.objects.filter(project_version=version).order_by(
            "creation_date", "id"
        )
        for sequence, commit in enumerate(commits, start=1):
            commit.sequence = sequence
            commit.label = f"v{version.number}.{sequence}"
            commit.save(update_fields=["sequence", "label"])


class Migration(migrations.Migration):

    dependencies = [
        ("versioning", "0001_initial"),
    ]

    operations = [
        migrations.AddField(
            model_name="projectversion",
            name="number",
            field=models.PositiveIntegerField(default=0),
            preserve_default=False,
        ),
        migrations.AddField(
            model_name="projectcommit",
            name="sequence",
            field=models.PositiveIntegerField(default=0),
            preserve_default=False,
        ),
        migrations.AddField(
            model_name="projectcommit",
            name="label",
            field=models.CharField(default="", max_length=20),
            preserve_default=False,
        ),
        migrations.AddField(
            model_name="projectcommit",
            name="ontology_file",
            field=models.CharField(blank=True, default="", max_length=255),
            preserve_default=False,
        ),
        migrations.RunPython(backfill_numbering, migrations.RunPython.noop),
        migrations.AddConstraint(
            model_name="projectversion",
            constraint=models.UniqueConstraint(
                fields=("project", "number"),
                name="unique_version_number_per_project",
            ),
        ),
        migrations.AddConstraint(
            model_name="projectcommit",
            constraint=models.UniqueConstraint(
                fields=("project_version", "sequence"),
                name="unique_commit_sequence_per_version",
            ),
        ),
        migrations.AddConstraint(
            model_name="projectcommit",
            constraint=models.UniqueConstraint(
                fields=("project_version", "commit_hash"),
                name="unique_commit_hash_per_version",
            ),
        ),
    ]
