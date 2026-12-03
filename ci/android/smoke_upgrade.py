#!/usr/bin/env python3
"""Verify a signed Android upgrade with data created through the browser UI."""

import argparse
from pathlib import Path
import time

from smoke_011 import Smoke

SITE = "https://example.com/"
TITLE = "Example Domain"
BOOKMARK_CONTROL = "Bu sayfanın yer imini değiştir"
MORE = "Diğer seçenekler"


class UpgradeSmoke(Smoke):
    def wait_for(self, label, timeout=30):
        deadline = time.monotonic() + timeout
        while True:
            nodes = self.hierarchy()
            if self.find(nodes, label) is not None:
                return nodes
            if time.monotonic() >= deadline:
                self.require(nodes, label)

    def island_tap(self, label, *, address=False):
        collapsed = self.wait_for(self.args.expand)
        bubble = self.require(collapsed, self.args.expand)
        started, opened = self.capture_expanded_island(collapsed, MORE)
        target = self.find(opened, label)
        if target is None and address:
            target = next((node for node in opened if node.get("content-desc", "").startswith("Adres: ")), None)
        if target is None:
            target = self.require(opened, label)
        # Keep both taps inside one device command, independent of XML dump latency.
        time.sleep(max(0, 3.35 - (time.monotonic() - started)))
        self.expand_and_tap(bubble, target)

    def page_bookmarks(self):
        self.island_tap(MORE)
        self.tap_node(self.require(self.wait_for("Daha fazla"), "Yer imleri"))
        return self.hierarchy()

    def fixture_row(self, nodes, context):
        for node in nodes:
            if node.get("clickable") != "true" or node.get("class") == "android.webkit.WebView":
                continue
            labels = self.labels(node.iter("node"))
            lines = {line.removeprefix("●").strip().rstrip("/") for label in labels for line in label.splitlines()}
            if TITLE in lines or SITE.rstrip("/") in lines:
                return node
        raise AssertionError(f"Saved page missing from {context}: {self.labels(nodes)!r}")

    def verify_bookmark(self, kind):
        nodes = self.page_bookmarks()
        self.require(nodes, "Yer imleri")
        self.require(nodes, "Paneli kapat")
        self.fixture_row(nodes, "bookmarks")
        self.screenshot(kind)

    def run(self):
        # This check creates real fixture data. It runs on a fresh emulator.
        result = self.adb("install", str(self.args.old_apk.resolve()), timeout=100).decode()
        assert "Success" in result, result
        self.cold_launch()
        self.island_tap("Ara veya adres gir", address=True)
        self.wait_for("Adres ve arama")
        self.adb("shell", "input", "text", SITE)
        self.adb("shell", "input", "keyevent", "KEYCODE_ENTER")
        self.wait_for(TITLE)

        self.island_tap(MORE)
        menu = self.wait_for("Daha fazla")
        self.tap_node(self.require(menu, BOOKMARK_CONTROL))
        layout = self.hierarchy()
        if self.find(layout, "Daha fazla") is not None:
            self.tap_node(self.require(layout, "Paneli kapat"))
        self.verify_bookmark("bookmarks-before")
        print("PASS 0.1.0 created and displayed the Example Domain bookmark")
        self.adb("shell", "am", "force-stop", self.args.package)

        result = self.adb("install", "-r", str(self.args.new_apk.resolve()), timeout=100).decode()
        assert "Success" in result, result
        nodes = self.cold_launch()
        if self.find(nodes, self.args.expand) is None:
            tabs = self.find(nodes, "Açık sekmeler")
            if tabs is None:
                tabs = self.require(nodes, "Sekmeler")
            self.tap_node(tabs)
        else:
            self.island_tap("Açık sekmeler")
        tabs_panel = self.wait_for("+ Yeni sekme")
        self.screenshot("tabs-after")
        self.tap_node(self.fixture_row(tabs_panel, "restored tabs"))
        self.wait_for(TITLE)
        assert self.find(self.hierarchy(), "+ Yeni sekme") is None, "Selecting the restored tab did not close the tab panel"
        print("PASS the existing tab still opens its HTTPS page after the update")
        self.verify_bookmark("bookmarks-after")
        print("PASS the bookmark persisted through the signed in-place update")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("old_apk", type=Path)
    parser.add_argument("new_apk", type=Path)
    parser.add_argument("--artifacts", required=True)
    parser.add_argument("--adb", default="adb")
    parser.add_argument("--serial")
    args = parser.parse_args()
    args.package = "app.aryel.browser"
    args.activity = args.package + "/.MainActivity"
    args.expand = "Dinamik Ada’yı aç"
    smoke = UpgradeSmoke(args)
    try:
        smoke.run()
    except Exception:
        try:
            smoke.screenshot("upgrade-failure")
        except (OSError, RuntimeError):
            pass
        raise


if __name__ == "__main__":
    main()
