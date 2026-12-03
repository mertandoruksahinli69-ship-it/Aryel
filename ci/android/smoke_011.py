#!/usr/bin/env python3
"""Device smoke for Aryel Android 0.1.1: direct home search, then on-site Dynamic Island."""
import argparse
from pathlib import Path
import re
import shlex
import subprocess
import time
import xml.etree.ElementTree as ET

CONTROLS = [
    ("Oynatılan medya", "Oynatılan medya", "Açık sekmelerde medya yok"),
    ("Açık sekmeler", "Açık sekmeler", "+ Yeni sekme"),
    ("Ana menü", "Ana menü", "Yenile"),
    ("Şifreler", "Şifreler ve otomatik doldurma", "Otomatik doldurma ayarları"),
    ("Diğer seçenekler", "Daha fazla", "Yer imleri"),
]


class Smoke:
    def __init__(self, args):
        self.args = args
        self.prefix = [args.adb] + (["-s", args.serial] if args.serial else [])
        self.artifacts = Path(args.artifacts)
        self.artifacts.mkdir(parents=True, exist_ok=True)

    def adb(self, *cmd, timeout=35):
        return subprocess.check_output(self.prefix + list(cmd), stderr=subprocess.STDOUT, timeout=timeout)

    def hierarchy(self, tap=None):
        before_dump = "" if tap is None else "input tap %d %d; sleep 0.35; " % self.location(tap)
        for _ in range(3 if tap is None else 1):
            raw = self.adb(
                "shell",
                before_dump + "rm -f /sdcard/aryel-smoke.xml; "
                "uiautomator dump --compressed /sdcard/aryel-smoke.xml >/dev/null; "
                "if test -s /sdcard/aryel-smoke.xml; then cat /sdcard/aryel-smoke.xml; fi",
                timeout=15,
            )
            start = raw.find(b"<?xml")
            if start >= 0:
                xml = raw[start:]
                (self.artifacts / "last-hierarchy.xml").write_bytes(xml)
                return list(ET.fromstring(xml).iter("node"))
            (self.artifacts / "hierarchy-error.txt").write_bytes(raw)
        if tap is None:
            raise AssertionError(f"Emulator did not return a UI hierarchy: {raw.decode(errors='replace').strip()}")
        return []

    def capture_expanded_island(self, collapsed, label):
        for _ in range(3):
            start = time.monotonic()
            opened = self.hierarchy(tap=self.require(collapsed, self.args.expand))
            if self.find(opened, label) is not None:
                return start, opened
            time.sleep(max(0, 3.35 - (time.monotonic() - start)))
            collapsed = self.hierarchy()
        raise AssertionError(f"Opening the Island did not expose {label!r}; found {self.labels(opened)!r}")

    @staticmethod
    def find(nodes, label):
        expected = label.casefold()
        matches = [node for node in nodes if any(
            expected == node.get(k, "").casefold() for k in ("text", "content-desc")
        )]
        return next((node for node in matches if node.get("clickable") == "true"), matches[0] if matches else None)

    def labels(self, nodes):
        return sorted({v for n in nodes for k in ("text", "content-desc") if (v := n.get(k))})

    def location(self, node):
        bounds = [int(t) for t in re.findall(r"\d+", node.get("bounds", ""))]
        assert len(bounds) == 4 and bounds[2] > bounds[0] and bounds[3] > bounds[1], bounds
        return (bounds[0] + bounds[2]) // 2, (bounds[1] + bounds[3]) // 2

    def tap_node(self, node):
        self.adb("shell", "input", "tap", *(str(t) for t in self.location(node)))

    def expand_and_tap(self, bubble, button):
        x, y = self.location(bubble)
        tx, ty = self.location(button)
        self.adb("shell", f"input tap {x} {y}; sleep 0.48; input tap {tx} {ty}")

    def require(self, nodes, label):
        node = self.find(nodes, label)
        if node is None:
            raise AssertionError(f"Expected {label!r}; found {self.labels(nodes)!r}")
        return node

    def screenshot(self, name):
        (self.artifacts / f"{name}.png").write_bytes(self.adb("exec-out", "screencap", "-p"))

    def cold_launch(self):
        self.adb("shell", "am", "force-stop", self.args.package)
        result = self.adb("shell", "am", "start", "-W", "-n", self.args.activity).decode()
        assert "Status: ok" in result, result
        initial = self.hierarchy()
        if any("Aryel paketi indirip doğrular" in label for label in self.labels(initial)):
            later = self.find(initial, "ŞIMDI DEĞIL")
            if later is None:
                later = self.require(initial, "Şimdi değil")
            self.tap_node(later)
            initial = self.hierarchy()
        return initial

    def assert_home(self, nodes):
        buttons = ("Açık sekmeler", "Yer imlerini aç") if self.find(nodes, "Hızlı bağlantılar") is not None else ("Sekmeler", "Yer imleri")
        for label in ("Ara veya adres gir", "Adresi aç veya ara", "Menü", *buttons):
            self.require(nodes, label)
        assert self.find(nodes, self.args.expand) is None, "The island must be hidden on the home screen"
        self.screenshot("home")

    def test_home_shortcuts(self, initial):
        if self.find(initial, "Hızlı bağlantılar") is not None:
            self.require(initial, "Araçlar")
            self.require(initial, "Yer imleri")
            print("PASS home shows shortcuts, bookmarks, and tools")
            return initial
        for label, heading in (("Sekmeler", "Açık sekmeler"), ("Yer imleri", "Yer imleri"), ("Menü", "Ana menü")):
            self.tap_node(self.require(initial, label))
            panel = self.hierarchy()
            self.require(panel, heading)
            self.tap_node(self.require(panel, "Paneli kapat"))
            initial = self.hierarchy()
        print("PASS home opens Tabs, Bookmarks, and Menu directly")
        return initial

    def navigate(self, initial):
        self.tap_node(self.require(initial, "Ara veya adres gir"))
        self.adb("shell", f"input text {shlex.quote(self.args.url)}")
        self.adb("shell", "input", "keyevent", "KEYCODE_ENTER")
        typing = self.hierarchy()
        if self.find(typing, self.args.expand) is None:
            submit = self.find(typing, "Adresi aç veya ara")
            if submit is not None:
                self.tap_node(submit)
        deadline = time.monotonic() + 30
        last = []
        while time.monotonic() < deadline:
            last = self.hierarchy()
            if self.find(last, self.args.page_label) is not None and self.find(last, self.args.expand) is not None:
                self.screenshot("site-collapsed")
                print("PASS home search loads HTTPS page and only then reveals the collapsed Island")
                return last
            if any("ERR_" in x for x in self.labels(last)):
                break
        raise AssertionError(f"Expected rendered HTTPS content {self.args.page_label!r} and collapsed Island; found {self.labels(last)!r}")

    def run(self):
        # Use a disposable emulator/device profile. Default invocation preserves app data.
        install = self.adb("install", "-r", str(Path(self.args.apk).resolve()), timeout=100).decode()
        assert "Success" in install, install
        print("PASS APK installs")
        if self.args.reset_data:
            reset = self.adb("shell", "pm", "clear", self.args.package).decode()
            assert "Success" in reset, reset
        initial = self.cold_launch()
        self.assert_home(initial)
        print("PASS home contains direct search and hides the Island")
        initial = self.test_home_shortcuts(initial)
        site = self.navigate(initial)

        start, opened = self.capture_expanded_island(site, self.args.control[0][0])
        for label, _, _ in self.args.control:
            self.require(opened, label)
        self.screenshot("site-expanded")
        print("PASS expanded Island exposes the five controls")
        time.sleep(max(0, 3.35 - (time.monotonic() - start)))
        closed = self.hierarchy()
        self.require(closed, self.args.expand)
        for label, _, _ in self.args.control:
            assert self.find(closed, label) is None, f"Island did not collapse; still shows {label!r}"
        print("PASS inactivity collapses the Island")

        for label, heading, item in self.args.control:
            self.expand_and_tap(self.require(closed, self.args.expand), self.require(opened, label))
            panel = self.hierarchy()
            self.require(panel, heading)
            if label != "Şifreler" or self.find(panel, "Otomatik doldurma açık") is None:
                self.require(panel, item)
            self.tap_node(self.require(panel, "Paneli kapat"))
            closed = self.hierarchy()
            print(f"PASS {label} opens {heading}")

        self.expand_and_tap(self.require(closed, self.args.expand), self.require(opened, "Ana menü"))
        self.tap_node(self.require(self.hierarchy(), "Ana sayfa"))
        self.assert_home(self.hierarchy())
        print("PASS returning home hides the Island again")
        print("All Android preview device smoke tests passed")


def parse():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("apk")
    p.add_argument("--adb", default="adb")
    p.add_argument("--serial")
    p.add_argument("--url", default="https://example.com", help="HTTPS fixture to open from home")
    p.add_argument("--page-label", default="Example Domain", help="Accessible text expected in the fixture")
    p.add_argument("--reset-data", action="store_true", help="Clear Aryel data (only for disposable test emulators/devices)")
    p.add_argument("--package", default="app.aryel.browser")
    p.add_argument("--activity", default="app.aryel.browser/.MainActivity")
    p.add_argument("--artifacts", default="tests/out")
    p.add_argument("--expand", default="Dinamik Ada’yı aç", help="Content description of collapsed island")
    p.add_argument("--control", nargs=3, metavar=("BUTTON_LABEL", "PANEL_HEADING", "PANEL_ITEM"), action="append")
    args = p.parse_args()
    if not re.fullmatch(r"https://[a-zA-Z0-9.-]+(?::[0-9]+)?(?:/[a-zA-Z0-9._~/-]*)?", args.url):
        p.error("--url must be an ordinary HTTPS fixture URL with no query or fragment")
    args.control = args.control or CONTROLS
    if len(args.control) != 5:
        p.error("five --control label/heading/item triplets are required")
    return args


if __name__ == "__main__":
    smoke = Smoke(parse())
    try:
        smoke.run()
    except Exception:
        try:
            smoke.screenshot("failure")
        except Exception:
            pass
        raise
