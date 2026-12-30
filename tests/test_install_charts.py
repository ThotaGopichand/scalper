import json
import tempfile
import unittest
from pathlib import Path

import install


class ChartInstallTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        frontend = self.root / "frontend"
        frontend.mkdir()
        self.package = frontend / "package.json"
        self.lock = frontend / "package-lock.json"
        self.vite = frontend / "vite.config.ts"
        self.vite.write_text("export default { plugins: [] }")
        self.backup = self.root / "backup"
        self.patched = []

    def host(self, version, lock_version=3, **extra):
        deps = {"dependencies": {"openalgo-charts": "^2.7.4", **extra}}
        self.package.write_text(json.dumps(deps))
        self.lock.write_text(json.dumps({
            "lockfileVersion": lock_version,
            "packages": {"": deps, "node_modules/openalgo-charts": {"version": version}},
        }))

    def apply(self):
        return install.configure_charts(self.root, self.backup, self.patched)

    def snapshot(self):
        return [p.read_bytes() for p in (self.package, self.lock, self.vite)]

    def test_range_resolving_to_native_version(self):
        self.host("2.7.5")
        before = self.snapshot()
        self.assertEqual(self.apply(), "openalgo-charts")
        self.assertEqual(before[:2], self.snapshot()[:2])

    def test_isolated_install_and_repeat(self):
        self.host("2.7.4")
        before = self.snapshot()
        self.assertEqual(self.apply(), "scalper-charts")
        lock = json.loads(self.lock.read_text())["packages"]
        self.assertEqual(lock["node_modules/openalgo-charts"]["version"], "2.7.4")
        self.assertEqual(lock["node_modules/scalper-charts"]["version"], "2.7.5")
        self.assertEqual(lock[""]["dependencies"], json.loads(self.package.read_text())["dependencies"])
        self.assertIn("/scalper-charts/dist/openalgo-charts.mjs", self.vite.read_text())
        after = self.snapshot()
        self.apply()
        self.assertEqual(after, self.snapshot())
        for path, data in zip((self.package, self.lock, self.vite), before):
            self.assertEqual((self.backup / path.relative_to(self.root)).read_bytes(), data)

    def test_switch_existing_plugin_with_v2_lock(self):
        self.host("2.7.5")
        self.apply()
        self.host("2.7.6", 2)
        self.apply()
        self.assertEqual(self.vite.read_text().count("responsive-chart-labels"), 1)
        self.assertIn("/scalper-charts/dist/", self.vite.read_text())
        self.assertEqual(json.loads(self.lock.read_text())["dependencies"]["scalper-charts"]["version"],
                         install.CHART_SPEC)

    def test_conflict_leaves_host_intact(self):
        self.host("2.7.4", **{"scalper-charts": "1.0.0"})
        before = self.snapshot()
        with self.assertRaisesRegex(SystemExit, "already used"):
            self.apply()
        self.assertEqual(before, self.snapshot())

    def test_unsupported_vite_leaves_host_intact(self):
        self.host("2.7.4")
        self.vite.write_text("export default {}")
        before = self.snapshot()
        with self.assertRaisesRegex(SystemExit, "Unsupported Vite"):
            self.apply()
        self.assertEqual(before, self.snapshot())
