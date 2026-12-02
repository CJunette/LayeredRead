#!/usr/bin/env python3
"""Download portable Node.js 22 LTS (macOS arm64/x64) into .tools/node and install @google/gemini-cli."""
import json
import os
import platform
import shutil
import subprocess
import tarfile
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
TOOLS_DIR = ROOT / ".tools"
NODE_DIR = TOOLS_DIR / "node"


def get_arch() -> str:
    machine = platform.machine().lower()
    if machine in ("arm64", "aarch64"):
        return "arm64"
    return "x64"


def ensure_node() -> Path:
    node_bin = NODE_DIR / "bin" / "node"
    if node_bin.exists():
        print(f"Portable Node already installed: {node_bin}")
        return node_bin

    TOOLS_DIR.mkdir(parents=True, exist_ok=True)
    arch = get_arch()
    print("Fetching Node.js release index...")
    with urllib.request.urlopen("https://nodejs.org/dist/index.json", timeout=30) as resp:
        releases = json.loads(resp.read().decode("utf-8"))

    # Pick latest Node 22.x LTS for rock-solid compatibility with Vite + Gemini CLI
    target = None
    for rel in releases:
        ver = rel.get("version", "")
        if ver.startswith("v22.") and rel.get("lts"):
            target = ver
            break
    if not target:
        target = releases[0]["version"]

    tar_name = f"node-{target}-darwin-{arch}.tar.gz"
    url = f"https://nodejs.org/dist/{target}/{tar_name}"
    tar_path = TOOLS_DIR / tar_name

    print(f"Downloading {url} ...")
    urllib.request.urlretrieve(url, tar_path)

    print("Extracting Node.js...")
    with tarfile.open(tar_path, "r:gz") as tf:
        tf.extractall(TOOLS_DIR)

    extracted = TOOLS_DIR / f"node-{target}-darwin-{arch}"
    if NODE_DIR.exists():
        shutil.rmtree(NODE_DIR)
    extracted.rename(NODE_DIR)
    tar_path.unlink(missing_ok=True)
    print(f"Installed Node.js {target} at {NODE_DIR}")
    return node_bin


def ensure_gemini_cli() -> Path:
    gemini_bin = NODE_DIR / "bin" / "gemini"
    npm_bin = NODE_DIR / "bin" / "npm"
    env = os.environ.copy()
    env["PATH"] = f"{NODE_DIR / 'bin'}:{env.get('PATH', '')}"

    if gemini_bin.exists():
        print(f"Gemini CLI already installed: {gemini_bin}")
    else:
        print("Installing @google/gemini-cli into portable Node...")
        subprocess.run(
            [str(npm_bin), "install", "-g", "@google/gemini-cli"],
            check=True,
            env=env,
        )
    res = subprocess.run([str(gemini_bin), "--version"], capture_output=True, text=True, env=env)
    print("Gemini CLI version:", (res.stdout or res.stderr).strip())
    return gemini_bin


if __name__ == "__main__":
    ensure_node()
    ensure_gemini_cli()
