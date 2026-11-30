# Better Google Docs Tabs

Search document tab names directly in the **Document tabs** panel in Google Docs.
Open **Tabs & outlines** and type in **Search tabs**. Search includes subtabs
under collapsed branches. Matching tabs and their ancestors stay visible in the
original tab tree. Clearing the search restores the tree.

**Collapse all** clears the search and collapses the document tab branches.

The extension works locally from the page’s accessibility markup and supports
the English Google Docs interface. It has no Google API, OAuth, or backend.

## Install in Chrome

1. Download the `better-google-docs-tabs-v*.zip` asset from [Releases](https://github.com/Chibbit-99/Better-Google-Docs-Tabs/releases).
2. Extract the ZIP. Open `chrome://extensions` and enable **Developer mode**.
3. Click **Load unpacked** and select the folder containing `manifest.json`.
4. Reload any open Google Docs pages.

For development, use **Load unpacked** with the repository root.

## Publish a release

In GitHub, open **Actions** → **Publish extension release** → **Run workflow**.
Enter a version such as `1.0.0` without the `v` prefix. The workflow puts that
version in the packaged manifest, tags the selected commit, and publishes a
release with an installable ZIP asset.
