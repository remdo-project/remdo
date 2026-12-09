from django.contrib.auth.models import AbstractUser, BaseUserManager
from django.contrib.auth.signals import user_logged_in
from django.db import models, transaction
from django.db.models.signals import post_save
from django.dispatch import receiver
from django.utils import timezone
from workspaces.models import APP_BASE_ROLES, CAN_VIEW, MEMBER_ROLES, NO_ACCESS


class UserManager(BaseUserManager):
    use_in_migrations = True

    def create_user(self, email, password=None, **extra_fields):
        user = self.model(email=self.normalize_email(email).lower(), **extra_fields)
        user.set_password(password)
        user.save(using=self._db)
        return user

    @transaction.atomic
    def create_superuser(self, email, password=None, **extra_fields):
        user = self.create_user(email, password, is_staff=True, is_superuser=True, **extra_fields)
        record_verified_address(user)
        return user


class User(AbstractUser):
    username = None
    email = models.EmailField(unique=True)
    USERNAME_FIELD = "email"
    REQUIRED_FIELDS = []
    # Off, a connected app reaches a listed notebook at its role and any other at apps_other_role.
    apps_edit_all = models.BooleanField(default=True)
    apps_other_role = models.CharField(max_length=4, choices=APP_BASE_ROLES, default=NO_ACCESS)
    # Set on the instance a delegated access token authenticates.
    through_app = False
    objects = UserManager()

    @property
    def apps_limited(self):
        """Whether app access caps this instance's reach."""
        return self.through_app and not self.apps_edit_all

    @property
    def apps_view_others(self):
        return self.apps_other_role == CAN_VIEW

    @property
    def is_administrator(self):
        return self.is_staff or self.is_superuser

    def save(self, **kwargs):
        with transaction.atomic(using=kwargs.get("using")):
            super().save(**kwargs)

    def clean(self):
        super().clean()
        self.email = self.email.lower()


def record_verified_address(user):
    """An operator vouches for the address, so mandatory verification cannot lock it out."""
    from allauth.account.models import EmailAddress

    EmailAddress.objects.get_or_create(
        user=user, email=user.email, defaults={"primary": True, "verified": True}
    )


@receiver(post_save, sender=User)
def create_starter_workspace(sender, instance, created, raw, **kwargs):
    if created and not raw:
        from workspaces.models import Workspace

        Workspace.objects.create(owner=instance, name="My notebook")


# Pruning on each sign-in keeps the session table bounded without a scheduled job.
@receiver(user_logged_in)
def clear_expired_sessions(sender, request, user, **kwargs):
    request.session.clear_expired()


class SigningKey(models.Model):
    """The delegated-access ID-token signing key, encrypted with the auth secret."""

    encrypted_pem = models.TextField()


class ProductUpdateSubscription(models.Model):
    email = models.EmailField(unique=True)
    requested_at = models.DateTimeField(default=timezone.now, editable=False)
    confirmed_at = models.DateTimeField(null=True, blank=True)
    withdrawn_at = models.DateTimeField(null=True, blank=True)

    def __str__(self):
        return self.email


class AccessToken(models.Model):
    """A credential that lets Git read, as its user, every notebook they can open or just one."""

    class Role(models.TextChoices):
        VIEW = "view", "Can view"

    user = models.ForeignKey(User, on_delete=models.CASCADE, related_name="access_tokens")
    name = models.CharField(max_length=100)
    # None reaches every notebook the user can open. Deleting the notebook deletes the token,
    # which would otherwise reach every notebook.
    notebook = models.ForeignKey(
        "workspaces.Workspace", null=True, blank=True, on_delete=models.CASCADE, related_name="+"
    )
    role = models.CharField(max_length=10, choices=Role.choices, default=Role.VIEW, editable=False)
    # The token's SHA-256: the token itself is shown once and never stored.
    digest = models.CharField(max_length=64, unique=True)
    created_at = models.DateTimeField(auto_now_add=True)
    last_used_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ["created_at", "id"]
        default_permissions = ()


class AppNotebook(models.Model):
    """A notebook connected apps reach at a higher role than the user's other notebooks."""

    user = models.ForeignKey(User, on_delete=models.CASCADE, related_name="app_notebooks")
    notebook = models.ForeignKey("workspaces.Workspace", on_delete=models.CASCADE, related_name="+")
    role = models.CharField(max_length=4, choices=MEMBER_ROLES)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["created_at", "id"]
        default_permissions = ()
        constraints = [
            models.UniqueConstraint(fields=["user", "notebook"], name="one_app_role_per_notebook")
        ]
