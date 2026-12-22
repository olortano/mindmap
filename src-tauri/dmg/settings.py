"""dmgbuild settings for the macOS installer window. CONTRIBUTING.md has the command."""

import json

with open("src-tauri/tauri.conf.json", encoding="utf-8") as config_file:
    config = json.load(config_file)

dmg = config["bundle"]["macOS"]["dmg"]
app_name = config["productName"] + ".app"


def point(position):
    return position["x"], position["y"]


format = "UDZO"
icon = "src-tauri/icons/icon.icns"
background = "src-tauri/" + dmg["background"]
files = ["src-tauri/target/release/bundle/macos/" + app_name]
symlinks = {"Applications": "/Applications"}
window_rect = ((200, 120), (dmg["windowSize"]["width"], dmg["windowSize"]["height"]))
icon_locations = {
    app_name: point(dmg["appPosition"]),
    "Applications": point(dmg["applicationFolderPosition"]),
}
