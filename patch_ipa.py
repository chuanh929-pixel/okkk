#!/usr/bin/env python3
"""Inject the built PikafishBridge.framework into the supplied Ziga IPA.

The output is intentionally unsigned. Re-sign it with the user's own iOS
sideloading workflow after checking the framework and Mach-O load command.
"""
from __future__ import annotations
import argparse
import os
import re
import shutil
import subprocess
import tempfile
from pathlib import Path

LOAD_PATH = "@rpath/PikafishBridge.framework/PikafishBridge"
MARKER = "/* ASX_PIKAFISH_OVERLAY_INJECTED */"


def run(args: list[str], *, capture: bool = False) -> str:
    p = subprocess.run(args, check=True, text=True,
                       stdout=subprocess.PIPE if capture else None,
                       stderr=subprocess.STDOUT if capture else None)
    return p.stdout or ""


def cryptid_of(binary: Path) -> int | None:
    text = run(["otool", "-l", str(binary)], capture=True)
    lines = text.splitlines()
    for i, line in enumerate(lines):
        if "LC_ENCRYPTION_INFO" in line:
            for row in lines[i + 1:i + 8]:
                m = re.search(r"\bcryptid\s+(\d+)", row)
                if m:
                    return int(m.group(1))
    return None


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("input_ipa", type=Path)
    ap.add_argument("output_ipa", type=Path)
    ap.add_argument("--framework", type=Path, required=True)
    ap.add_argument("--insert-dylib", type=Path, required=True)
    ap.add_argument("--adapter", type=Path, default=Path(__file__).parents[1] / "js/asx_pikafish_native_adapter.js")
    ap.add_argument("--overlay", type=Path, default=Path(__file__).parents[1] / "js/asx_pikafish_overlay.js")
    args = ap.parse_args()
    args.input_ipa = args.input_ipa.resolve()
    args.output_ipa = args.output_ipa.resolve()
    args.framework = args.framework.resolve()
    args.insert_dylib = args.insert_dylib.resolve()
    args.adapter = args.adapter.resolve()
    args.overlay = args.overlay.resolve()

    for path in (args.input_ipa, args.framework, args.insert_dylib, args.adapter, args.overlay):
        if not path.exists():
            raise SystemExit(f"missing input: {path}")
    if not (args.framework / "PikafishBridge").is_file():
        raise SystemExit("framework binary missing")
    if not (args.framework / "pikafish.nnue").is_file():
        raise SystemExit("Pikafish NNUE network missing from framework")

    args.output_ipa.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix="asx-ziga-pika-") as td:
        root = Path(td)
        run(["ditto", "-x", "-k", str(args.input_ipa), str(root)])
        app = root / "Payload" / "Ziga.app"
        executable = app / "Ziga"
        game = app / "src" / "game.js"
        if not executable.is_file() or not game.is_file():
            raise SystemExit("IPA does not match expected Ziga.app layout")
        if cryptid_of(executable) not in (None, 0):
            raise SystemExit("Ziga executable is FairPlay-encrypted (cryptid != 0); this patcher requires a legitimately decrypted app binary")

        js = game.read_text(encoding="utf-8")
        if MARKER in js or "__ASX_PIKA_NATIVE_ADAPTER__" in js:
            raise SystemExit("ASX Pikafish patch already present; refusing duplicate injection")
        js += "\n\n" + args.adapter.read_text(encoding="utf-8")
        js += "\n\n" + MARKER + "\n" + args.overlay.read_text(encoding="utf-8") + "\n"
        game.write_text(js, encoding="utf-8")

        frameworks = app / "Frameworks"
        frameworks.mkdir(parents=True, exist_ok=True)
        dest_framework = frameworks / "PikafishBridge.framework"
        if dest_framework.exists():
            shutil.rmtree(dest_framework)
        shutil.copytree(args.framework, dest_framework, symlinks=True)

        rpaths = run(["otool", "-l", str(executable)], capture=True)
        if "@executable_path/Frameworks" not in rpaths and "@loader_path/Frameworks" not in rpaths:
            run(["install_name_tool", "-add_rpath", "@executable_path/Frameworks", str(executable)])

        run([str(args.insert_dylib), "--all-yes", "--inplace", LOAD_PATH, str(executable)])
        loads = run(["otool", "-L", str(executable)], capture=True)
        if "PikafishBridge.framework/PikafishBridge" not in loads:
            raise SystemExit("Mach-O verification failed: bridge load command not present")

        signature = app / "_CodeSignature"
        if signature.exists():
            shutil.rmtree(signature)
        # Insert-dylib strips the old LC_CODE_SIGNATURE. The IPA must be signed again.
        if args.output_ipa.exists():
            args.output_ipa.unlink()
        cwd = os.getcwd()
        try:
            os.chdir(root)
            items = [x for x in ("Payload", "META-INF") if Path(x).exists()]
            run(["/usr/bin/zip", "-qry", str(args.output_ipa), *items])
        finally:
            os.chdir(cwd)

    run(["unzip", "-t", str(args.output_ipa)])
    print(f"Wrote unsigned IPA: {args.output_ipa}")
    print("Verified: framework present; LC_LOAD_DYLIB present; archive integrity passed")
    print("Not verified: iOS launch, engine startup, NNUE loading, gameplay FEN mapping, or signing")


if __name__ == "__main__":
    main()
