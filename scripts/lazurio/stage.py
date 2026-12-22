"""Populate the Linux archive from a frozen pnpm installation, without a second resolution."""
import json
import os
import shutil
import subprocess
from pathlib import Path

import yaml

root = Path(__file__).resolve().parents[2]
_, lock = yaml.safe_load_all((root / "pnpm-lock.yaml").read_text())
server = lock["importers"]["apps/server"]["dependencies"]
installed = root / "node_modules/.pnpm/node_modules"
selected = {}


def stage(name, version, modules):
    key = f"{name}@{version}"
    plain = version.split("(")[0]
    package = lock["packages"][f"{name}@{plain}"]
    for field, value in (("os", "linux"), ("cpu", "x64"), ("libc", "glibc")):
        if field in package and value not in package[field]:
            return
    # Flatten only an unambiguous graph. A future conflict needs explicit nesting.
    if name in selected:
        if selected[name] != key:
            raise ValueError(f"Conflicting runtime packages: {selected[name]} and {key}")
        return
    source = modules / name
    if not source.exists():
        source = installed / name
    source = source.resolve(strict=True)
    manifest = json.loads((source / "package.json").read_text())
    if (manifest["name"], manifest["version"]) != (name, plain):
        raise ValueError(f"Expected {key} at {source}")
    selected[name] = key
    shutil.copytree(source, Path("node_modules") / name, symlinks=True,
                    ignore=shutil.ignore_patterns("node_modules"))
    siblings = source.parents[len(Path(name).parts) - 1]
    snapshot = lock["snapshots"][key]
    for group in ("dependencies", "optionalDependencies"):
        for child, resolved in snapshot.get(group, {}).items():
            stage(child, resolved, siblings)


# The archive script also requests the exact platform package for fff.
for name, spec in json.loads(Path("package.json").read_text())["dependencies"].items():
    if name == "@cursor/sdk":
        continue
    stage(name, server.get(name, {}).get("version", spec), root / "apps/server/node_modules")

shutil.copyfile(root / "LICENSE", "LICENSE")
shutil.copyfile(root / "TRADEMARK.md", "TRADEMARK.md")
shutil.copyfile(os.environ["NODE_LICENSE"], "LICENSE.node")
Path("NOTICE").write_text(
    "Lazurio Chat (Beta) is an unofficial fork based on the T3 Code source code.\n"
    "T3 Tools, Inc. does not maintain or endorse it.\n"
    "Source: https://github.com/Lazurio/lazurio-chat\n"
    "Lazurio icons © 2026 HumanAndMachine s.r.o.\n"
    "https://github.com/HumanAndMachines/Lazurio/blob/15d61b991f11f9c8778848244e9c1b9e8d979093/LICENSE.md\n"
    "See LICENSE, LICENSE.node, client/third-party-licenses.json and component notices.\n"
)
metadata = subprocess.check_output([
    "cargo", "metadata", "--locked", "--offline", "--format-version", "1",
    "--filter-platform", "x86_64-unknown-linux-gnu",
    "--manifest-path", root / "native/resource-monitor/Cargo.toml",
])
for crate in json.loads(metadata)["packages"]:
    if crate["source"] is None:
        continue
    notices = list(Path(crate["manifest_path"]).parent.glob("LICENSE*"))
    if not notices:
        raise ValueError(f"Missing license for {crate['name']}")
    dest = Path("resource-monitor/licenses") / f"{crate['name']}-{crate['version']}"
    dest.mkdir(parents=True)
    for notice in notices:
        shutil.copy(notice, dest)
