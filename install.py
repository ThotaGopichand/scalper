#!/usr/bin/env python3
"""OpenAlgo Scalper Edition — clean overlay installer / uninstaller.

Installs all Scalper backend modules, frontend pages/components/hooks/libs,
PWA manifest, and surgical route/type patches onto an existing OpenAlgo
directory (or bootstraps a fresh OpenAlgo clone with --bootstrap) without
clobbering unrelated upstream routes or files.
"""

from __future__ import annotations

import argparse
import json
import os
import re
import shutil
import subprocess
import sys
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent
OVERLAY_ROOT = REPO_ROOT / "overlay"
UPSTREAM_OPENALGO = "https://github.com/marketcalls/openalgo.git"
BACKUP_DIRNAME = ".scalper_backup"
MANIFEST_FILE = "installed_files.json"


def _copy_file_with_backup(src: Path, dst: Path, backup_root: Path, rel: str, recorded: list[str]) -> None:
    dst.parent.mkdir(parents=True, exist_ok=True)
    if rel not in recorded:
        if dst.exists():
            bak = backup_root / rel
            bak.parent.mkdir(parents=True, exist_ok=True)
            if not bak.exists():
                shutil.copy2(dst, bak)
        recorded.append(rel)
    shutil.copy2(src, dst)


def _backup_patch_target(dst: Path, backup_root: Path, rel: str, patched: list[str]) -> None:
    if rel not in patched and dst.exists():
        bak = backup_root / rel
        bak.parent.mkdir(parents=True, exist_ok=True)
        if not bak.exists():
            shutil.copy2(dst, bak)
        patched.append(rel)


def patch_order_event_refresh(openalgo: Path, backup_root: Path, patched: list[str]) -> None:
    rel = "frontend/src/hooks/useOrderEventRefresh.ts"
    target = openalgo / rel
    if not target.exists():
        print(f"WARN: skipped missing {rel}")
        return
    text = target.read_text(encoding="utf-8")
    if "scalping_risk_lock_update" in text:
        return
    _backup_patch_target(target, backup_root, rel, patched)

    addition = ""
    if "scalping_index_trigger_update" not in text:
        addition += "\n  // Pushed when an index spot trigger fires/clears on the server.\n  | 'scalping_index_trigger_update'"
    if "scalping_index_entry_update" not in text:
        addition += "\n  // Pushed when a spot auto-entry trigger executes/clears on the server.\n  | 'scalping_index_entry_update'"
    if "scalping_risk_lock_update" not in text:
        addition += "\n  // Pushed when daily risk guard locks or updates.\n  | 'scalping_risk_lock_update'"

    if "| 'scalping_index_entry_update'" in text:
        updated = text.replace(
            "| 'scalping_index_entry_update'", f"| 'scalping_index_entry_update'{addition}", 1
        )
    elif "| 'scalping_sl_update'" in text:
        updated = text.replace("| 'scalping_sl_update'", f"| 'scalping_sl_update'{addition}", 1)
    elif "| 'modify_order_event'" in text:
        updated = text.replace("| 'modify_order_event'", f"| 'modify_order_event'{addition}", 1)
    else:
        raise RuntimeError(f"Could not locate OrderEventType union in {target}")

    target.write_text(updated, encoding="utf-8")
    print(f"Patched {rel}")


def patch_index_html(openalgo: Path, backup_root: Path, patched: list[str]) -> None:
    rel = "frontend/index.html"
    target = openalgo / rel
    if not target.exists():
        print(f"WARN: skipped missing {rel}")
        return
    text = target.read_text(encoding="utf-8")
    if 'href="/m.webmanifest"' in text:
        return
    _backup_patch_target(target, backup_root, rel, patched)

    pwa_block = (
        '    <link rel="manifest" href="/m.webmanifest" />\n'
        '    <meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover" />\n'
        '    <meta name="mobile-web-app-capable" content="yes" />\n'
        '    <meta name="apple-mobile-web-app-capable" content="yes" />\n'
        '    <meta name="apple-mobile-web-app-status-bar-style" content="black-translucent" />'
    )
    vp_pattern = re.compile(r'^[ \t]*<meta\s+name="viewport"[^>]*>\s*$', re.MULTILINE)
    if vp_pattern.search(text):
        updated = vp_pattern.sub(pwa_block, text, count=1)
    else:
        updated = text.replace("</head>", f"{pwa_block}\n  </head>", 1)

    updated = re.sub(
        r'(<meta\s+name="theme-color"\s+content=")[^"]+(")',
        r"\g<1>#10141A\g<2>",
        updated,
        count=1,
    )
    target.write_text(updated, encoding="utf-8")
    print(f"Patched {rel}")


def patch_app_tsx(openalgo: Path, backup_root: Path, patched: list[str]) -> None:
    rel = "frontend/src/App.tsx"
    target = openalgo / rel
    if not target.exists():
        print(f"WARN: skipped missing {rel}")
        return
    text = target.read_text(encoding="utf-8")
    orig = text

    if "MobileScalping" not in text:
        anchor = "const Scalping = lazy(() => import('@/pages/Scalping'))"
        if anchor in text:
            text = text.replace(
                anchor,
                f"{anchor}\nconst MobileScalping = lazy(() => import('@/pages/MobileScalping'))",
                1,
            )
        else:
            # Older upstream OpenAlgo without /scalping lazy import yet
            m = re.search(r"^(const \w+ = lazy\([^\n]+\)\n)", text, flags=re.MULTILINE)
            if not m:
                raise RuntimeError(f"Could not find lazy import section in {target}")
            ins = (
                "const Scalping = lazy(() => import('@/pages/Scalping'))\n"
                "const MobileScalping = lazy(() => import('@/pages/MobileScalping'))\n"
            )
            text = text[: m.start()] + ins + text[m.start() :]

    # Remove old /scalping route from centered Layout if present so FullWidthLayout owns both
    text = re.sub(
        r'^[ \t]*<Route\s+path="/scalping"\s+element=\{<Scalping\s*/>\}\s*/>\s*\n',
        "",
        text,
        flags=re.MULTILINE,
    )

    full_width_anchor = "<Route element={<FullWidthLayout />}>"
    if full_width_anchor in text:
        idx = text.index(full_width_anchor) + len(full_width_anchor)
        snippet_after = text[idx : idx + 300]
        inserts = []
        if 'path="/scalping"' not in text:
            inserts.append('                <Route path="/scalping" element={<Scalping />} />')
        if 'path="/m"' not in snippet_after and 'path="/m"' not in text:
            inserts.append('                <Route path="/m" element={<MobileScalping />} />')
        if inserts:
            text = text[:idx] + "\n" + "\n".join(inserts) + text[idx:]
    else:
        raise RuntimeError(f"Could not find FullWidthLayout route block in {target}")

    if text != orig:
        _backup_patch_target(target, backup_root, rel, patched)
        target.write_text(text, encoding="utf-8")
        print(f"Patched {rel}")


def check_openalgo_root(openalgo: Path) -> None:
    required = [openalgo / "app.py", openalgo / "frontend" / "package.json"]
    missing = [str(p) for p in required if not p.exists()]
    if missing:
        raise SystemExit(
            f"Error: {openalgo} does not look like an OpenAlgo directory (missing {', '.join(missing)})."
        )
    app_txt = (openalgo / "app.py").read_text(encoding="utf-8", errors="ignore")
    if "scalping_bp" not in app_txt or "start_scalping_risk_monitor" not in app_txt:
        raise SystemExit(
            "Unsupported: app.py in this OpenAlgo checkout does not register scalping_bp / "
            "start_scalping_risk_monitor. Please update OpenAlgo to a version with Scalping core hooks."
        )
    for rel in ("frontend/vite.config.ts", "frontend/package-lock.json", "frontend/src/App.tsx"):
        if not (openalgo / rel).is_file():
            raise SystemExit(f"Missing {rel}. Use a complete npm-based OpenAlgo checkout or --bootstrap.")


CHART_ALIAS = "scalper-charts"
CHART_SPEC = "npm:openalgo-charts@2.7.5"
# Generated by npm install --package-lock-only --save-exact scalper-charts@npm:openalgo-charts@2.7.5.
# The renderer has no transitive dependencies. Merge only its entry to avoid re-resolving OpenAlgo.
CHART_LOCK = {
    "name": "openalgo-charts",
    "version": "2.7.5",
    "resolved": "https://registry.npmjs.org/openalgo-charts/-/openalgo-charts-2.7.5.tgz",
    "integrity": "sha512-ncgxm9YEvzda1qm5Cbmtttn+xT53SGT/c485XK8YKUMLhflSQ0fVTvgom95UxEQDlY6xPsAvei03bFkVpVwj9g==",
    "license": "Apache-2.0",
    "engines": {
        "node": ">=20"
    }
}


def configure_charts(openalgo: Path, backup_root: Path, patched: list[str]) -> str:
    package_path = openalgo / "frontend/package.json"
    lock_path = openalgo / "frontend/package-lock.json"
    package = json.loads(package_path.read_text(encoding="utf-8-sig"))
    lock = json.loads(lock_path.read_text(encoding="utf-8-sig"))
    packages = lock.get("packages", {})
    if lock.get("lockfileVersion") not in (2, 3) or "" not in packages:
        raise SystemExit("Expected an npm v2 or v3 lockfile. Restore frontend/package-lock.json or use --bootstrap.")
    deps = {**package.get("dependencies", {}), **package.get("devDependencies", {})}
    version = packages.get("node_modules/openalgo-charts", {}).get("version")
    if deps.get("openalgo-charts") and version == CHART_LOCK["version"]:
        patch_charts(openalgo, backup_root, patched, "openalgo-charts")
        return "openalgo-charts"

    alias_path = "node_modules/" + CHART_ALIAS
    if (deps.get(CHART_ALIAS, CHART_SPEC) != CHART_SPEC or
            packages.get(alias_path, {}).get("integrity", CHART_LOCK["integrity"]) != CHART_LOCK["integrity"]):
        raise SystemExit(f"{CHART_ALIAS} is already used by another dependency. No overlay files installed.")
    patch_charts(openalgo, backup_root, patched, CHART_ALIAS)
    print(f"OpenAlgo chart version: {version or 'absent'}. Using {CHART_SPEC} for Scalper only.")
    package.setdefault("dependencies", {})[CHART_ALIAS] = CHART_SPEC
    packages[""].setdefault("dependencies", {})[CHART_ALIAS] = CHART_SPEC
    packages[alias_path] = CHART_LOCK
    if lock["lockfileVersion"] == 2:
        lock.setdefault("dependencies", {})[CHART_ALIAS] = {
            "version": CHART_SPEC, "resolved": CHART_LOCK["resolved"], "integrity": CHART_LOCK["integrity"]
        }
    for path, data in ((package_path, package), (lock_path, lock)):
        if json.loads(path.read_text(encoding="utf-8-sig")) != data:
            _backup_patch_target(path, backup_root, path.relative_to(openalgo).as_posix(), patched)
            path.write_text(json.dumps(data, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    return CHART_ALIAS


CHART_PLUGIN = """    {
      name: 'responsive-chart-labels',
      enforce: 'pre',
      transform(code, id) {
        if (!id.endsWith('/openalgo-charts/dist/openalgo-charts.mjs')) return
        // The pinned renderer reserves 28px for two lines regardless of font.
        const tag = 'b=ui(n,p);'
        const tick = 'e.fillText(t.text,t.x,u+4*r)'
        if (!code.includes(tag) || !code.includes(tick)) {
          this.error('Review chart label sizing after openalgo-charts upgrade')
        }
        return code.replace(tag,
          'b=Math.max(ui(n,p),Math.ceil(parseFloat(f.match(/[0-9.]+px/)?.[0]||0)*(p?2.4:1.3)));'
        ).replace(tick,
          'e.fillText(t.text,Math.max(t.half,Math.min(s.plotWidth*r-t.half,t.x)),u+4*r)'
        )
      },
    },
"""


def chart_plugin(renderer: str) -> str:
    # npm aliases rename the directory, but the bundle filename stays unchanged.
    return CHART_PLUGIN.replace("/openalgo-charts/dist/", f"/{renderer}/dist/").rstrip()


def patch_charts(openalgo, backup_root, patched, renderer):
    rel = "frontend/vite.config.ts"
    target = openalgo / rel
    text = target.read_text(encoding="utf-8")
    original = text
    plugin = chart_plugin(renderer)
    if "responsive-chart-labels" in text:
        for name in ("openalgo-charts", CHART_ALIAS):
            previous = chart_plugin(name)
            if previous in text:
                text = text.replace(previous, plugin, 1)
                break
        else:
            raise SystemExit("Custom responsive-chart-labels plugin found. Restore the original Vite config.")
    elif "plugins: [" in text:
        text = text.replace("plugins: [", "plugins: [\n" + plugin, 1)
    else:
        raise SystemExit("Unsupported Vite config. Expected a plugins array.")
    if "optimizeDeps:" not in text:
        text = text.replace("plugins: [", f"optimizeDeps: {{ exclude: ['{renderer}'] }},\n  plugins: [", 1)
    elif "exclude: [" in text and f"'{renderer}'" not in text:
        text = text.replace("exclude: [", f"exclude: ['{renderer}', ", 1)
    if text == original:
        return
    _backup_patch_target(target, backup_root, rel, patched)
    target.write_text(text, encoding="utf-8")


OPENALGO_REV = "d043002c976089f16d903448eb170219d27e2c14"


def bootstrap_openalgo(dest: Path) -> None:
    if dest.exists() and any(dest.iterdir()):
        raise SystemExit(f"Bootstrap target already exists and is non-empty: {dest}")
    print(f"Cloning OpenAlgo into {dest} ...")
    subprocess.run(["git", "init", str(dest)], check=True)
    def git(*args):
        subprocess.run(["git", *args], cwd=dest, check=True)
    git("remote", "add", "origin", UPSTREAM_OPENALGO)
    git("fetch", "--depth=1", "origin", OPENALGO_REV)
    git("checkout", "-b", "scalper-base", "FETCH_HEAD")


def compile_backend(openalgo: Path, py_exe: str) -> None:
    targets = [
        "blueprints/scalping.py",
        "database/scalping_db.py",
        "services/scalping_review.py",
        "services/scalping_risk_guard.py",
        "services/scalping_risk_monitor_service.py",
    ]
    print("Compiling Python scalper modules ...")
    subprocess.run([py_exe, "-m", "py_compile", *targets], cwd=str(openalgo), check=True)


def build_frontend(openalgo: Path) -> None:
    fe_dir = openalgo / "frontend"
    npm = shutil.which("npm")
    if not npm:
        raise SystemExit("Error: npm not found on PATH; run build manually in frontend/ or omit --build.")
    subprocess.run([npm, "ci", "--no-audit", "--no-fund"], cwd=str(fe_dir), check=True)
    print("Building frontend production bundle (npm run build) ...")
    subprocess.run([npm, "run", "build"], cwd=str(fe_dir), check=True)


def install(openalgo: Path, do_build: bool, py_exe: str) -> None:
    openalgo = openalgo.resolve()
    check_openalgo_root(openalgo)
    backup_root = openalgo / BACKUP_DIRNAME
    backup_root.mkdir(parents=True, exist_ok=True)
    manifest_path = backup_root / MANIFEST_FILE
    manifest = {"copied": [], "patched": []}
    if manifest_path.exists():
        manifest = json.loads(manifest_path.read_text(encoding="utf-8"))

    copied: list[str] = list(manifest.get("copied", []))
    patched: list[str] = list(manifest.get("patched", []))

    renderer = configure_charts(openalgo, backup_root, patched)
    current_overlay_rels: set[str] = set()
    for src in sorted(OVERLAY_ROOT.rglob("*")):
        if not src.is_file() or "__pycache__" in src.parts or src.suffix not in {".py", ".tsx", ".ts", ".jsx", ".css", ".webmanifest"}:
            continue
        rel = src.relative_to(OVERLAY_ROOT).as_posix()
        current_overlay_rels.add(rel)
        dest = openalgo / rel
        _copy_file_with_backup(src, dest, backup_root, rel, copied)
        if renderer == CHART_ALIAS and src.suffix in {".ts", ".tsx", ".jsx"}:
            code = src.read_text(encoding="utf-8")
            updated = re.sub(r"""(['"])openalgo-charts(?=['"/])""", rf"\1{renderer}", code)
            if updated != code:
                dest.write_text(updated, encoding="utf-8")

    # Remove overlay files deleted in newer releases cleanly (restoring backups if any)
    removed_count = 0
    for old_rel in list(copied):
        if old_rel not in current_overlay_rels:
            target = openalgo / old_rel
            bak = backup_root / old_rel
            if bak.exists():
                target.parent.mkdir(parents=True, exist_ok=True)
                shutil.copy2(bak, target)
                bak.unlink()
            elif target.exists():
                target.unlink()
            copied.remove(old_rel)
            removed_count += 1
    if removed_count:
        print(f"Removed {removed_count} obsolete scalper overlay file(s).")
    print(f"Installed {len(copied)} scalper overlay files into {openalgo}")

    patch_order_event_refresh(openalgo, backup_root, patched)
    patch_index_html(openalgo, backup_root, patched)
    patch_app_tsx(openalgo, backup_root, patched)

    manifest_path.write_text(
        json.dumps({"copied": copied, "patched": patched}, indent=2),
        encoding="utf-8",
    )

    compile_backend(openalgo, py_exe)
    if do_build:
        build_frontend(openalgo)

    print("\nScalper installed cleanly!")
    print("Next steps:")
    if not do_build:
        print(f"  1. cd {openalgo / 'frontend'} && npm ci && npm run build")
    print(f"  - Start OpenAlgo backend: cd {openalgo} && {Path(py_exe).name} app.py")
    print("  - Desktop Scalper: http://localhost:5000/scalping")
    print("  - Mobile Scalper:  http://localhost:5000/m")


def uninstall(openalgo: Path) -> None:
    openalgo = openalgo.resolve()
    backup_root = openalgo / BACKUP_DIRNAME
    manifest_path = backup_root / MANIFEST_FILE
    if not manifest_path.exists():
        raise SystemExit(f"No {BACKUP_DIRNAME}/{MANIFEST_FILE} found in {openalgo}")
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    for rel in [*manifest.get("patched", []), *manifest.get("copied", [])]:
        target = openalgo / rel
        bak = backup_root / rel
        if bak.exists():
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(bak, target)
            print(f"Restored {rel}")
        elif target.exists():
            target.unlink()
            print(f"Removed {rel}")
    shutil.rmtree(backup_root)
    print("Scalper overlay uninstalled and previous files restored cleanly.")


def main() -> int:
    parser = argparse.ArgumentParser(description="Install or uninstall OpenAlgo Scalper Edition")
    group = parser.add_mutually_exclusive_group(required=True)
    group.add_argument("--openalgo", type=Path, help="Path to an existing OpenAlgo directory")
    group.add_argument("--bootstrap", type=Path, help="Clone OpenAlgo into this new folder and install Scalper")
    parser.add_argument("--build", action="store_true", help="Run npm ci + npm run build in frontend/")
    parser.add_argument("--python", default=sys.executable, help="Python executable for py_compile verification")
    parser.add_argument("--uninstall", action="store_true", help="Restore backup from .scalper_backup/")
    args = parser.parse_args()

    if args.bootstrap:
        if args.uninstall:
            raise SystemExit("--uninstall cannot be combined with --bootstrap")
        bootstrap_openalgo(args.bootstrap)
        install(args.bootstrap, args.build, args.python)
    elif args.uninstall:
        uninstall(args.openalgo)
    else:
        install(args.openalgo, args.build, args.python)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
