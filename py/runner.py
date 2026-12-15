"""Carrega os módulos originais do sidecar (bytecode Python 3.12) e expõe import_pdf()."""
import importlib.abc
import importlib.machinery
import importlib.util
import json
import marshal
import sys

import pymupdf  # o substituto (registrado antes deste arquivo rodar)

MODULES = {}  # nome -> (é_pacote, bytes marshal)


class _Finder(importlib.abc.MetaPathFinder, importlib.abc.Loader):
    def find_spec(self, name, path=None, target=None):
        if name not in MODULES:
            return None
        is_pkg, _ = MODULES[name]
        spec = importlib.machinery.ModuleSpec(name, self, is_package=is_pkg, origin="tscript:" + name)
        if is_pkg:
            spec.submodule_search_locations = []
        return spec

    def create_module(self, spec):
        return None

    def exec_module(self, module):
        _, data = MODULES[module.__spec__.name]
        module.__file__ = "/tscript/" + module.__spec__.name.replace(".", "/") + ".py"
        exec(marshal.loads(data), module.__dict__)


def install(mods):
    for name, (is_pkg, data) in mods.items():
        MODULES[name] = (bool(is_pkg), bytes(data))
    if not any(isinstance(f, _Finder) for f in sys.meta_path):
        sys.meta_path.insert(0, _Finder())


_PATCHED = False
# Número(s) de VCA antes do nome: "8 F'S", "1+2+7 MAX, BARRABAS E M'S", "3/4 GENI"
_VCA_PREFIX = None


def _patch():
    """Ajustes do importador para roteiros que já vêm com números de VCA antes dos nomes."""
    global _PATCHED, _VCA_PREFIX
    if _PATCHED:
        return
    import re
    from roteiro_sidecar.importer import columns as C
    _VCA_PREFIX = re.compile(r"^\s*\d+(?:\s*[+/,&]\s*\d+)*\s+(?=\S)")
    orig = C.name_matcher

    def name_matcher(known):
        base = orig(known)

        def is_name(text, loose=False):
            if base(text, loose):
                return True
            t = _VCA_PREFIX.sub("", text, count=1)
            if t == text:
                return False
            if base(t, loose):
                return True
            # vários nomes ("MAX, BARRABAS E M'S"): basta um conhecido
            parts = [p for p in re.split(r"\s*(?:,|/|&|\+|\bE\b)\s*", t) if p.strip()]
            if len(parts) > 1 and any(base(p, loose) for p in parts):
                return True
            # Roteiro de som: o número de VCA na frente já indica que é nome de personagem.
            core = t.strip().strip(":")
            return (core.upper() == core and any(c.isalpha() for c in core)
                    and len(core.split()) <= 5 and len(core) <= 40)
        return is_name

    C.name_matcher = name_matcher
    _PATCHED = True


def import_pdf(path, pages_json, keep=None, columns=True):
    pymupdf.register(path, pages_json)
    _patch()
    from roteiro_sidecar.__main__ import import_document
    result = import_document({"path": path, "keepFurniture": list(keep or []), "columns": bool(columns)})
    return json.dumps(result, ensure_ascii=False)
