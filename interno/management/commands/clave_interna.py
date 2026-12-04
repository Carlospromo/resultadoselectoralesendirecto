import getpass
import re

from django.contrib.auth.hashers import make_password
from django.contrib.auth.password_validation import validate_password
from django.core.exceptions import ValidationError
from django.core.management.base import BaseCommand, CommandError


class Command(BaseCommand):
    help = ("Cifra la contraseña de un usuario de la zona interna y escribe la entrada para INTERNAL_USERS. "
            "La contraseña se pide por teclado y no se guarda en ningún sitio.")

    def add_arguments(self, parser):
        parser.add_argument("usuario")

    def handle(self, usuario, **opts):
        usuario = usuario.strip().lower()
        if not re.fullmatch(r"[a-z0-9._-]{2,32}", usuario):
            raise CommandError("Usuario: 2-32 caracteres en minúscula, números, punto, guion o guion bajo.")
        clave = getpass.getpass("Contraseña: ")
        if clave != getpass.getpass("Repite la contraseña: "):
            raise CommandError("Las contraseñas no coinciden.")
        if len(clave) < 12:
            raise CommandError("Usa al menos 12 caracteres.")
        try:
            validate_password(clave)
        except ValidationError as e:
            raise CommandError(" ".join(e.messages))
        self.stdout.write(f"{usuario}:{make_password(clave)}")
        self.stderr.write("Añade esa línea a INTERNAL_USERS (varias, separadas por comas).")
