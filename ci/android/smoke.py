#!/usr/bin/env python3
"""Install one Aryel APK and verify the main controls on a connected test device."""
import argparse
from pathlib import Path
import re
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

    def hierarchy(self):
        raw = self.adb(
            "shell",
            "uiautomator dump /sdcard/aryel-smoke.xml >/dev/null && cat /sdcard/aryel-smoke.xml",
            timeout=15,
        )
        (self.artifacts / "last-hierarchy.xml").write_bytes(raw)
        xml = raw[raw.index(b"<?xml"):]
        return list(ET.fromstring(xml).iter("node"))

    @staticmethod
    def find(nodes, label):
        expected = label.casefold()
        return next((node for node in nodes if any(
            expected == node.get(k, "").casefold() for k in ("text", "content-desc")
        )), None)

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
        return self.hierarchy()

    def try_website(self, nodes):
        initial = self.cold_launch()
        target = self.find(nodes, "Ara veya adres gir")
        if target is None:
            target = next((node for node in nodes if node.get("content-desc", "").startswith("Adres: ")), None)
        if target is None:
            raise AssertionError(f"Address field missing: {self.labels(nodes)!r}")
        self.expand_and_tap(self.require(initial, self.args.expand), target)
        self.require(self.hierarchy(), "Adres ve arama")
        self.adb("shell", "input", "text", "https://example.com")
        self.adb("shell", "input", "keyevent", "KEYCODE_ENTER")
        deadline = time.monotonic() + 18
        while time.monotonic() < deadline:
            nodes = self.hierarchy()
            if self.find(nodes, "Example Domain") is not None:
                self.screenshot("website")
                print("PASS HTTPS navigation rendered Example Domain")
                return
            if any("ERR_" in x for x in self.labels(nodes)):
                break
        self.screenshot("website-unverified")
        print("UNVERIFIED HTTPS navigation: example.com content was not visible (check emulator network and last hierarchy)")

    def run(self):
        # Use a disposable emulator or device profile: install -r may replace an
        # existing build, but does not wipe the app's stored data.
        install = self.adb("install", "-r", str(Path(self.args.apk).resolve()), timeout=100).decode()
        assert "Success" in install, install
        print("PASS APK installs")
        initial = self.cold_launch()
        self.require(initial, self.args.expand)
        self.screenshot("collapsed")
        print("PASS launch and collapsed island")
        self.tap_node(self.require(initial, self.args.expand))
        opened = self.hierarchy()
        for label, heading, item in self.args.control:
            self.require(opened, label)
        self.screenshot("expanded")
        print("PASS island expands and all five accessible controls are present")
        time.sleep(3.3)
        closed = self.hierarchy()
        self.require(closed, self.args.expand)
        for label, _, _ in self.args.control:
            assert self.find(closed, label) is None, f"Island did not collapse; still shows {label!r}"
        print("PASS inactivity collapses the island")
        for label, heading, item in self.args.control:
            initial = self.cold_launch()
            self.expand_and_tap(self.require(initial, self.args.expand), self.require(opened, label))
            panel = self.hierarchy()
            self.require(panel, heading)
            if label != "Şifreler" or self.find(panel, "Otomatik doldurma açık") is None:
                self.require(panel, item)
            print(f"PASS {label} opens {heading}")
        print("All core Android device smoke tests passed")
        if self.args.try_website or self.artifacts.name == "phone":
            self.try_website(opened)


def parse():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("apk")
    p.add_argument("--adb", default="adb")
    p.add_argument("--serial")
    p.add_argument("--try-website", action="store_true", help="Also try loading example.com from the address editor")
    p.add_argument("--package", default="app.aryel.browser")
    p.add_argument("--activity", default="app.aryel.browser/.MainActivity")
    p.add_argument("--artifacts", default="tests/out")
    p.add_argument("--expand", default="Dinamik Ada’yı aç", help="Content description of collapsed island")
    p.add_argument("--control", nargs=3, metavar=("BUTTON_LABEL", "PANEL_HEADING", "PANEL_ITEM"), action="append")
    args = p.parse_args()
    args.control = args.control or CONTROLS
    if len(args.control) != 5:
        p.error("five --control button/heading pairs are required")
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
