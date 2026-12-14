from django.contrib import admin

from .models import Notebook


@admin.register(Notebook)
class NotebookAdmin(admin.ModelAdmin):
    list_display = ("id", "name", "owner")
    list_select_related = ("owner",)
    search_fields = ("name", "owner__email")
    readonly_fields = ("head",)
