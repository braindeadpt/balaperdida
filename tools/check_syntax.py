#!/usr/bin/env python3
"""Valida a sintaxe JS inline, das Pages Functions e dos scripts locais críticos."""

from pathlib import Path
import re
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[1]


def check_js(path: Path) -> bool:
    result = subprocess.run(["node", "--check", str(path)], capture_output=True, text=True)
    if result.returncode == 0:
        return True
    print(f"ERRO em {path}:", file=sys.stderr)
    print(result.stderr or result.stdout, file=sys.stderr)
    return False


def main() -> int:
    ok = True
    html = (ROOT / "index.html").read_text(encoding="utf-8")
    scripts = []
    for i, match in enumerate(re.finditer(r"<script([^>]*)>(.*?)</script>", html, re.S | re.I), 1):
        attrs = match.group(1).lower()
        body = match.group(2)
        if not body.strip():
            continue
        if "type=" in attrs and "javascript" not in attrs and "module" not in attrs:
            continue
        scripts.append((i, body))

    if not scripts:
        print("ERRO: nenhum bloco JavaScript encontrado em index.html", file=sys.stderr)
        return 1

    with tempfile.TemporaryDirectory(prefix="bp-js-check-") as tmp:
        tmpdir = Path(tmp)
        for i, body in scripts:
            out = tmpdir / f"index-inline-{i}.js"
            out.write_text(body, encoding="utf-8")
            ok = check_js(out) and ok

    functions = sorted((ROOT / "functions" / "api").glob("*.js"))
    if not functions:
        print("ERRO: nenhuma Pages Function encontrada", file=sys.stderr)
        return 1
    for path in functions:
        ok = check_js(path) and ok

    local_scripts = [ROOT / "sw.js"] + sorted((ROOT / "vendor").glob("*.js"))
    for path in local_scripts:
        if path.exists():
            ok = check_js(path) and ok

    if ok:
        print(f"Sintaxe OK: {len(scripts)} blocos inline + {len(functions)} Functions + {len(local_scripts)} scripts locais")
        return 0
    return 1


if __name__ == "__main__":
    raise SystemExit(main())
