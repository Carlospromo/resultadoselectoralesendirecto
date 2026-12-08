from django import template

register = template.Library()


@register.filter
def es_num(v, dec=None):
    """1234567.8 → «1.234.567,8» (formato español, sin depender del locale del servidor).

    Con argumento fija los decimales: {{ x|es_num:1 }}."""
    if isinstance(v, bool) or not isinstance(v, (int, float)):
        return v
    if dec is not None:
        txt = f"{v:,.{int(dec)}f}"
        ent, _, fr = txt.partition(".")
        return ent.replace(",", ".") + ("," + fr if fr else "")
    if isinstance(v, float) and not v.is_integer():
        ent, dec = f"{v:,.2f}".rstrip("0").split(".")
        return ent.replace(",", ".") + "," + dec
    return f"{int(v):,}".replace(",", ".")
