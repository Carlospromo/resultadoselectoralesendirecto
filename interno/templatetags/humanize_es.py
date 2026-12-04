from django import template

register = template.Library()


@register.filter
def es_num(v):
    """1234567.8 → «1.234.567,8» (formato español, sin depender del locale del servidor)."""
    if isinstance(v, bool) or not isinstance(v, (int, float)):
        return v
    if isinstance(v, float) and not v.is_integer():
        ent, dec = f"{v:,.2f}".rstrip("0").split(".")
        return ent.replace(",", ".") + "," + dec
    return f"{int(v):,}".replace(",", ".")
