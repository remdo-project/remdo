from allauth.account.models import EmailAddress
from allauth.idp.oidc.models import Client
from django.contrib import admin
from django.contrib.auth.admin import UserAdmin
from django.contrib.auth.forms import AdminUserCreationForm
from django.core.exceptions import ValidationError

from .models import ProductUpdateSubscription, User, record_verified_address

# Sign-in matches allauth's address records while sharing matches User.email, so
# an account's email is fixed at creation and never one another account signs
# in with; otherwise one address reaches two accounts.
admin.site.unregister(EmailAddress)


class AccountCreationForm(AdminUserCreationForm):
    def clean_email(self):
        email = self.cleaned_data["email"]
        if EmailAddress.objects.filter(email__iexact=email).exists():
            raise ValidationError("Another account signs in with this address.")
        return email


@admin.register(User)
class AccountAdmin(UserAdmin):
    ordering = ("email",)
    list_display = ("email", "is_staff", "is_active")
    search_fields = ("email",)
    add_form = AccountCreationForm
    fieldsets = None
    add_fieldsets = ((None, {"fields": ("email", "password1", "password2")}),)

    def get_readonly_fields(self, request, obj=None):
        return ("email",) if obj else ()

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
