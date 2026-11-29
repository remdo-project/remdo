from allauth.account.models import EmailAddress
from allauth.idp.oidc.models import Client
from django.contrib import admin
from django.contrib.auth.admin import UserAdmin
from django.contrib.auth.forms import UserChangeForm

from .models import ProductUpdateSubscription, User, record_verified_address

# Sign-in matches allauth's address records while sharing matches User.email, so
# an account keeps the address it was created with rather than letting them drift.
admin.site.unregister(EmailAddress)


class AccountChangeForm(UserChangeForm):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        if email := self.fields.get("email"):
            email.disabled = True


@admin.register(User)
class AccountAdmin(UserAdmin):
    ordering = ("email",)
    list_display = ("email", "is_staff", "is_active")
    search_fields = ("email",)
    form = AccountChangeForm
    fieldsets = None
    add_fieldsets = ((None, {"fields": ("email", "password1", "password2")}),)

    def save_model(self, request, obj, form, change):
        super().save_model(request, obj, form, change)
        if not change:
            record_verified_address(obj)


@admin.register(ProductUpdateSubscription)
class ProductUpdateSubscriptionAdmin(admin.ModelAdmin):
    list_display = ("email", "requested_at", "confirmed_at", "withdrawn_at")
    list_filter = (
        ("confirmed_at", admin.EmptyFieldListFilter),
        ("withdrawn_at", admin.EmptyFieldListFilter),
    )
    search_fields = ("email",)
    ordering = ("-requested_at",)
    readonly_fields = ("email", "requested_at", "confirmed_at")

    def has_add_permission(self, request):
        return False


# Delegated access admits only applications identified by client metadata
# documents, so operators do not register clients.
admin.site.unregister(Client)
