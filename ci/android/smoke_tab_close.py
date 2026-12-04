#!/usr/bin/env python3
"""Check row selection, tab closing, and accessibility in the Android tabs panel."""

import argparse
from pathlib import Path

from smoke_upgrade import TITLE, UpgradeSmoke


PANEL = "+ Yeni sekme"
BLANK = "Yeni sekme"
SECOND = "IANA-managed Reserved Domains"


class TabsSmoke(UpgradeSmoke):
    def tabs(self):
        nodes = self.hierarchy()
        if self.find(nodes, PANEL) is not None:
            return nodes
        if self.find(nodes, self.args.expand) is not None:
            self.island_tap("Açık sekmeler")
        else:
            button = self.find(nodes, "Açık sekmeler")
            self.tap_node(button if button is not None else self.require(nodes, "Sekmeler"))
        return self.wait_for(PANEL)

    def row(self, nodes, name):
        title_nodes = [node for node in nodes if any(
            value.removeprefix("●").strip().casefold() == name.casefold()
            for value in self.labels([node])
        )]
        for node in title_nodes:
            if node.get("clickable") == "true":
                return node
        for node in reversed(nodes):
            if node.get("clickable") == "true" and any(item in title_nodes for item in node.iter("node")):
                return node
        return None

    def panel_rows(self, nodes):
        marker = self.require(nodes, PANEL)
        scroller = next(node for node in nodes if node.get("class") == "android.widget.ScrollView" and
                        any(child is marker for child in node.iter("node")))
        return list(scroller.iter("node"))

    def close_controls(self, nodes):
        return [node for node in nodes if node.get("clickable") == "true" and any(
            label == "Sekmeyi kapat" or label.endswith(" sekmesini kapat")
            for label in self.labels([node, *node])
        )]

    def select_row(self, name):
        row = self.row(self.panel_rows(self.tabs()), name)
        assert row is not None, f"Tab row not found: {name}"
        self.tap_node(row)
        if name == BLANK:
            self.assert_home(self.wait_for("Adresi aç veya ara"))
        else:
            self.wait_for(name)
        assert self.find(self.hierarchy(), PANEL) is None, "Selecting a tab should dismiss the panel"

    def add(self, url=None, title=None):
        self.tap_node(self.require(self.tabs(), PANEL))
        home = self.wait_for("Adresi aç veya ara")
        if url:
            self.args.url, self.args.page_label = url, title
            self.navigate(home)

    def close(self, name, remaining, active, case):
        nodes = self.panel_rows(self.tabs())
        row = self.row(nodes, name)
        assert row is not None, f"Cannot find the {case} tab row: {name}"
        tx, ty = self.location(row)
        button = self.find(nodes, name + " sekmesini kapat")
        if button is None:
            self.failures.add("Close buttons are missing the tab name in their TalkBack label")
            # Measure behavior on the published APK even when its buttons use a generic label.
            buttons = [node for node in self.close_controls(nodes) if self.location(node)[1] >= ty]
            button = min(buttons, key=lambda node: self.location(node)[1] - ty, default=None)
        assert button is not None and button.get("clickable") == "true", f"No separate close control for {name}"
        bx, by = self.location(button)
        row_bottom = int(row.get("bounds").split(",")[-1].rstrip("]"))
        if bx <= tx or by > row_bottom:
            self.failures.add("Close controls are outside the corresponding tab row")
        self.tap_node(button)
        after = self.hierarchy()
        self.screenshot(case)
        if remaining > 1 and self.find(after, PANEL) is None:
            self.failures.add(f"Closing the {case} tab dismissed the panel with {remaining} tabs remaining")
        if self.find(after, PANEL) is None:
            after = self.tabs()
        after = self.panel_rows(after)
        assert self.row(after, name) is None, f"The {case} tab still appears in the list"
        close_count = len(self.close_controls(after))
        assert close_count == max(remaining, 1), f"Expected {max(remaining, 1)} tabs after {case}; got {close_count}"
        selected = [label.removeprefix("●").strip() for label in self.labels(after) if label.startswith("●")]
        assert [title.casefold() for title in selected] == [active.casefold()], (
            f"Expected the {active!r} tab selected after {case}; got {selected!r}")
        print(f"PASS {case} close removed only the target and selected {active}")

    def run(self):
        self.failures = set()
        self.adb("install", "-r", str(self.args.apk.resolve()), timeout=100)
        assert b"Success" in self.adb("shell", "pm", "clear", self.args.package)
        self.args.url, self.args.page_label = "https://example.com/", TITLE
        self.navigate(self.cold_launch())
        self.add("https://www.iana.org/domains/reserved", SECOND)
        self.add()
        self.select_row(TITLE)
        self.close(SECOND, 2, TITLE, "background")

        self.add("https://www.iana.org/domains/reserved", SECOND)
        self.close(SECOND, 2, BLANK, "active")
        self.close(BLANK, 1, TITLE, "active-with-one-left")
        self.close(TITLE, 0, BLANK, "last")
        self.tap_node(self.require(self.tabs(), "Paneli kapat"))
        self.assert_home(self.wait_for("Adresi aç veya ara"))
        print("PASS a fresh empty New Tab replaced the final closed tab")

        for failure in sorted(self.failures):
            print(f"FAIL {failure}")
        if self.failures and not self.args.compare_published:
            raise AssertionError("The Android tab close requirements did not pass")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("apk", type=Path)
    parser.add_argument("--artifacts", required=True)
    parser.add_argument("--adb", default="adb")
    parser.add_argument("--serial")
    parser.add_argument("--compare-published", action="store_true", help="Report published APK gaps without failing the job")
    args = parser.parse_args()
    args.package = "app.aryel.browser"
    args.activity = args.package + "/.MainActivity"
    args.expand = "Dinamik Ada’yı aç"
    smoke = TabsSmoke(args)
    try:
        smoke.run()
    except Exception:
        smoke.screenshot("tab-close-failure")
        raise


if __name__ == "__main__":
    main()
