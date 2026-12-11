from unicodedata import normalize


def normalize_style_name(name: str) -> str:
    return normalize("NFC", " ".join(normalize("NFC", name).split()).casefold())
