import hashlib

from django.urls import reverse

from .models import UserPreference

_UNSET = object()


def profile_image_url(user, preference=_UNSET):
    """Devuelve la URL versionada de la foto de un usuario, si tiene una."""
    if preference is _UNSET:
        try:
            preference = user.interface_preferences
        except UserPreference.DoesNotExist:
            return None

    if preference is None or not preference.profile_image_data:
        return None

    digest = hashlib.sha256(bytes(preference.profile_image_data)).hexdigest()[:12]
    return (
        f"{reverse('accounts-profile-image-content')}"
        f"?user_id={user.pk}&v={digest}"
    )
